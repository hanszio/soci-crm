/** Arranque, observadores, modo automático y mensajería con el service worker. */
(() => {
  const dom = globalThis.SociDom;
  const panel = globalThis.SociPanel;
  const campaign = globalThis.SociCampaign;
  const campaignForm = globalThis.SociCampaignForm;
  const channel = globalThis.SociChannel;
  const sel = globalThis.SOCI_SEL;

  const THROTTLE_MS = 500;
  /** Al abrir un chat los mensajes llegan de a poco: lo que aparezca aquí no es nuevo. */
  const SETTLE_MS = 2000;
  const BETWEEN_REPLIES_MS = 1500;
  /**
   * Pausa antes del siguiente mensaje de una respuesta por partes: lo que tarda
   * una persona en escribirlo, con tope (el cliente ya está esperando).
   */
  const typingPause = (text) =>
    Math.round(Math.min(6000, Math.max(1500, (1.2 + (text?.length ?? 0) / 40) * 1000 * (0.85 + 0.3 * Math.random()))));
  const DEFAULTS = {
    server: "https://soci-staging.vibedigital.agency",
    token: "",
    autoDefault: false,
    delayMin: 8,
    delayMax: 20,
    riskAccepted: false,
    autoByChat: {},
  };

  let settings = { ...DEFAULTS };
  let chat = null;
  let chatSignature = "";
  let openedAt = 0;
  let pending = null; // { key, sig, timer }
  /** Hay un envío en marcha: nadie más toca la caja. */
  let sending = false;
  /** Itinerario con la vista previa abierta, a la espera de la persona: `{ key, title }`. */
  let staged = null;
  const catalog = { open: false, loading: false, error: null, items: [], query: "" };
  const knowledge = { loading: false, loaded: false, busy: false, error: null, message: null, sources: [], items: [], timer: 0 };
  /** El mismo tope que la descarga: en base64 un archivo mayor no cabe en un mensaje de Chrome. */
  const MAX_UPLOAD_BYTES = 45 * 1024 * 1024;
  /** Resultado por chat: cambiar de chat y volver no lo pierde. */
  const results = new Map();
  /** Por chat, firmas de mensajes que el automático ya no debe contestar. */
  const seen = new Map();

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function ask(message) {
    try {
      return (await chrome.runtime.sendMessage(message)) ?? { ok: false, status: 0, retry: true, error: "Sin respuesta, intenta otra vez" };
    } catch {
      return { ok: false, status: 0, error: "La extensión se actualizó: recarga WhatsApp Web" };
    }
  }

  function resultFor(key) {
    let result = results.get(key);
    if (!result) {
      result = { loading: false, replies: [], files: [], handoff: null, message: null };
      results.set(key, result);
    }
    return result;
  }

  /** Con el canal de Soci activo el agente responde en el servidor: aquí no. */
  const autoOn = (key) =>
    !channel.active() && settings.riskAccepted && (settings.autoByChat[key] ?? settings.autoDefault);

  /** Con una campaña en curso el automático calla: los dos usan la misma caja. */
  const autoActive = (key) => !campaign.isRunning() && autoOn(key);

  async function setAuto(key, value) {
    settings.autoByChat = { ...settings.autoByChat, [key]: value };
    await chrome.storage.local.set({ autoByChat: settings.autoByChat });
  }

  function render() {
    const result = chat ? resultFor(chat.key) : resultFor("");
    panel.renderAttend({ ...result, hasToken: Boolean(settings.token), chat, auto: chat ? autoOn(chat.key) : false, channel: channel.view(), campaignRunning: campaign.isRunning(), sending, staged, catalog });
  }

  function signatureOf(current, index) {
    const message = current.messages[index];
    if (message.id) return message.id;
    const same = current.messages
      .slice(0, index)
      .filter((m) => m.dir === message.dir && m.text === message.text && m.at === message.at).length;
    return `${message.dir}|${message.at}|${same}|${message.text}`;
  }

  const lastSignature = (current) =>
    current?.messages.length ? signatureOf(current, current.messages.length - 1) : null;

  /** `true` si el último mensaje es un `in` con texto y nada lo sigue. */
  const waitingReply = (current) => current?.lastDir === "in" && current.messages.at(-1)?.dir === "in";

  // ---- Sugerencias ----

  /** `auto`: lo pide el automático, que apaga el chat recién después de enviar la despedida. */
  async function request(current, { auto = false } = {}) {
    const result = resultFor(current.key);
    if (result.loading) return null;
    Object.assign(result, { loading: true, replies: [], files: [], handoff: null, message: null });
    render();
    const response = await ask({
      type: "reply",
      payload: {
        chatKey: current.key,
        chatTitle: current.title,
        ...(current.phone ? { phone: current.phone } : {}),
        messages: current.messages.map(({ dir, text, at }) => (at ? { dir, text, at } : { dir, text })),
      },
    });
    result.loading = false;
    if (!response.ok) {
      result.message = { text: response.error, kind: "error" };
    } else {
      const { replies = [], files = [], handoff = null } = response.data;
      Object.assign(result, { replies: replies.map((r) => ({ text: r.text })), files: files.map(({ id, title }) => ({ id, title, sent: false })), handoff });
      if (handoff && !auto) await setAuto(current.key, false);
      else if (handoff) {
        // nada: el automático envía la despedida y recién entonces se apaga
      } else if (replies.length === 0 && files.length === 0) {
        result.message = { text: "El agente no propuso ninguna respuesta", kind: "muted" };
      }
    }
    render();
    return response.ok ? result : null;
  }

  /** 030 — Qué dice el aviso de escritorio según de qué trata el traspaso. */
  const HANDOFF_NOTICE = {
    bot: "pregunta si eres un bot: contéstale tú",
    hostil: "está molesto: atiéndelo tú",
    descuento: "pide un descuento",
    operaciones: "ya pagó: pasa a operaciones",
    cotizacion: "quiere reservar: prepara la cotización",
    persona: "quiere hablar contigo",
    dato: "espera un dato que hay que confirmar",
    otro: "te toca seguir la conversación",
  };

  function notifyHandoff(current, handoff) {
    const who = current.title || current.phone || "Un cliente";
    const what = HANDOFF_NOTICE[handoff.topic] ?? HANDOFF_NOTICE.otro;
    // La primera línea con contenido: ni la nota del bot ni un título («PEDIDO 1:»).
    const body =
      (handoff.summary || "")
        .split("\n")
        .map((line) => line.replace(/^[-•*\s]+/, "").trim())
        .find((line) => line.length > 15 && !/:$/.test(line) && !/^el cliente pregunt/i.test(line)) ?? "";
    ask({ type: "notify", title: `${who} ${what}`, body, topic: handoff.topic }).catch(() => {});
  }

  function say(key, text, kind = "warn") {
    resultFor(key).message = { text, kind };
    render();
  }

  async function onSuggest() {
    const current = dom.readOpenChat();
    if (!current || current.isGroup) return;
    if (current.messages.length === 0) return say(current.key, "No hay mensajes de texto para leer");
    if (current.messages.at(-1).dir !== "in") {
      return say(current.key, "El último mensaje es tuyo: no hay nada que responder", "muted");
    }
    await request(current);
  }

  // ---- Envíos ----

  const previewOpen = () => Boolean(dom.first(sel.previewSend) || dom.first(sel.caption));
  const unsent = (result) => result.files.filter((file) => !file.sent);

  /** Un solo envío a la vez: todos usan la misma caja y la misma vista previa. */
  async function exclusive(key, work) {
    if (sending) return say(key, "Espera a que termine el envío en curso");
    sending = true;
    render();
    try {
      await work();
    } catch (error) {
      say(key, error.message, "error");
    } finally {
      sending = false;
      render();
      schedule(); // lo que llegó mientras tanto aún puede tocarle al automático
    }
  }

  /** El chat del panel si se puede escribir en él; si no, avisa y devuelve `null`. */
  function writableChat() {
    // Nunca escribir en un chat distinto del que pidió la respuesta.
    const key = chat?.key;
    const current = dom.readOpenChat();
    if (!current || current.key !== key || current.isGroup) return null;
    const problem = campaign.isRunning()
      ? "Hay una campaña en curso: páusala para escribir desde aquí"
      : current.blocked
        ? "En este chat no se puede escribir."
        : previewOpen()
          ? "Hay una vista previa abierta: envíala o descártala primero"
          : null;
    if (problem) say(key, problem);
    return problem ? null : current;
  }

  const stillHere = (key) => !campaign.isRunning() && dom.currentChatKey() === key;

  async function fetchFile(id) {
    const response = await ask({ type: "file", id });
    if (!response.ok) throw new Error(response.error);
    const binary = atob(response.dataUrl.slice(response.dataUrl.indexOf(",") + 1));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new File([bytes], response.fileName, { type: response.mimeType });
  }

  /** Con un borrador, WhatsApp lo pasaría al comentario; una vista previa ajena se perdería. */
  function assertFree() {
    if (dom.composerText()) throw new Error("Hay un borrador en la caja: envíalo o bórralo antes de adjuntar");
    if (previewOpen()) throw new Error("Hay una vista previa abierta: envíala o descártala primero");
  }

  /** Adjunta en el chat `key`. Si algo falla, no deja una vista previa a medias. */
  async function attach(key, files, options) {
    assertFree();
    try {
      await dom.attachFiles(files, "", options);
    } catch (error) {
      if (dom.currentChatKey() === key && !campaign.isRunning()) await dom.discardPreview();
      throw error;
    }
  }

  /**
   * Envía `files` y marca cada uno al salir, para no repetirlo en un reintento.
   * `allowed`: si se puede seguir. `starting`: lo mismo, pero antes del primero.
   */
  async function sendFiles(key, files, allowed, starting = allowed) {
    const ready = [];
    for (const file of files) ready.push(await fetchFile(file.id));
    const stopped = "El chat cambió: el archivo no se envió";
    if (!starting()) throw new Error(stopped);
    await attach(key, ready, {
      alive: allowed,
      check: () => {
        if (!allowed()) throw new Error(stopped);
      },
      onSent: (index) => {
        files[index].sent = true;
        render();
      },
    });
  }

  async function onUse(text, send) {
    const current = writableChat();
    if (!current || !text.trim()) return;
    const { key } = current;
    await exclusive(key, async () => {
      const files = send ? unsent(resultFor(key)) : [];
      const before = dom.outgoingCount();
      if (!(await dom.insertText(text)) || dom.currentChatKey() !== key) {
        throw new Error("No se pudo escribir en la caja de WhatsApp");
      }
      if (!send) return;
      if (!(await dom.clickSend())) throw new Error("Quedó escrito, pero no se encontró el botón de enviar");
      if (files.length === 0) return;
      if (!(await dom.waitForSent(before, text))) throw new Error("No se vio salir el texto: falta enviar el archivo");
      await wait(BETWEEN_REPLIES_MS);
      await sendFiles(key, files, () => stillHere(key));
    });
  }

  async function onSendFile(file) {
    const key = writableChat()?.key;
    if (!key || file.sent) return;
    await exclusive(key, () => sendFiles(key, [file], () => stillHere(key)));
  }

  // ---- Itinerarios ----

  async function onToggleCatalog() {
    catalog.open = !catalog.open;
    if (!catalog.open || catalog.loading) return render();
    Object.assign(catalog, { loading: true, error: null, query: "" });
    render();
    const response = await ask({ type: "catalog" });
    Object.assign(catalog, {
      loading: false,
      error: response.ok ? null : response.error,
      items: response.ok ? response.data.items : [],
    });
    render();
  }

  /** Adjunta el archivo y deja la vista previa abierta, sin enviar. */
  async function onPickItem(item) {
    const key = writableChat()?.key;
    if (!key) return;
    await exclusive(key, async () => {
      const file = await fetchFile(item.id);
      assertFree();
      const ready = new Error("Vista previa lista");
      let checks = 0;
      try {
        await dom.attachFiles([file], "", {
          alive: () => stillHere(key),
          // `attachFiles` comprueba al empezar y justo antes de enviar. La
          // segunda vez SIEMPRE se corta: aquí envía la persona.
          check: () => {
            if (!stillHere(key)) throw new Error("El chat cambió: el archivo no se adjuntó");
            if (++checks > 1) throw previewOpen() ? ready : new Error("WhatsApp no abrió la vista previa del adjunto");
          },
        });
      } catch (error) {
        if (error !== ready) {
          if (stillHere(key)) await dom.discardPreview();
          throw error;
        }
      }
      staged = { key, title: item.title };
      resultFor(key).message = null;
    });
  }

  async function onSendStaged() {
    const target = staged;
    if (!target) return;
    await exclusive(target.key, async () => {
      if (!stillHere(target.key) || !previewOpen()) {
        staged = null;
        throw new Error("La vista previa ya no está abierta");
      }
      const icon = dom.first(sel.previewSend);
      if (!icon) throw new Error("No se encontró el botón: envíalo desde la vista previa de WhatsApp");
      const before = dom.outgoingCount();
      (icon.closest('button, [role="button"]') ?? icon).click();
      if (!(await dom.until(() => !previewOpen(), 30_000))) throw new Error("WhatsApp no envió el adjunto");
      staged = null;
      if (!(await dom.waitForSent(before, "", 60_000))) throw new Error("No se vio salir el adjunto");
      catalog.open = false;
      say(target.key, `Enviado: ${target.title}`, "ok");
    });
  }

  async function onCancelStaged() {
    const target = staged;
    if (!target) return;
    await exclusive(target.key, async () => {
      if (stillHere(target.key) && !(await dom.discardPreview())) {
        throw new Error("No se pudo cerrar la vista previa: ciérrala en WhatsApp");
      }
      staged = null;
    });
  }

  // ---- Conocimiento ----

  const renderKnowledge = () =>
    panel.renderKnowledge({ ...knowledge, hasToken: Boolean(settings.token), server: settings.server });

  async function refreshKnowledge() {
    clearTimeout(knowledge.timer);
    if (!settings.token || knowledge.loading) return renderKnowledge();
    knowledge.loading = true;
    renderKnowledge();
    const response = await ask({ type: "knowledge" });
    Object.assign(knowledge, {
      loading: false,
      loaded: response.ok,
      error: response.ok ? null : response.error,
      sources: response.ok ? response.data.sources : [],
      items: response.ok ? response.data.items : [],
    });
    renderKnowledge();
    // Mientras Soci lee un sitio, se vuelve a preguntar; con la pestaña cerrada no.
    if (knowledge.sources.some((s) => s.status === "pending" || s.status === "indexing")) {
      knowledge.timer = setTimeout(() => {
        if (panel.isKnowledgeOpen()) refreshKnowledge();
      }, 3000);
    }
  }

  async function sendKnowledge(progress, done, input, request) {
    if (knowledge.busy) return;
    Object.assign(knowledge, { busy: true, message: { text: progress, kind: "muted" } });
    renderKnowledge();
    let response;
    try {
      response = await ask(await request());
    } catch {
      response = { ok: false, error: "No se pudo leer el archivo" };
    }
    knowledge.busy = false;
    knowledge.message = response.ok ? { text: done, kind: "ok" } : { text: response.error, kind: "error" };
    if (!response.ok) return renderKnowledge();
    panel.clearKnowledgeInput(input);
    await refreshKnowledge();
  }

  function onAddSite(url) {
    if (!url) {
      knowledge.message = { text: "Escribe la dirección del sitio", kind: "error" };
      return renderKnowledge();
    }
    return sendKnowledge("Agregando…", "Sitio agregado: Soci lo está leyendo", "url", async () => ({ type: "knowledgeAdd", url }));
  }

  const base64Of = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });

  function onUpload(file) {
    const problem = !file ? "Elige un archivo" : file.size > MAX_UPLOAD_BYTES ? "El archivo pesa más de 45 MB: súbelo desde Soci" : null;
    if (problem) {
      knowledge.message = { text: problem, kind: "error" };
      return renderKnowledge();
    }
    return sendKnowledge("Subiendo…", `Subido: ${file.name}`, "file", async () => ({
      type: "catalogUpload",
      fileName: file.name,
      mimeType: file.type,
      base64: await base64Of(file),
    }));
  }

  // ---- Automático ----

  function cancelPending() {
    if (pending) clearTimeout(pending.timer);
    pending = null;
  }

  function watchAuto(current) {
    let done = seen.get(current.key);
    const firstVisit = !done;
    if (firstVisit) seen.set(current.key, (done = new Set()));
    const sig = lastSignature(current);
    const settling = Date.now() - openedAt < SETTLE_MS && (firstVisit || done.settling);
    if (firstVisit) done.settling = true;
    if (!settling) done.settling = false;
    const active = autoActive(current.key) && !current.isGroup && !current.blocked;
    // Lo anterior al último, y todo mientras no haya automático, no es «nuevo».
    current.messages.forEach((_, i) => {
      if (i < current.messages.length - 1 || settling || !active) done.add(signatureOf(current, i));
    });

    const free = !sending && !previewOpen();
    const wanted = active && free && waitingReply(current) && sig && !done.has(sig);
    if (pending && (!wanted || pending.sig !== sig || pending.key !== current.key)) cancelPending();
    if (!wanted || pending) return;
    const min = settings.delayMin * 1000;
    const delay = min + Math.random() * (settings.delayMax * 1000 - min);
    pending = { key: current.key, sig, timer: setTimeout(() => fire(current.key, sig), delay) };
  }

  /** Sigue siendo el mismo chat, atendible y con el automático puesto. */
  function stillSendable(key) {
    const now = dom.readOpenChat();
    return now && now.key === key && !now.isGroup && !now.blocked && autoActive(key) ? now : null;
  }

  /** Lo último que escribió el cliente, para notar si escribió algo más. */
  function lastInbound(current) {
    const message = current.messages.findLast((m) => m.dir === "in");
    return message ? message.id || `${message.at}|${message.text}` : null;
  }

  async function fire(key, sig) {
    pending = null;
    const current = stillSendable(key);
    if (!current || !waitingReply(current) || lastSignature(current) !== sig) return;
    if (resultFor(key).loading || sending || previewOpen()) return;
    seen.get(key).add(sig); // una sola respuesta por mensaje
    const result = await request(current, { auto: true });
    if (!result) return;
    // 030 — Un traspaso del automático: sale la despedida (si la hay) y el chat
    // queda en manos de la persona, con el reporte en el panel.
    const handoff = Boolean(result.handoff);
    if (handoff) notifyHandoff(current, result.handoff);
    if (handoff && result.replies.length === 0 && result.files.length === 0) {
      await setAuto(key, false);
      return render();
    }
    const texts = result.replies.map((r) => r.text);
    const files = unsent(result);
    if (texts.length === 0 && files.length === 0) return;

    const answered = lastInbound(current);
    // Antes del primer envío nada puede haber cambiado; después, solo lo nuestro.
    const untouched = () => {
      const now = stillSendable(key);
      return Boolean(now && waitingReply(now) && lastSignature(now) === sig);
    };
    const unanswered = () => {
      const now = stillSendable(key);
      return Boolean(now && lastInbound(now) === answered);
    };
    try {
      await sendAuto();
    } finally {
      // Con traspaso, el chat queda en manos de la persona aunque el envío se haya cortado.
      if (handoff) {
        await setAuto(key, false);
        render();
      }
    }

    function sendAuto() {
      return exclusive(key, async () => {
        let before = 0;
        for (let i = 0; i < texts.length; i++) {
          if (i > 0) await wait(typingPause(texts[i]));
          if (!(i === 0 ? untouched() : unanswered())) return;
          if (dom.composerText()) return say(key, "Hay un borrador en la caja: el automático no lo pisa");
          if (previewOpen()) return say(key, "Hay una vista previa abierta: el automático no la toca");
          before = dom.outgoingCount();
          if (!(await dom.insertText(texts[i])) || dom.currentChatKey() !== key) {
            throw new Error("El automático no pudo escribir en la caja");
          }
          if (!(await dom.clickSend())) throw new Error("El automático no encontró el botón de enviar");
          if (result.replies[i]) result.replies[i].sent = true;
          render();
        }
        if (files.length === 0) return;
        if (texts.length > 0) {
          if (!(await dom.waitForSent(before, texts.at(-1)))) throw new Error("No se vio salir el texto: falta enviar el archivo");
          await wait(BETWEEN_REPLIES_MS);
        }
        await sendFiles(key, files, unanswered, texts.length > 0 ? unanswered : untouched);
      });
    }
  }

  // ---- Ajustes ----

  async function acceptRisk(forCampaign = false) {
    if (settings.riskAccepted) return true;
    if (!(await panel.confirmRisk(forCampaign))) return false;
    settings.riskAccepted = true;
    await chrome.storage.local.set({ riskAccepted: true });
    return true;
  }

  async function onAuto(value) {
    const key = chat?.key;
    if (!key) return;
    if (value && !(await acceptRisk())) return render();
    await setAuto(key, value);
    if (!value) cancelPending();
    render();
    tick();
  }

  const showSettings = () => panel.setSettings({ ...settings, hasToken: Boolean(settings.token) });

  async function save(values) {
    const delayMin = Math.max(3, Math.round(values.delayMin) || DEFAULTS.delayMin);
    const delayMax = Math.max(delayMin, Math.round(values.delayMax) || DEFAULTS.delayMax);
    const next = { server: values.server, autoDefault: values.autoDefault, delayMin, delayMax };
    if (values.token) next.token = values.token; // vacío conserva el guardado
    Object.assign(settings, next);
    await chrome.storage.local.set(next);
    // Otro servidor u otro token: lo cargado ya no vale.
    Object.assign(knowledge, { loaded: false, error: null, message: null, sources: [], items: [] });
    showSettings();
    render();
    renderKnowledge();
  }

  async function onSave(values) {
    await save(values);
    panel.setStatus("Ajustes guardados", "ok");
  }

  /** Pregunta a Soci a qué marca apunta el token y lo muestra en la cabecera. */
  async function checkConnection() {
    if (!settings.token) {
      panel.setConnection({ text: "Sin conectar", kind: "off" });
      return null;
    }
    const response = await ask({ type: "me" });
    // Solo con `channel: true` la extensión pasa a ser el canal de Soci.
    if (response.ok || response.status === 401 || response.status === 402) channel.configure(response.ok && response.data?.channel === true);
    panel.setConnection(response.ok
      ? { text: response.data.brand.name, kind: "ok" }
      : { text: response.status === 402 ? "Sin licencia" : "Sin conexión", kind: "error" });
    return response;
  }

  async function onTest(values) {
    await save(values);
    panel.setStatus("Probando…");
    const response = await checkConnection();
    if (!response) panel.setStatus("Falta el token", "error");
    else if (response.ok) {
      panel.setStatus(`Conectado a ${response.data.brand.name} (${response.data.organization.name})`, "ok");
    } else {
      panel.setStatus(response.error, "error");
    }
  }

  // ---- Observación ----

  function ensureButtons() {
    const placed = (kind) => document.querySelector(`[data-soci-kind="${kind}"]`);
    if (!placed("header")) {
      const title = dom.first(sel.listTitle);
      if (title) title.after(panel.createButton("header"));
    }
    if (!placed("rail")) {
      const anchor = dom.first(sel.railAnchor);
      const control = anchor?.closest('button, [role="button"]') ?? anchor;
      if (control?.parentElement) control.parentElement.after(panel.createButton("rail"));
    }
    const anchored = placed("header") || placed("rail");
    if (anchored) placed("float")?.remove();
    else if (!placed("float") && dom.first(sel.appReady)) document.body.append(panel.createButton("float"));
  }

  function tick() {
    panel.mount(handlers);
    ensureButtons();
    const current = dom.readOpenChat();
    if (current?.key !== chat?.key) {
      cancelPending();
      openedAt = Date.now();
      // Vuelve a mirar al terminar de asentarse aunque el DOM no cambie.
      setTimeout(schedule, SETTLE_MS + 50);
    }
    chat = current;
    // 030 — Un chat que ahora se identifica por número hereda el automático
    // que tenía guardado por su nombre.
    if (current && current.legacyKey !== current.key && !(current.key in settings.autoByChat)
        && current.legacyKey in settings.autoByChat) {
      void setAuto(current.key, settings.autoByChat[current.legacyKey]);
    }
    // Se envió o se descartó desde WhatsApp, o se cambió de chat.
    const gone = staged && !sending && (current?.key !== staged.key || !previewOpen());
    if (gone) staged = null;
    if (current) watchAuto(current);
    const signature = current ? JSON.stringify([current.key, current.title, current.isGroup, current.blocked]) : "none";
    if (gone || signature !== chatSignature) {
      chatSignature = signature;
      render();
    }
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      tick();
    }, THROTTLE_MS);
  }

  const handlers = {
    onSuggest,
    onUse,
    onAuto,
    onAcceptRisk: () => acceptRisk(),
    onSave,
    onTest,
    onSendFile,
    onToggleCatalog,
    onPickItem,
    onSendStaged,
    onCancelStaged,
    onCampaigns: () => campaign.refresh(),
    onRunCampaign: (id) => campaign.run(id),
    onPauseCampaign: () => campaign.pause(),
    onNewCampaign: () => campaignForm.open(),
    onEditCampaign: (id) => campaignForm.open(id),
    onResumeCampaign: (id) => campaign.resumeInSoci(id),
    onDeleteCampaign: (id) => campaign.removeDraft(id),
    onKnowledge: () => {
      knowledge.message = null;
      refreshKnowledge();
    },
    onAddSite,
    onUpload,
  };

  campaignForm.init({
    ask,
    onClose: async (message) => {
      await campaign.refresh();
      if (message) campaign.say(message, "ok");
    },
    onStarted: async (id) => {
      await campaign.refresh();
      campaign.say("Campaña iniciada en Soci: empieza a enviar", "ok");
      await campaign.run(id);
    },
  });

  channel.init({
    ask,
    getSettings: () => settings,
    onChange: () => {
      if (channel.active()) cancelPending();
      render();
    },
  });

  campaign.init({
    ask,
    acceptRisk: () => acceptRisk(true),
    getSettings: () => settings,
    onChange: () => {
      cancelPending();
      render();
    },
  });

  async function start() {
    settings = { ...DEFAULTS, ...(await chrome.storage.local.get(Object.keys(DEFAULTS))) };
    panel.mount(handlers);
    showSettings();
    chatSignature = "";
    render();
    renderKnowledge();
    tick();
    checkConnection();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const [key, change] of Object.entries(changes)) {
        if (key in DEFAULTS) settings[key] = change.newValue ?? DEFAULTS[key];
      }
    });
    await campaign.resume();
  }

  start();
})();
