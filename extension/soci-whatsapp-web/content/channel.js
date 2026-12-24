/**
 * Canal de Soci (spec 028, fase C). Con `GET /api/waweb/me` → `channel: true`:
 * - pasa a Soci lo que el puente (`wa-bridge.js`, mundo MAIN) ve llegar;
 * - pide la cola de salida cada ~5 s, envía cada mensaje por el puente con
 *   pausa humana y reporta el resultado.
 * Con el canal apagado no hace nada: la extensión sigue en modo pantalla.
 *
 * Solo acepta del puente mensajes con la forma exacta del contrato
 * (`specs/028-waweb-canal/contrato.md`) y nacidos en esta misma ventana.
 */
(() => {
  const dom = globalThis.SociDom;

  const POLL_MS = 5000;
  const FLUSH_MS = 800;
  const MAX_BATCH = 50;
  const MAX_QUEUE = 500;
  const MAX_TEXT = 4000;
  /** El tope de Soci para el nombre (`inboxSchema`). */
  const MAX_NAME = 120;
  const CLAIM_MAX = 3;
  const BRIDGE_TIMEOUT_MS = 60_000;
  /** Pausa mínima entre dos envíos aunque los ajustes digan menos. */
  const MIN_GAP_MS = 1500;
  const REPORT_TRIES = 3;
  const ITEM_ID = /^[a-z0-9_]{1,64}$/;
  const CHAT_ID = /^[^@\s]{1,64}@(c\.us|lid)$/;
  const PHONE = /^\+\d{6,16}$/;
  const TYPES = ["text", "image", "video", "audio", "document", "sticker", "other"];

  let ask = null;
  let getSettings = () => ({});
  let onChange = () => {};

  const state = {
    /** Lo dice Soci (`me.channel`). */
    on: false,
    /** Lo dice el puente: `null` mientras comprueba. */
    ready: null,
    missing: [],
    sent: 0,
    error: null,
  };

  let inbox = [];
  let flushTimer = 0;
  let flushing = false;
  let backoff = 0;
  let looping = false;
  let lastSendAt = 0;
  let reqSerial = 0;
  /** Pedidos al puente esperando su `sent`: `reqId → resolve`. */
  const waiting = new Map();
  /** Ítems tomados en esta pestaña: nunca se envían dos veces. */
  const inFlight = new Set();
  /** Ítems ya enviados (o fallidos) cuyo reporte puede faltar: `id → cuerpo del reporte`. */
  const done = new Map();

  const active = () => state.on && state.ready === true;
  const view = () => ({ ...state, active: active() });

  function changed() {
    try {
      onChange();
    } catch {
      // el panel no debe cortar el canal
    }
  }

  // ---- Validación de lo que llega del puente ----

  const isPlain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  /** Las claves de `obj` son exactamente `required`, más algunas de `optional`. */
  function exactKeys(obj, required, optional = []) {
    const keys = Object.keys(obj);
    return required.every((k) => keys.includes(k)) && keys.every((k) => required.includes(k) || optional.includes(k));
  }
  const nullableString = (value, max) => value === null || (typeof value === "string" && value.length <= max);

  function validMessage(p) {
    if (!isPlain(p) || !exactKeys(p, ["waId", "chatId", "phone", "name", "fromMe", "type", "text", "at"])) return null;
    const ok =
      typeof p.waId === "string" && p.waId.length > 0 && p.waId.length <= 200 &&
      typeof p.chatId === "string" && CHAT_ID.test(p.chatId) &&
      (p.phone === null || (typeof p.phone === "string" && PHONE.test(p.phone))) &&
      nullableString(p.name, 10_000) &&
      typeof p.fromMe === "boolean" &&
      TYPES.includes(p.type) &&
      nullableString(p.text, 100_000) &&
      Number.isInteger(p.at) && p.at > 0;
    if (!ok) return null;
    return {
      waId: p.waId,
      chatId: p.chatId,
      phone: p.phone,
      name: p.name === null ? null : p.name.slice(0, MAX_NAME),
      fromMe: p.fromMe,
      type: p.type,
      text: p.text === null ? null : p.text.slice(0, MAX_TEXT),
      at: p.at,
    };
  }

  function onBridge(event) {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!isPlain(data) || data.source !== "soci-bridge") return;
    switch (data.type) {
      case "ready": {
        if (!exactKeys(data, ["source", "type", "ok", "missing"]) || typeof data.ok !== "boolean") return;
        if (!Array.isArray(data.missing) || data.missing.length > 20) return;
        if (!data.missing.every((name) => typeof name === "string" && name.length <= 80)) return;
        state.ready = data.ok;
        state.missing = data.missing.slice();
        changed();
        loop();
        return;
      }
      case "msg": {
        if (!exactKeys(data, ["source", "type", "payload"])) return;
        const message = validMessage(data.payload);
        if (message && state.on) queueInbox(message);
        return;
      }
      case "sent": {
        if (!exactKeys(data, ["source", "type", "reqId", "ok"], ["waId", "error"])) return;
        if (typeof data.reqId !== "string" || typeof data.ok !== "boolean") return;
        if (data.waId !== undefined && (typeof data.waId !== "string" || data.waId.length > 200)) return;
        if (data.error !== undefined && (typeof data.error !== "string" || data.error.length > 200)) return;
        const resolve = waiting.get(data.reqId);
        if (!resolve) return;
        waiting.delete(data.reqId);
        resolve({ ok: data.ok, waId: data.waId, error: data.error });
        return;
      }
      default:
    }
  }

  function toBridge(type, payload) {
    const reqId = `r${Date.now().toString(36)}${(++reqSerial).toString(36)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        waiting.delete(reqId);
        resolve({ ok: false, error: "sin_respuesta" });
      }, BRIDGE_TIMEOUT_MS);
      waiting.set(reqId, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      window.postMessage({ source: "soci-content", type, reqId, payload }, location.origin);
    });
  }

  // ---- Entrada: a `POST /api/waweb/inbox` ----

  function queueInbox(message) {
    if (inbox.some((m) => m.waId === message.waId)) return;
    inbox.push(message);
    if (inbox.length > MAX_QUEUE) inbox = inbox.slice(-MAX_QUEUE);
    scheduleFlush(FLUSH_MS);
  }

  function scheduleFlush(ms) {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = 0;
      flush();
    }, ms);
  }

  async function flush() {
    if (flushing || inbox.length === 0 || !state.on) return;
    flushing = true;
    const batch = inbox.slice(0, MAX_BATCH);
    const response = await ask({ type: "channelInbox", messages: batch });
    flushing = false;
    if (response.ok) {
      const sentIds = new Set(batch.map((m) => m.waId));
      inbox = inbox.filter((m) => !sentIds.has(m.waId));
      backoff = 0;
      if (state.error) {
        state.error = null;
        changed();
      }
      if (inbox.length > 0) scheduleFlush(0);
      return;
    }
    if (response.status === 409) return turnOff("Soci dice que esta marca no usa el canal de WhatsApp Web");
    if ([400, 413, 422].includes(response.status)) {
      // Soci no acepta este lote: se descarta para no trabar los siguientes.
      inbox = inbox.slice(batch.length);
    }
    state.error = `No se pudieron pasar mensajes a Soci: ${response.error}`;
    changed();
    backoff = Math.min(backoff ? backoff * 2 : 2000, 60_000);
    scheduleFlush(backoff);
  }

  function turnOff(error) {
    state.on = false;
    state.error = error;
    inbox = [];
    changed();
  }

  // ---- Salida: la cola de Soci ----

  function validItem(item) {
    if (!isPlain(item) || typeof item.id !== "string" || !ITEM_ID.test(item.id)) return null;
    const chatId = typeof item.chatId === "string" && CHAT_ID.test(item.chatId) ? item.chatId : null;
    const phone = typeof item.phone === "string" && PHONE.test(item.phone) ? item.phone : null;
    if (!chatId && !phone) return null;
    const text = typeof item.text === "string" ? item.text.slice(0, MAX_TEXT) : null;
    if (item.type === "text" && text?.trim()) return { id: item.id, type: "text", chatId, phone, text };
    if (item.type === "file" && isPlain(item.file)) {
      const fileName = typeof item.file.fileName === "string" ? item.file.fileName.slice(0, 200) : "archivo";
      const mimeType = typeof item.file.mimeType === "string" ? item.file.mimeType.slice(0, 120) : "application/octet-stream";
      return { id: item.id, type: "file", chatId, phone, text, fileName, mimeType };
    }
    return null;
  }

  /** Pausa humana entre envíos: los mismos segundos que el automático, con un piso. */
  async function humanPause() {
    const { delayMin = 8, delayMax = 20 } = getSettings();
    const min = Math.max(0, Number(delayMin) || 0) * 1000;
    const max = Math.max(min, Number(delayMax) || 0) * 1000;
    const gap = Math.max(MIN_GAP_MS, dom.random(min, max));
    const left = lastSendAt + gap - Date.now();
    if (left > 0) await dom.wait(left);
  }

  async function report(id, body) {
    for (let attempt = 1; attempt <= REPORT_TRIES; attempt++) {
      const response = await ask({ type: "outboxReport", id, body });
      // 404/409: el ítem ya no es nuestro; reintentar no sirve.
      if (response.ok || response.status === 404 || response.status === 409) {
        done.delete(id);
        return true;
      }
      if (!response.retry && response.status < 500 && response.status !== 429) break;
      await dom.wait(1000 * attempt);
    }
    return false; // queda en `done`: si vuelve en la cola se reporta sin reenviar
  }

  async function deliver(item) {
    if (item.type === "text") return toBridge("send", { chatId: item.chatId, phone: item.phone, text: item.text });
    const file = await ask({ type: "outboxFile", id: item.id });
    if (!file.ok) return { ok: false, error: `archivo: ${file.error}` };
    return toBridge("sendFile", {
      chatId: item.chatId,
      phone: item.phone,
      fileName: file.fileName || item.fileName,
      mimeType: file.mimeType || item.mimeType,
      base64: file.base64,
      caption: item.text ?? "",
    });
  }

  const REASONS = {
    sin_soporte: "La extensión todavía no envía archivos por el canal",
    chat_no_encontrado: "WhatsApp no encontró el chat de ese número",
    no_individual: "El chat no es individual",
    sin_respuesta: "WhatsApp no respondió a tiempo",
    sin_confirmacion: "No se vio salir el mensaje",
    puente_no_listo: "WhatsApp aún no estaba listo",
  };

  async function handleItem(raw) {
    const id = typeof raw?.id === "string" ? raw.id : null;
    if (!id || !ITEM_ID.test(id) || inFlight.has(id)) return;
    if (done.has(id)) {
      await report(id, done.get(id));
      return;
    }
    const item = validItem(raw);
    // Queda en `inFlight` para siempre: en esta pestaña nunca se reenvía.
    inFlight.add(id);
    let body;
    if (!item) body = { status: "failed", reason: "Pedido no válido para la extensión" };
    else {
      await humanPause();
      const result = await deliver(item);
      lastSendAt = Date.now();
      if (result.ok && !result.waId) Object.assign(result, { ok: false, error: "sin_confirmacion" });
      if (result.ok) {
        body = { status: "sent", waId: result.waId };
        state.sent++;
        state.error = null;
      } else {
        const reason = REASONS[result.error] ?? result.error ?? "No se pudo enviar";
        body = { status: "failed", reason: String(reason).slice(0, 200) };
        state.error = `No se pudo enviar un mensaje de Soci: ${body.reason}`;
      }
      changed();
    }
    done.set(id, body);
    await report(id, body);
  }

  async function poll() {
    const response = await ask({ type: "outboxClaim", max: CLAIM_MAX });
    if (!response.ok) {
      if (response.status === 409) return turnOff("Soci dice que esta marca no usa el canal de WhatsApp Web");
      state.error = `No se pudo pedir la cola a Soci: ${response.error}`;
      changed();
      return;
    }
    const items = Array.isArray(response.data?.items) ? response.data.items.slice(0, 5) : [];
    for (const item of items) {
      if (!active()) return;
      await handleItem(item);
    }
  }

  /** El content script lleva el reloj: el service worker de MV3 se duerme. */
  async function loop() {
    if (looping || !active()) return;
    looping = true;
    try {
      while (active()) {
        try {
          await poll();
        } catch {
          // un error suelto no apaga el despacho
        }
        if (inbox.length > 0) scheduleFlush(0);
        await dom.wait(POLL_MS);
      }
    } finally {
      looping = false;
    }
  }

  /** Lo llama `main.js` con la respuesta de `me`. */
  function configure(on) {
    const next = on === true;
    if (next === state.on) return;
    state.on = next;
    state.error = null;
    if (!next) inbox = [];
    changed();
    if (next) {
      window.postMessage({ source: "soci-content", type: "hello" }, location.origin);
      loop();
    }
  }

  function init(options) {
    ({ ask, getSettings, onChange } = options);
    window.addEventListener("message", onBridge);
    // Por si el puente terminó antes de que este script escuchara.
    window.postMessage({ source: "soci-content", type: "hello" }, location.origin);
  }

  globalThis.SociChannel = Object.freeze({ init, configure, active, view });
})();
