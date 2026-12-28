/**
 * Puente con los módulos internos de WhatsApp Web (spec 028, fase B).
 *
 * Corre en el mundo `MAIN` (el de la página) para poder usar `window.require`.
 * No ve el token ni habla con Soci: solo con el content script por
 * `window.postMessage`, con la forma fija de `specs/028-waweb-canal/contrato.md`.
 *
 * Módulos que usa (comprobados en WhatsApp Web el 2026-12-23/24):
 * - `WAWebCollections`: `Msg.on("add")` para lo nuevo; `Chat.get`,
 *   `Chat.getLatestChatForWid` y `Contact.get` para chats y teléfonos.
 * - `WAWebSendTextMsgChatAction.sendTextMsgToChat(chat, texto)` para enviar.
 * - Opcionales: `WAWebWidFactory.createWid`, `WAWebFindChatAction`
 *   (`findExistingChat`, `findOrCreateLatestChat`), `WAWebApiContact.getPhoneNumber`
 *   y `WAWebUserPrefsMeUser` (para no reenviar el chat con uno mismo).
 */
(() => {
  if (window.__sociBridge) return;
  window.__sociBridge = true;

  const ORIGIN = location.origin;
  const MAX_TEXT = 4000;
  const MAX_NAME = 120; // el tope de Soci
  /** Mensajes más viejos que esto no son «nuevos» aunque WhatsApp diga que sí (sincronización tras días sin abrir). */
  const MAX_AGE_S = 24 * 3600;
  const POLL_MS = 500;
  const ACTIVE_POLL_MS = 700;
  const SLOW_POLL_MS = 5000;
  /** Sin `window.require` a tiempo, se avisa «modo pantalla» y se sigue mirando. */
  const READY_TIMEOUT_MS = 60_000;
  /** Con las colecciones ya cargadas, lo que falte más de esto no va a llegar solo. */
  const MODULE_GRACE_MS = 10_000;
  const ECHO_MS = 15_000;
  const SEND_TIMEOUT_MS = 30_000;
  const MAX_REMEMBERED = 2000;

  const REQUIRED = ["WAWebCollections", "WAWebSendTextMsgChatAction"];
  const TYPES = {
    chat: "text",
    image: "image",
    video: "video",
    audio: "audio",
    ptt: "audio",
    document: "document",
    sticker: "sticker",
    location: "other",
    vcard: "other",
    multi_vcard: "other",
    poll_creation: "other",
    interactive: "other",
    list_response: "other",
    buttons_response: "other",
    template_button_reply: "other",
    order: "other",
    product: "other",
  };

  const post = (message) => window.postMessage({ source: "soci-bridge", ...message }, ORIGIN);

  function mod(name) {
    try {
      return typeof window.require === "function" ? window.require(name) : null;
    } catch {
      return null;
    }
  }

  const CHECKS = {
    WAWebCollections: (m) =>
      typeof m?.Msg?.on === "function" && typeof m?.Chat?.get === "function" && typeof m?.Chat?.getModelsArray === "function",
    WAWebSendTextMsgChatAction: (m) => typeof m?.sendTextMsgToChat === "function",
  };
  const missingModules = () => REQUIRED.filter((name) => !CHECKS[name](mod(name)));

  /** `_serialized` cuando existe; si no, `toString()` (la llave del mensaje no trae `_serialized`). */
  function ser(value) {
    if (!value) return null;
    if (typeof value === "string") return value;
    if (typeof value._serialized === "string") return value._serialized;
    const text = String(value);
    return text === "[object Object]" ? null : text;
  }

  const serverOf = (wid) => (typeof wid === "object" && wid?.server) || ser(wid)?.split("@")[1] || null;
  const userOf = (wid) => (typeof wid === "object" && wid?.user) || ser(wid)?.split("@")[0] || null;
  const individual = (wid) => ["c.us", "lid"].includes(serverOf(wid));

  /** Recuerda a lo más `MAX_REMEMBERED` ids, olvidando los más viejos. */
  function memory() {
    const set = new Set();
    return {
      has: (id) => set.has(id),
      add(id) {
        set.add(id);
        if (set.size > MAX_REMEMBERED) set.delete(set.values().next().value);
      },
    };
  }
  /** Lo que envió la propia extensión: no vuelve a Soci como «escrito por Hans». */
  const ownSent = memory();
  const emitted = memory();
  /** Envíos en curso esperando ver salir su mensaje: `{ remote, text, resolve }`. */
  const expecting = [];

  function myUsers() {
    const me = mod("WAWebUserPrefsMeUser");
    const users = [];
    for (const getter of ["getMaybeMePnUser", "getMaybeMeLidUser"]) {
      try {
        const user = userOf(me?.[getter]?.());
        if (user) users.push(user);
      } catch {
        // sin este dato solo se pierde el filtro del chat con uno mismo
      }
    }
    return users;
  }

  function phoneOf(remote) {
    if (serverOf(remote) === "c.us") return `+${userOf(remote)}`;
    const collections = mod("WAWebCollections");
    let pn = null;
    try {
      pn = collections?.Contact?.get?.(remote)?.phoneNumber ?? null;
    } catch {
      pn = null;
    }
    if (!pn) {
      try {
        pn = mod("WAWebApiContact")?.getPhoneNumber?.(remote) ?? null;
      } catch {
        pn = null;
      }
    }
    const user = pn ? userOf(pn) : null;
    return user && /^\d{6,16}$/.test(user) ? `+${user}` : null;
  }

  function nameOf(remote, msg, fromMe) {
    let contact = null;
    try {
      contact = mod("WAWebCollections")?.Contact?.get?.(remote) ?? null;
    } catch {
      contact = null;
    }
    const name = [contact?.name, contact?.pushname, contact?.verifiedName, fromMe ? null : msg.notifyName]
      .find((value) => typeof value === "string" && value.trim());
    return name ? name.trim().slice(0, MAX_NAME) : null;
  }

  const clip = (text) => (typeof text === "string" && text ? text.slice(0, MAX_TEXT) : null);
  const same = (a, b) => (a ?? "").trim() === (b ?? "").trim();

  /** Si es un eco de un envío propio, lo marca y devuelve `true`. */
  function claimEcho(msg, waId, remote) {
    if (!msg.id?.fromMe) return false;
    const index = expecting.findIndex((e) => e.remote === remote && same(e.text, msg.body));
    if (index < 0) return false;
    const [expected] = expecting.splice(index, 1);
    ownSent.add(waId);
    expected.resolve(waId);
    return true;
  }

  /** El mensaje en la forma de `POST /api/waweb/inbox`, o `null` si no va. */
  function normalize(msg) {
    if (!msg?.id) return null;
    const waId = ser(msg.id);
    const remote = msg.id.remote;
    const chatId = ser(remote);
    if (!waId || !chatId || !individual(remote)) return null; // grupos, estados, boletines
    // El eco de un envío propio se reconoce antes que nada, sea «nuevo» o no.
    if (claimEcho(msg, waId, chatId) || ownSent.has(waId) || emitted.has(waId)) return null;
    if (msg.isNewMsg !== true) return null; // historial que se carga al subir en el chat
    const type = TYPES[msg.type];
    if (!type) return null; // avisos del sistema, llamadas, borrados, cifrados…
    const at = Math.floor(Number(msg.t));
    if (!Number.isFinite(at) || at <= 0 || Date.now() / 1000 - at > MAX_AGE_S) return null;
    if (myUsers().includes(userOf(remote))) return null; // el chat con uno mismo
    const fromMe = msg.id.fromMe === true;
    // En adjuntos `body` puede ser la miniatura en base64: solo vale el pie.
    const text = clip(type === "text" ? msg.body : msg.caption);
    if (type === "text" && !text) return null;
    return { waId, chatId, phone: phoneOf(remote), name: nameOf(remote, msg, fromMe), fromMe, type, text, at };
  }

  function relay(msg) {
    try {
      // Un mensaje aún cifrado («esperando el mensaje») cambia de tipo al descifrarse.
      if (msg?.type === "ciphertext" && msg.isNewMsg === true && typeof msg.on === "function") {
        const retry = () => {
          if (msg.type === "ciphertext") return;
          msg.off?.("change:type", retry);
          relay(msg);
        };
        msg.on("change:type", retry);
        return;
      }
      const payload = normalize(msg);
      if (!payload) return;
      emitted.add(payload.waId);
      post({ type: "msg", payload });
    } catch {
      // un mensaje raro no corta la escucha
    }
  }

  function onAdd(first) {
    for (const msg of Array.isArray(first) ? first : [first]) relay(msg);
  }

  // ---- Envío ----

  function widFor(phone) {
    const digits = typeof phone === "string" ? phone.replace(/\D/g, "") : "";
    if (!/^\d{6,16}$/.test(digits)) return null;
    const id = `${digits}@c.us`;
    try {
      return mod("WAWebWidFactory")?.createWid?.(id) ?? id;
    } catch {
      return id;
    }
  }

  async function findChat({ chatId, phone }) {
    const { Chat } = mod("WAWebCollections") ?? {};
    const attempts = [];
    if (chatId) attempts.push(() => Chat.get(chatId));
    // Los chats de hoy viven en `@lid`: con el teléfono se busca el más reciente.
    const wid = widFor(phone ?? (serverOf(chatId) === "c.us" ? userOf(chatId) : null));
    if (wid) {
      const finder = mod("WAWebFindChatAction");
      attempts.push(
        () => Chat.get(wid),
        () => Chat.getLatestChatForWid?.(wid),
        () => finder?.findExistingChat?.(wid),
        async () => {
          const found = await finder?.findOrCreateLatestChat?.(wid);
          return found?.chat ?? found;
        },
      );
    }
    for (const attempt of attempts) {
      try {
        const chat = await attempt();
        if (chat?.id) return chat;
      } catch {
        // siguiente camino
      }
    }
    return null;
  }

  /** Algunas versiones devuelven el mensaje (o una lista con él) al enviar. */
  function idFromResult(result) {
    for (const candidate of [result, result?.[0], result?.msg, result?.message]) {
      const key = candidate?.id;
      if (key?.fromMe === true) return ser(key);
    }
    return null;
  }

  const timeout = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));

  async function sendText({ chatId, phone, text }) {
    const chat = await findChat({ chatId, phone });
    if (!chat) return { ok: false, error: "chat_no_encontrado" };
    const remote = ser(chat.id);
    if (!individual(chat.id)) return { ok: false, error: "no_individual" };
    const expected = { remote, text, resolve: () => {} };
    const echo = new Promise((resolve) => (expected.resolve = resolve));
    expecting.push(expected);
    const forget = () => {
      const index = expecting.indexOf(expected);
      if (index >= 0) expecting.splice(index, 1);
    };
    let result;
    try {
      result = await Promise.race([
        mod("WAWebSendTextMsgChatAction").sendTextMsgToChat(chat, text),
        timeout(SEND_TIMEOUT_MS, { __timeout: true }),
      ]);
    } catch (error) {
      forget();
      return { ok: false, error: `whatsapp: ${String(error?.message ?? error).slice(0, 120)}` };
    }
    const direct = idFromResult(result);
    if (direct) {
      ownSent.add(direct);
      forget();
      // Si el eco llega después, ya está en `ownSent`.
      return { ok: true, waId: direct };
    }
    const waId = await Promise.race([echo, timeout(ECHO_MS, null)]);
    forget();
    if (waId) return { ok: true, waId };
    return result?.__timeout ? { ok: false, error: "sin_respuesta" } : { ok: false, error: "sin_confirmacion" };
  }

  /** Un envío a la vez: dos ecos con el mismo texto no se confunden. */
  let queue = Promise.resolve();
  function enqueue(work) {
    const run = queue.then(work, work);
    queue = run.catch(() => {});
    return run;
  }

  const REQ_ID = /^[\w-]{1,64}$/;

  function onRequest(event) {
    if (event.source !== window || event.origin !== ORIGIN) return;
    const data = event.data;
    if (!data || typeof data !== "object" || data.source !== "soci-content") return;
    if (data.type === "hello") {
      announce();
      return;
    }
    if (!["send", "sendFile"].includes(data.type) || typeof data.reqId !== "string" || !REQ_ID.test(data.reqId)) return;
    const payload = data.payload;
    const reply = (result) => post({ type: "sent", reqId: data.reqId, ...result });
    if (!payload || typeof payload !== "object") return reply({ ok: false, error: "pedido_invalido" });
    if (data.type === "sendFile") {
      // Enviar archivos por los módulos internos aún no es confiable.
      return reply({ ok: false, error: "sin_soporte" });
    }
    const { chatId = null, phone = null, text } = payload;
    const valid =
      (chatId === null || typeof chatId === "string") &&
      (phone === null || typeof phone === "string") &&
      (chatId || phone) &&
      typeof text === "string" &&
      text.trim() &&
      text.length <= MAX_TEXT;
    if (!valid) return reply({ ok: false, error: "pedido_invalido" });
    if (!ready) return reply({ ok: false, error: "puente_no_listo" });
    enqueue(() => sendText({ chatId, phone, text })).then(reply, () => reply({ ok: false, error: "error_interno" }));
  }

  // ---- Arranque ----

  let ready = false;
  let reported = null; // lo último anunciado: `true`, `false` o `null`

  function announce() {
    if (reported === null) return; // aún comprobando: se anuncia al terminar
    post({ type: "ready", ok: ready, missing: ready ? [] : missingModules() });
  }

  let listening = false;
  function listen() {
    if (listening) return;
    mod("WAWebCollections").Msg.on("add", onAdd);
    listening = true;
    setInterval(publishActive, ACTIVE_POLL_MS);
  }

  /**
   * 030 — El número del chat abierto, en `<html data-soci-active-chat>`, junto
   * con su título: el content script identifica el chat por número aunque el
   * contacto esté guardado con un nombre, y solo si el título coincide con la
   * cabecera (así un cambio de chat a medias no mezcla uno con otro).
   */
  function publishActive() {
    let value = "";
    try {
      const chats = mod("WAWebCollections")?.Chat;
      const active = chats?.getActive?.() ?? chats?.getModelsArray?.().find((c) => c?.active);
      const id = active?.id;
      if (id && individual(id)) {
        const phone = phoneOf(id);
        const title = active.formattedTitle ?? active.name ?? active.contact?.name ?? null;
        if (phone && typeof title === "string" && title.trim()) {
          value = JSON.stringify({ phone: phone.slice(1), title: title.slice(0, 200) });
        }
      }
    } catch {
      value = "";
    }
    const root = document.documentElement;
    if (value) root.dataset.sociActiveChat = value;
    else delete root.dataset.sociActiveChat;
  }

  const started = Date.now();
  let collectionsAt = 0;

  function check() {
    const missing = missingModules();
    if (missing.length === 0) {
      try {
        listen();
        ready = true;
        reported = true;
        announce();
        return;
      } catch {
        // la colección aún no acepta oyentes: se reintenta
      }
    }
    if (!collectionsAt && !missing.includes("WAWebCollections")) collectionsAt = Date.now();
    const late = collectionsAt ? Date.now() - collectionsAt > MODULE_GRACE_MS : Date.now() - started > READY_TIMEOUT_MS;
    if (late && reported !== false) {
      reported = false;
      announce();
    }
    setTimeout(check, late ? SLOW_POLL_MS : POLL_MS);
  }

  window.addEventListener("message", onRequest);
  check();
})();
