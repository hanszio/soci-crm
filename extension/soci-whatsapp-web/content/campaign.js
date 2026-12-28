/**
 * Ejecuta campañas: pide a Soci el siguiente destinatario, lo envía desde
 * WhatsApp Web y reporta. Las reglas (horario, tope, bajas, texto) las decide
 * Soci; aquí solo se cumplen y se frena si algo no cuadra.
 */
(() => {
  const dom = globalThis.SociDom;
  const panel = globalThis.SociPanel;

  const LOCK = "soci-campaign";
  const READY_MS = 60_000;
  /** Por debajo del arriendo de Soci (5 min): después, otro podría reclamarlo. */
  const DELIVERY_MS = 4 * 60_000;
  const RETRY_MS = 60_000;
  const BLOCKED_RETRY_MS = 5 * 60_000;
  const REPORT_TRIES = 5;
  const MAX_LOG = 20;

  let ask = null;
  let acceptRisk = null;
  let getSettings = null;
  let onChange = () => {};

  let campaigns = [];
  let loading = false;
  let error = null;
  let status = null; // { text, kind }
  let log = [];
  /** `{ id, stopped, message }` mientras corre una campaña. */
  let job = null;
  /** El último chat confirmado: `{ phone, key }`. */
  let opened = null;
  /**
   * Lo ya enviado a cada destinatario sin cerrar: `{ texts, files, done }`.
   * Un reintento sigue desde ahí en vez de repetir.
   */
  let progress = {};

  /** Un resultado definitivo para el destinatario, con el motivo que entiende Soci. */
  class Failed extends Error {
    constructor(reason, message) {
      super(message);
      this.reason = reason;
    }
  }

  /** Con la extensión recién actualizada `chrome.storage` lanza: no debe cortar un envío. */
  async function store(values) {
    try {
      await chrome.storage.local.set(values);
    } catch {
      // el siguiente pedido a Soci ya avisa que hay que recargar
    }
  }
  const isRunning = () => job !== null;
  const mask = (phone) => `•••${phone.slice(-4)}`;
  const find = (id) => campaigns.find((c) => c.id === id);

  function render() {
    const { token, server } = getSettings();
    panel.renderCampaigns({
      hasToken: Boolean(token),
      server,
      campaigns,
      loading,
      error,
      log,
      runningId: job?.id ?? null,
      stopping: Boolean(job?.stopped),
    });
  }

  function setStatus(text, kind = "muted") {
    status = text ? { text, kind } : null;
    panel.setCampaignStatus(status, isRunning());
  }

  function note(text, { phone = null, kind = "muted" } = {}) {
    const time = new Date().toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
    log = [{ time, phone: phone ? mask(phone) : null, text, kind }, ...log].slice(0, MAX_LOG);
    render();
  }

  // ---- Lista ----

  async function refresh() {
    if (!getSettings().token) return render();
    loading = true;
    render();
    const response = await ask({ type: "campaigns" });
    loading = false;
    error = response.ok ? null : response.error;
    if (response.ok) campaigns = response.data.campaigns ?? [];
    render();
    return response;
  }

  // ---- Esperas ----

  /** Detiene la campaña en esta pestaña. En Soci sigue activa. */
  function halt(message) {
    if (!job || job.stopped) return;
    job.stopped = true;
    job.message = message;
  }

  const clock = (ms) => {
    const seconds = Math.ceil(ms / 1000);
    const pad = (n) => String(n).padStart(2, "0");
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(seconds % 60)}`;
  };

  /** Espera de a un segundo para que «Pausar» responda enseguida. */
  async function countdown(current, ms, label) {
    const end = Date.now() + ms;
    while (!current.stopped && Date.now() < end) {
      setStatus(label(clock(end - Date.now())));
      await dom.wait(Math.min(1000, end - Date.now()));
    }
  }

  /** Errores que pueden pasar solos; el resto detiene la campaña. */
  const temporary = (response) => response.retry || response.status === 429 || response.status >= 500;

  // ---- Envío a una persona ----

  async function download(attachments, cache) {
    const files = [];
    for (const { id, fileName, mimeType } of attachments) {
      if (!cache.has(id)) {
        const response = await ask({ type: "campaignFile", id });
        if (!response.ok) throw new Error(`Adjunto: ${response.error}`);
        const binary = atob(response.dataUrl.slice(response.dataUrl.indexOf(",") + 1));
        const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
        cache.set(id, new File([bytes], fileName, { type: mimeType }));
      }
      files.push(cache.get(id));
    }
    return files;
  }

  /** Abre el chat y devuelve su clave, o lanza el motivo por el que no se puede. */
  async function openChat(current, { phone, name }, alive) {
    const reopening = opened?.phone === phone && opened.key === dom.currentChatKey();
    const result = await dom.openChatByPhone(phone, { name, reopening, alive });
    if (current.stopped) throw new Error("Pausada");
    if (result === "invalido") throw new Failed("numero_invalido", "El número no está en WhatsApp");
    if (result === "ambiguo") {
      halt("El chat abierto tiene el mismo nombre que el siguiente contacto. Abre otro chat y pulsa Ejecutar");
      throw new Error("No se pudo distinguir el chat");
    }
    if (result !== "ok") throw new Error("No se pudo confirmar que el chat abierto sea el de ese número");
    const key = dom.currentChatKey();
    await dom.waitComposer(alive);
    if (dom.isBlocked()) throw new Failed("bloqueado", "El chat está bloqueado");
    opened = { phone, key };
    return key;
  }

  /** `true` si lo envió, `false` si ya estaba enviado. */
  async function deliver(current, claim, cache) {
    const { recipient, text, texts, attachments, captionMode, typingSim } = claim;
    const known = progress[recipient.id];
    if (known?.done) return false; // se envió, pero el reporte no llegó a Soci

    const deadline = Date.now() + DELIVERY_MS;
    const alive = () => !current.stopped;
    let key = null;
    /** Antes de cada paso que no se puede deshacer. */
    const check = () => {
      if (current.stopped) throw new Error("Pausada");
      if (Date.now() > deadline) throw new Error("Tardó demasiado");
      if (key !== null && dom.currentChatKey() !== key) throw new Error("Se cambió de chat a mitad del envío");
    };

    const files = await download(attachments, cache);
    check();
    key = await openChat(current, recipient, alive);
    check();
    if (dom.readOpenChat()?.isGroup) throw new Error("El chat abierto es un grupo");

    const state = known ?? { texts: 0, files: 0, done: false };
    const save = () => {
      state.done = state.texts >= texts.length && state.files >= files.length;
      progress = { ...progress, [recipient.id]: state };
      return store({ campaignProgress: progress });
    };

    // El audio no lleva comentario: su texto sale aparte.
    const wantsCaption =
      captionMode === "comentario_del_primer_adjunto" && texts.length > 0 && files.length > 0 && !files[0].type.startsWith("audio/");
    if (state.texts < texts.length && (dom.alreadySent([text], files.length) || dom.alreadySent(texts, files.length))) {
      if (!known) return false;
      // Se cayó entre enviar y anotarlo: faltan, a lo más, los adjuntos.
      state.texts = texts.length;
      if (wantsCaption) state.files = Math.max(state.files, 1);
    }
    await save();
    if (state.done) return false;

    if (dom.composerText()) {
      note("Había un borrador en la caja: se borró", { phone: recipient.phone });
      check();
      if (!(await dom.clearComposer())) throw new Error("No se pudo vaciar la caja");
    }

    const caption = wantsCaption && state.files === 0 && state.texts < texts.length ? texts.at(-1) : "";
    const separate = caption ? texts.length - 1 : texts.length;
    while (state.texts < separate) {
      if (state.texts > 0) await dom.wait(dom.random(1500, 3000));
      check();
      const message = texts[state.texts];
      const typed = typingSim && (await dom.typeText(message, { alive }));
      check();
      if (!typed && !(await dom.insertText(message))) throw new Error("El texto no quedó bien escrito en la caja");
      check();
      const before = dom.outgoingCount();
      if (!(await dom.clickSend())) throw new Error("No se encontró el botón de enviar");
      const accepted = await dom.until(() => dom.currentChatKey() !== key || !dom.composerText(), 5000);
      if (!accepted) throw new Error("WhatsApp no envió el texto");
      state.texts++;
      await save();
      if (!(await dom.waitForSent(before, message))) throw new Error("No se vio salir el mensaje");
    }

    const pending = files.slice(state.files);
    if (pending.length > 0) {
      if (state.texts > 0) await dom.wait(dom.random(1500, 3000));
      await dom.attachFiles(pending, caption, {
        alive,
        check,
        typing: typingSim,
        onSent: () => {
          state.files++;
          if (caption) state.texts = texts.length;
          return save();
        },
      });
    }
    return true;
  }

  /** Deja la caja y la vista previa como estaban, solo si sigue siendo nuestro chat. */
  async function tidy(phone) {
    if (opened?.phone !== phone || dom.currentChatKey() !== opened.key) return;
    await dom.discardPreview();
    await dom.clearComposer();
  }

  /** Reporta con reintentos. Devuelve la respuesta de Soci, o `null` si no se pudo. */
  async function report(current, recipientId, outcome, reason) {
    const payload = { recipientId, outcome, ...(reason ? { reason } : {}) };
    for (let attempt = 1; ; attempt++) {
      const response = await ask({ type: "campaignReport", id: current.id, payload });
      if (response.ok) return response.data;
      if (!temporary(response) || attempt >= REPORT_TRIES) {
        note(`No se pudo reportar a Soci: ${response.error}`, { kind: "error" });
        if (!temporary(response)) halt(response.error);
        return null;
      }
      await dom.wait(10_000);
    }
  }

  async function attend(current, claim, cache) {
    const { id: recipientId, phone } = claim.recipient;
    setStatus(`Enviando a ${mask(phone)}…`);
    let outcome = "enviado";
    let reason = null;
    try {
      const sent = await deliver(current, claim, cache);
      note(sent ? "Enviado" : "Ya estaba enviado", { phone, kind: "ok" });
    } catch (failure) {
      if (!(failure instanceof Failed) && dom.isLoggedOut()) halt("WhatsApp se desconectó: vuelve a vincularlo y pulsa Ejecutar");
      if (failure instanceof Failed) {
        outcome = "fallido";
        reason = failure.reason;
      } else {
        outcome = "error";
        // No fue culpa del destinatario: vuelve a la cola sin gastar un intento.
        if (current.stopped) reason = "pausado_por_usuario";
      }
      note(reason === "pausado_por_usuario" ? "Interrumpido: vuelve a la cola" : failure.message, {
        phone,
        kind: reason === "pausado_por_usuario" ? "warn" : "error",
      });
      await tidy(phone).catch(() => {});
    }

    const result = await report(current, recipientId, outcome, reason);
    if (!result) return;
    if (!result.ok) return note("Soci ya había cerrado este envío", { phone, kind: "warn" });
    if (result.recipientStatus !== "pendiente") {
      const { [recipientId]: _closed, ...rest } = progress;
      progress = rest;
      await store({ campaignProgress: progress });
    }
    const campaign = find(current.id);
    if (campaign) {
      if (result.recipientStatus === "enviado") campaign.sent++;
      if (result.recipientStatus === "fallido") campaign.failed++;
      campaign.status = result.campaignStatus;
      render();
    }
    if (result.campaignStatus === "pausada" && outcome !== "enviado" && reason !== "pausado_por_usuario") {
      halt("Se pausó sola tras 3 fallos seguidos. Revisa el registro y reanúdala en Soci");
    }
  }

  // ---- Bucle ----

  async function handleRefusal(current, { reason, retryAfterMs }) {
    const campaign = find(current.id);
    switch (reason) {
      case "espera":
        return countdown(current, retryAfterMs, (left) => `Siguiente envío en ${left}`);
      case "fuera_de_horario": {
        const start = campaign ? `: sigue a las ${campaign.windowStartHour}:00` : "";
        return countdown(current, BLOCKED_RETRY_MS, () => `Fuera de horario${start}`);
      }
      case "tope_diario":
        return countdown(current, BLOCKED_RETRY_MS, () => "Tope diario alcanzado: sigue cuando se libere cupo");
      case "sin_pendientes":
        return countdown(current, RETRY_MS, () => "Esperando un envío que quedó en curso");
      case "pausada":
        return halt("Campaña pausada desde Soci");
      default:
        return halt("Terminada");
    }
  }

  async function loop(current) {
    const cache = new Map();
    setStatus("Preparando WhatsApp…");
    if (!(await dom.until(() => !dom.isLoggedOut(), READY_MS, () => !current.stopped))) {
      return halt("WhatsApp está desconectado: vincúlalo y pulsa Ejecutar");
    }
    if (!find(current.id)) await refresh();
    const { campaignNextAt } = await chrome.storage.local.get("campaignNextAt");
    const left = campaignNextAt?.id === current.id ? campaignNextAt.at - Date.now() : 0;
    await countdown(current, left, (time) => `Siguiente envío en ${time}`);

    while (!current.stopped) {
      // Un parpadeo de la página no es una desconexión.
      if (!(await dom.until(() => !dom.isLoggedOut(), 10_000, () => !current.stopped))) {
        return halt("WhatsApp se desconectó: vuelve a vincularlo y pulsa Ejecutar");
      }
      const response = await ask({ type: "campaignNext", id: current.id });
      if (!response.ok) {
        if (!temporary(response)) return halt(response.error);
        await countdown(current, RETRY_MS, (time) => `${response.error}. Reintento en ${time}`);
        continue;
      }
      if (!response.data.ok) {
        await handleRefusal(current, response.data);
        continue;
      }
      await attend(current, response.data, cache);
      const { delayMs } = response.data;
      await store({ campaignNextAt: { id: current.id, at: Date.now() + delayMs } });
      // Si ya terminó, el próximo pedido lo dice; no hace falta esperar.
      if (["activa", undefined].includes(find(current.id)?.status)) {
        await countdown(current, delayMs, (time) => `Siguiente envío en ${time}`);
      }
    }
  }

  function onVisibility() {
    if (document.hidden) note("Pestaña en segundo plano: la campaña sigue");
  }

  /** `resumed`: viene de recargar la página, no de un click. */
  async function execute(id, resumed) {
    if (job) return;
    const current = (job = { id, stopped: false, message: null });
    onChange();
    render();
    let owner = true;
    document.addEventListener("visibilitychange", onVisibility);
    try {
      // Un solo ejecutor aunque haya dos pestañas de WhatsApp Web.
      await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          owner = false;
          return halt(resumed ? null : "Ya corre una campaña en otra pestaña de WhatsApp Web");
        }
        await store({ runningCampaignId: id });
        note(resumed ? "Campaña reanudada tras recargar" : "Campaña iniciada");
        await loop(current);
      });
    } catch (failure) {
      halt(`La campaña se detuvo: ${failure.message}`);
    } finally {
      document.removeEventListener("visibilitychange", onVisibility);
      if (owner) await store({ runningCampaignId: null });
      job = null;
      setStatus(current.message, current.message === "Terminada" ? "ok" : "warn");
      if (owner && current.message) note(current.message, { kind: current.message === "Terminada" ? "ok" : "warn" });
      onChange();
      await refresh();
    }
  }

  async function run(id) {
    if (job || !(await acceptRisk())) return;
    await execute(id, false);
  }

  function pause() {
    if (!job || job.stopped) return;
    halt("Pausada en esta pestaña: pulsa Ejecutar para seguir");
    setStatus("Pausando…");
    render();
  }

  async function resume() {
    const stored = await chrome.storage.local.get(["runningCampaignId", "campaignProgress"]);
    progress = stored.campaignProgress ?? {};
    if (stored.runningCampaignId && getSettings().riskAccepted) await execute(stored.runningCampaignId, true);
  }

  /** Reanuda en Soci una campaña pausada (desde allí o por 3 fallos seguidos). */
  async function resumeInSoci(id) {
    const response = await ask({ type: "campaignAction", id, action: "state", body: { action: "resume" } });
    if (!response.ok) return setStatus(response.error, "error");
    setStatus("Campaña reanudada: pulsa Ejecutar para enviar", "ok");
    await refresh();
  }

  /** Borra un borrador (Soci solo deja borrar los que no empezaron). */
  async function removeDraft(id) {
    const response = await ask({ type: "campaignDelete", id });
    if (!response.ok) return setStatus(response.error, "error");
    setStatus("Borrador eliminado", "ok");
    await refresh();
  }

  /** `deps`: `{ ask, acceptRisk, getSettings, onChange }`. */
  function init(deps) {
    ({ ask, acceptRisk, getSettings, onChange } = deps);
  }

  globalThis.SociCampaign = Object.freeze({
    init, refresh, run, pause, resume, isRunning, render, resumeInSoci, removeDraft, say: setStatus,
  });
})();
