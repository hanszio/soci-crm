/** Lectura y escritura sobre WhatsApp Web. Sin estado y sin red. */
(() => {
  const MAX_MESSAGES = 20;
  const MAX_TEXT = 4000;
  const MAX_TITLE = 120;
  // El rótulo entero, no «contiene»: «Read more» o un autor no son un estado.
  const STATUS = /^(leído|entregado|enviado|pendiente|read|delivered|sent|pending)$/i;
  const PRESENCE = /en línea|online|escribiendo|typing|grabando|recording|últ|last seen|clic|click|info/i;

  const sel = () => globalThis.SOCI_SEL;
  const timer = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const random = (min, max) => min + Math.random() * (max - min);

  /**
   * Con otra pestaña al frente el reloj de la página se frena: gana el del
   * service worker. Compiten siempre porque `document.hidden` no lo avisa en
   * todos los casos.
   */
  function wait(ms) {
    const outside = async () => {
      let left = ms;
      while (left > 0) {
        const slice = Math.min(left, 20_000);
        await chrome.runtime.sendMessage({ type: "wait", ms: slice });
        left -= slice;
      }
    };
    return Promise.race([timer(ms), outside().catch(() => timer(ms))]);
  }

  /** Espera a que `fn` dé algo verdadero. `null` si vence o si `alive` dice que no. */
  async function until(fn, timeout, alive = () => true) {
    const end = Date.now() + timeout;
    for (;;) {
      if (!alive()) return null;
      const found = fn();
      if (found) return found;
      if (Date.now() >= end) return null;
      await wait(200);
    }
  }
  const collapse = (s) => (s ?? "").replace(/\s+/g, " ").trim();

  function first(list, root = document) {
    for (const selector of list) {
      const found = root.querySelector(selector);
      if (found) return found;
    }
    return null;
  }

  function all(list, root = document) {
    for (const selector of list) {
      const found = root.querySelectorAll(selector);
      if (found.length > 0) return [...found];
    }
    return [];
  }

  function closest(el, list) {
    for (const selector of list) {
      const found = el.closest(selector);
      if (found) return found;
    }
    return null;
  }

  /**
   * Como `textContent`, pero conserva los emojis (WhatsApp los dibuja como
   * <img alt>) y los saltos de línea. Sin ellos, lo enviado no coincidiría con
   * la sugerencia al releerlo y el servidor la daría por no enviada.
   */
  function plainText(node) {
    if (!node) return "";
    if (node.nodeType === Node.TEXT_NODE) return node.data;
    if (node.nodeName === "IMG") return node.getAttribute("alt") ?? "";
    if (node.nodeName === "BR") return "\n";
    const inner = [...node.childNodes].map(plainText).join("");
    // La caja de WhatsApp pone cada línea en su propio párrafo.
    return /^(P|DIV)$/.test(node.nodeName) && node.previousSibling ? `\n${inner}` : inner;
  }

  const isQuoted = (el) => Boolean(closest(el, sel().quoted));

  /** Elementos de la fila (o ella misma) que calzan, sin contar lo citado. */
  function inRow(row, list) {
    const selector = list.join(", ");
    const found = [...row.querySelectorAll(selector)];
    if (row.matches(selector)) found.unshift(row);
    return found.filter((el) => !isQuoted(el));
  }

  const has = (row, list) => inRow(row, list).length > 0;

  /** Lo que la fila dice por sí misma, o `null` si no trae ninguna señal. */
  function ownDirection(row) {
    if (closest(row, sel().messageOut) || has(row, sel().messageOut)) return "out";
    if (closest(row, sel().messageIn) || has(row, sel().messageIn)) return "in";
    if (has(row, sel().tailOut)) return "out";
    if (has(row, sel().tailIn)) return "in";
    const delivered =
      has(row, sel().statusIcon) ||
      inRow(row, sel().statusLabel).some((el) =>
        STATUS.test(collapse(el.getAttribute("aria-label")).normalize())
      );
    return delivered ? "out" : null;
  }

  /** Último recurso: de qué lado de `#main` está la burbuja. */
  function sideOf(row) {
    const main = first(sel().main);
    const bubble = first(sel().bubbleBox, row);
    if (!main || !bubble) return null;
    const box = bubble.getBoundingClientRect();
    if (box.width === 0) return null;
    const frame = main.getBoundingClientRect();
    return box.left + box.width / 2 > frame.left + frame.width / 2 ? "out" : "in";
  }

  /**
   * Dirección de cada fila de mensaje, en orden del DOM. Una fila sin señales
   * hereda la anterior, así que se miran todas y no solo las que se leen.
   */
  function messageRows() {
    const rows = new Map();
    let last = null;
    for (const row of all(sel().rows)) {
      if (!has(row, sel().messageContent)) continue;
      const dir = ownDirection(row) ?? last ?? sideOf(row);
      rows.set(row, dir);
      last = dir ?? last;
    }
    return rows;
  }

  function readMessage(el, rows) {
    if (isQuoted(el)) return null;
    const row = closest(el, sel().messageRow) ?? el;
    const dir = rows.has(row) ? rows.get(row) : (ownDirection(row) ?? sideOf(row));
    const body = all(sel().messageText, el).find((node) => !isQuoted(node));
    const text = plainText(body).trim().slice(0, MAX_TEXT).trim();
    if (!dir || !text) return null;
    const meta = /\[(.*?)\] (.*?):/.exec(el.getAttribute("data-pre-plain-text") ?? "");
    return {
      dir,
      text,
      at: meta?.[1]?.slice(0, 60) ?? "",
      author: meta?.[2] ?? "",
      id: closest(el, sel().messageId)?.getAttribute("data-id") ?? "",
    };
  }

  function titleElement() {
    const header = first(sel().header);
    if (!header) return null;
    for (const selector of sel().headerTitle) {
      for (const el of header.querySelectorAll(selector)) {
        if (collapse(plainText(el) || el.getAttribute("title"))) return el;
      }
    }
    return null;
  }

  const titleOf = (el) => collapse(plainText(el) || el?.getAttribute("title"));

  /** Solo dígitos, y solo si el título ES un número (contacto no guardado). */
  function phoneFrom(title) {
    if (!/^\+?[\d\s\-().\u00a0\u202a-\u202e]+$/.test(title)) return null;
    const digits = title.replace(/\D/g, "");
    return digits.length >= 8 && digits.length <= 15 ? digits : null;
  }

  /**
   * 030 — El número que publicó el puente para el chat abierto, solo si es de
   * este mismo título: un contacto guardado («Ventas») se identifica por número.
   */
  function bridgePhone(title) {
    try {
      const raw = document.documentElement.dataset.sociActiveChat;
      if (!raw) return null;
      const active = JSON.parse(raw);
      const same = collapse(String(active?.title ?? "").replace(/[\u202a-\u202e]/g, "")) === title.replace(/[\u202a-\u202e]/g, "");
      return same && /^\d{8,15}$/.test(active?.phone ?? "") ? active.phone : null;
    } catch {
      return null;
    }
  }

  /** La clave de siempre: el título del chat, normalizado. */
  const titleKey = (title) => collapse(title).toLowerCase().slice(0, 200);
  const keyFrom = (title) => phoneFrom(title) ?? bridgePhone(title) ?? titleKey(title);

  function currentChatKey() {
    const title = titleOf(titleElement());
    return title ? keyFrom(title) : null;
  }

  function looksLikeGroup(messages, rows, titleEl) {
    if (first(sel().groupMarker)) return true;
    // En un grupo, las burbujas entrantes muestran el nombre de quien escribe.
    if ([...rows].some(([row, dir]) => dir === "in" && has(row, sel().author))) return true;
    const authors = new Set(messages.filter((m) => m.dir === "in" && m.author).map((m) => m.author));
    if (authors.size >= 2) return true;
    // TODO: un grupo donde solo escribió una persona y sin lista de
    // participantes en la cabecera se trata como chat individual.
    const header = first(sel().header);
    return all(sel().headerSubtitle, header ?? document.createElement("div")).some((el) => {
      if (el === titleEl || el.contains(titleEl) || titleEl.contains(el)) return false;
      const text = collapse(el.getAttribute("title") || plainText(el));
      const parts = text.split(",").filter((p) => p.trim());
      if (parts.length < 2 || PRESENCE.test(text)) return false;
      return parts.length >= 3 || parts.some((p) => /^(tú|you)$/i.test(p.trim()));
    });
  }

  /**
   * `lastDir` es la dirección de la última burbuja, tenga texto o no: si la
   * persona mandó una foto, el automático no debe contestar encima.
   */
  function readOpenChat() {
    const titleEl = titleElement();
    if (!titleEl) return null;
    const title = titleOf(titleEl);
    const rows = messageRows();
    const everything = all(sel().messages)
      .map((el) => readMessage(el, rows))
      .filter(Boolean);
    const messages = everything.slice(-MAX_MESSAGES);
    const lastDir = [...rows.values()].at(-1) || messages.at(-1)?.dir || null;
    return {
      key: keyFrom(title),
      /** 030 — La clave por título, para heredar lo guardado antes de identificar por número. */
      legacyKey: titleKey(title),
      title: title.slice(0, MAX_TITLE),
      phone: phoneFrom(title) ?? bridgePhone(title),
      isGroup: looksLikeGroup(everything, rows, titleEl),
      blocked: Boolean(first(sel().blocked)) || !first(sel().composer),
      messages,
      lastDir,
    };
  }

  const composerText = () => collapse(plainText(first(sel().composer)));

  /**
   * Reemplaza el contenido de la caja y comprueba cómo quedó. Devuelve `false`
   * si no coincide con lo pedido: nunca se da por bueno un texto mezclado.
   */
  const insertText = (text) => insertInto(sel().composer, text);

  async function insertInto(list, text) {
    const box = first(list);
    if (!box) return false;
    const landed = async () => {
      await wait(60); // el editor puede deshacer un cambio que no reconoce
      return collapse(plainText(first(list))) === collapse(text);
    };

    box.focus();
    document.execCommand("selectAll", false, null);
    document.execCommand("insertText", false, text);
    if (await landed()) return true;

    box.focus();
    const range = document.createRange();
    range.selectNodeContents(box);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    await wait(60); // Lexical se entera de la selección con `selectionchange`
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    box.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true })
    );
    return landed();
  }

  /** El botón aparece un instante después de escribir: se espera hasta 2 s. */
  async function clickSend() {
    const chat = currentChatKey();
    for (let attempt = 0; attempt < 20; attempt++) {
      if (currentChatKey() !== chat) return false;
      const icon = first(sel().send);
      if (icon) {
        (icon.closest('button, [role="button"]') ?? icon).click();
        return true;
      }
      await wait(100);
    }
    return false;
  }

  // ---- Campañas ----

  /**
   * Solo letras y números: WhatsApp quita los asteriscos del formato y arma
   * listas, así que lo enviado no se relee idéntico a lo escrito.
   */
  function essence(text) {
    const plain = text.replace(/^\s*\d+[.)]\s+/gm, "").normalize("NFC").toLowerCase();
    return plain.replace(/[^\p{L}\p{N}]+/gu, "") || collapse(text);
  }

  /** Un mensaje largo se muestra recortado («Leer más»): basta con lo que se ve. */
  function sameText(seen, expected) {
    const a = essence(seen);
    const b = essence(expected);
    return a === b || (a.length >= 200 && b.startsWith(a));
  }

  function sameStart(seen, expected) {
    const a = essence(seen);
    const b = essence(expected);
    const length = Math.min(30, a.length, b.length);
    return length > 0 && a.slice(0, length) === b.slice(0, length);
  }

  const outgoingTexts = () =>
    (readOpenChat()?.messages ?? []).filter((m) => m.dir === "out").map((m) => m.text);

  const outgoingCount = () => [...messageRows().values()].filter((dir) => dir === "out").length;

  /**
   * ¿`texts` ya es lo último que se envió en este chat? `after` = cuántos
   * mensajes nuestros (adjuntos) pueden venir detrás.
   */
  function alreadySent(texts, after = 0) {
    if (texts.length === 0) return false;
    const recent = outgoingTexts().slice(-(texts.length + after));
    return recent.some(
      (_, i) => i + texts.length <= recent.length && texts.every((text, j) => sameText(recent[i + j], text))
    );
  }

  /** Sin lista de chats, o con el código QR a la vista. */
  const isLoggedOut = () => !first(sel().chatList) || Boolean(first(sel().qr));

  function detectInvalidNumberDialog() {
    const dialogs = document.querySelectorAll(sel().dialog.join(", "));
    return (
      [...dialogs].find((el) =>
        /no está en WhatsApp|(isn.t|is not|not) on WhatsApp/i.test(collapse(el.textContent).normalize("NFC"))
      ) ?? null
    );
  }

  function closeInvalidNumberDialog() {
    const dialog = detectInvalidNumberDialog();
    if (!dialog) return;
    const buttons = all(sel().dialogButton, dialog);
    (buttons.find((b) => /^(ok|aceptar)$/i.test(collapse(b.textContent))) ?? buttons.at(-1))?.click();
  }

  function headerHasPhone(phone) {
    const header = first(sel().header);
    const numbers = collapse(plainText(header)).match(/\d[\d\s\-().]{6,}\d/g) ?? [];
    return numbers.some((n) => n.replace(/\D/g, "").endsWith(phone.slice(-6)));
  }

  /** Palabras completas y en cualquiera de los dos sentidos: «Ana» y «Ana López». */
  function headerHasName(name) {
    const words = (s) =>
      ` ${(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
    const title = words(titleOf(titleElement()));
    const wanted = words(name);
    if (title.length < 5 || wanted.length < 5) return false;
    return title.includes(wanted) || wanted.includes(title);
  }

  /** Espera a que los mensajes del chat dejen de aparecer. */
  async function settleChat(alive) {
    let count = -1;
    let since = Date.now();
    await until(() => {
      const now = messageRows().size;
      if (now !== count) {
        count = now;
        since = Date.now();
      }
      return Date.now() - since >= 1500;
    }, 8000, alive);
  }

  /**
   * Abre el chat de un número y comprueba que sea ese.
   * - `ok`, `invalido` (no tiene WhatsApp) o `sin_confirmar`.
   * - `ambiguo`: ya había un chat abierto con ese mismo nombre, así que no se
   *   puede saber si es el de este número.
   * `reopening`: el chat abierto ya se había confirmado para este número.
   */
  async function openChatByPhone(phone, { name = null, reopening = false, alive } = {}) {
    if (!/^\d{8,15}$/.test(phone)) return "invalido";
    closeInvalidNumberDialog();
    await until(() => !detectInvalidNumberDialog(), 2000, alive);
    const before = currentChatKey();
    const started = Date.now();
    const link = document.createElement("a");
    link.href = `https://api.whatsapp.com/send?phone=${phone}&text=`;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    const result = await until(() => {
      if (detectInvalidNumberDialog()) return "invalido";
      const key = currentChatKey();
      if (!key) return null;
      if (headerHasPhone(phone)) return "ok";
      // Contacto guardado con otro nombre: se confirma en «Información de contacto».
      if (!headerHasName(name)) return key !== before ? "verificar" : null;
      return key !== before || (reopening && Date.now() - started > 3000) ? "ok" : null;
    }, 20_000, alive);
    if (result === "invalido") {
      closeInvalidNumberDialog();
      return result;
    }
    if (result === "ok") {
      await settleChat(alive);
      // La persona pudo abrir otro chat mientras tanto.
      if (headerHasPhone(phone) || headerHasName(name)) return "ok";
      return (await infoHasPhone(phone, alive)) ? "ok" : "sin_confirmar";
    }
    if (!currentChatKey()) return "sin_confirmar";
    await settleChat(alive);
    if (await infoHasPhone(phone, alive)) return "ok";
    return before && currentChatKey() === before && headerHasName(name) ? "ambiguo" : "sin_confirmar";
  }

  /**
   * Abre «Información de contacto» del chat abierto, mira si muestra ese número
   * y lo vuelve a cerrar. Sirve para contactos guardados con otro nombre.
   */
  async function infoHasPhone(phone, alive) {
    const key = currentChatKey();
    const opener = first(sel().infoOpen);
    if (!key || !opener) return false;
    const wasOpen = Boolean(first(sel().infoDrawer));
    if (!wasOpen) opener.click();
    const drawer = await until(() => first(sel().infoDrawer), 4000, alive);
    let found = false;
    if (drawer) {
      // El panel carga el número un instante después del título.
      await until(() => numbersIn(drawer).length > 0, 2000, alive);
      found = numbersIn(drawer).some((n) => n === phone || (n.length >= 8 && (n.endsWith(phone) || phone.endsWith(n))));
    }
    if (!wasOpen) {
      const close = first(sel().infoClose);
      if (close) close.click();
      else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await until(() => !first(sel().infoDrawer), 2000, alive);
    }
    // Si la persona cambió de chat mientras tanto, no vale.
    return found && currentChatKey() === key;
  }

  function numbersIn(root) {
    return (collapse(plainText(root)).match(/\+?\d[\d\s\-().]{6,}\d/g) ?? []).map((n) => n.replace(/\D/g, ""));
  }

  const isBlocked = () => Boolean(first(sel().blocked));
  const waitComposer = (alive) => until(() => isBlocked() || first(sel().composer), 5000, alive);

  function focusEnd(box) {
    box.focus();
    const range = document.createRange();
    range.selectNodeContents(box);
    range.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }

  async function emptyBox(list) {
    const box = first(list);
    if (!box) return false;
    if (!collapse(plainText(box))) return true;
    box.focus();
    document.execCommand("selectAll", false, null);
    await wait(60);
    document.execCommand("delete", false, null);
    await wait(60);
    return !collapse(plainText(first(list)));
  }

  const clearComposer = () => emptyBox(sel().composer);

  /** Letras visibles: partir un emoji por la mitad lo rompería. */
  const graphemes = (text) =>
    [...new Intl.Segmenter("es", { granularity: "grapheme" }).segment(text)].map((s) => s.segment);

  const TYPING_MS = 11_000;
  /** Lo que dura en promedio cada parte. */
  const CHUNK_MS = 80;

  /**
   * Escribe por partes en la caja (o en la que diga `list`), en unos 12 s como
   * máximo: con un texto largo, las partes se agrandan. `false` si se
   * interrumpió o si lo escrito no quedó igual.
   */
  async function typeText(text, { alive = () => true, list = sel().composer } = {}) {
    const chat = currentChatKey();
    const letters = graphemes(text);
    const end = Date.now() + TYPING_MS;
    if (!(await emptyBox(list))) return false;
    for (let i = 0; i < letters.length; ) {
      const box = first(list);
      if (!box || !alive() || currentChatKey() !== chat) return false;
      // Sin el foco, `insertText` escribiría donde esté la persona.
      if (!box.contains(document.activeElement) || i === 0) {
        focusEnd(box);
        await wait(60);
        if (!box.contains(document.activeElement)) return false;
      }
      const left = end - Date.now();
      const rest = letters.length - i;
      const needed = left > 0 ? Math.ceil((rest * CHUNK_MS) / left) : rest;
      let size = Math.max(Math.ceil(random(0, 4)), needed);
      // El editor entiende un salto de línea solo si llega aparte.
      const newline = letters.slice(i, i + size).findIndex((c) => /^\r?\n$/.test(c));
      if (newline >= 0) size = Math.max(1, newline);
      const chunk = letters.slice(i, i + size).join("").replace(/\r/g, "");
      document.execCommand("insertText", false, chunk);
      i += size;
      if (left <= 0) continue;
      const roomy = ((left - 700) / CHUNK_MS) * 4 > rest;
      await wait(random(35, 110) + (roomy && /[.,;:!?…]$/.test(chunk) ? random(300, 700) : 0));
    }
    await wait(60);
    return currentChatKey() === chat && collapse(plainText(first(list))) === collapse(text);
  }

  /** Tras enviar: hay una saliente más y, si llevaba texto, empieza igual. */
  async function waitForSent(prevCount, text = "", timeout = 15_000) {
    const seen = await until(
      () => outgoingCount() > prevCount && (!text || sameStart(outgoingTexts().at(-1) ?? "", text)),
      timeout
    );
    return Boolean(seen);
  }

  // ---- Adjuntos ----

  /** El botón de enviar de la vista previa, nunca el de la caja del chat. */
  function previewSendButton() {
    const found =
      first(sel().previewSend) ??
      (first(sel().caption)
        ? [...document.querySelectorAll('[aria-label="Enviar"], [aria-label="Send"]')].find((el) => !el.closest("footer"))
        : null);
    return found?.closest('button, [role="button"]') ?? found ?? null;
  }

  const previewOpen = () => Boolean(previewSendButton() || first(sel().caption));

  function pressEscape() {
    const target = document.activeElement ?? document.body;
    const init = { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true };
    target.dispatchEvent(new KeyboardEvent("keydown", init));
    target.dispatchEvent(new KeyboardEvent("keyup", init));
  }

  /** Cierra la vista previa sin enviar y acepta «¿Descartar la selección?». */
  async function discardPreview() {
    if (!previewOpen()) return true;
    const discard = () =>
      [...document.querySelectorAll(sel().dialog.join(", "))]
        .flatMap((dialog) => all(sel().dialogButton, dialog))
        .find((b) => /^(descartar|discard)$/i.test(collapse(b.textContent)));
    const confirmDiscard = async () => {
      await until(() => discard() || !previewOpen(), 1500);
      discard()?.click();
      return Boolean(await until(() => !previewOpen(), 1500));
    };
    pressEscape();
    if (await confirmDiscard()) return true;
    first(sel().previewClose)?.click();
    return confirmDiscard();
  }

  function transferOf(file) {
    const transfer = new DataTransfer();
    transfer.items.add(file);
    return transfer;
  }

  /** El `input` del menú del clip para este archivo; el de stickers solo acepta imágenes. */
  function fileInputFor(file) {
    const inputs = [...document.querySelectorAll(sel().fileInput.join(", "))];
    const accepts = (input, type) => (input.accept || "*").includes(type);
    const anything = inputs.find((input) => (input.accept || "*").split(",").some((a) => /^\*(\/\*)?$/.test(a.trim())));
    if (/^(image|video)\//.test(file.type)) {
      return inputs.find((i) => accepts(i, "image/") && accepts(i, "video/")) ?? anything;
    }
    if (file.type.startsWith("audio/")) return inputs.find((i) => accepts(i, "audio/")) ?? anything;
    return anything;
  }

  async function openPreview(file, alive) {
    const box = first(sel().composer);
    if (!box) return false;
    focusEnd(box);
    await wait(60);
    box.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: transferOf(file), bubbles: true, cancelable: true })
    );
    if (await until(previewOpen, 5000, alive)) return true;
    if (!alive()) return false;

    const clip = first(sel().attachButton);
    (clip?.closest('button, [role="button"]') ?? clip)?.click();
    const input = await until(() => fileInputFor(file), 3000, alive);
    if (!input) {
      pressEscape(); // deja cerrado el menú
      return false;
    }
    input.files = transferOf(file).files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return Boolean(await until(previewOpen, 10_000, alive));
  }

  /**
   * Envía los archivos, uno por vista previa; `caption` va con el primero.
   * Lanza un `Error` con el motivo si algo no sale. Llama a `onSent` apenas
   * WhatsApp acepta cada uno, antes de verlo en el chat: así un reintento no
   * lo repite.
   */
  async function attachFiles(files, caption = "", { alive = () => true, typing = false, check = () => {}, onSent = () => {} } = {}) {
    for (const [index, file] of files.entries()) {
      if (index > 0) await wait(random(1500, 3000));
      check();
      if (!(await discardPreview())) throw new Error("Hay una vista previa abierta que no se pudo cerrar");
      const before = outgoingCount();
      if (!(await openPreview(file, alive))) {
        check();
        throw new Error("WhatsApp no abrió la vista previa del adjunto");
      }
      if (index === 0 && caption) {
        const list = sel().caption;
        if (!(await until(() => first(list), 3000, alive))) {
          check();
          throw new Error("El adjunto no admite comentario: usa «texto aparte»");
        }
        const written = typing ? await typeText(caption, { alive, list }) : await insertInto(list, caption);
        check();
        if (!written) throw new Error("El comentario del adjunto no quedó bien escrito");
      }
      const button = await until(previewSendButton, 5000, alive);
      check();
      if (!button) throw new Error("No se encontró el botón de enviar el adjunto");
      const amount = Number(/\d+/.exec(button.getAttribute("aria-label") ?? "")?.[0] ?? 1);
      if (amount !== 1) throw new Error("La vista previa tiene más de un archivo");
      button.click();
      if (!(await until(() => !previewOpen(), 30_000))) throw new Error("WhatsApp no envió el adjunto");
      await onSent(index);
      if (!(await waitForSent(before, "", 60_000))) throw new Error("No se vio salir el adjunto");
    }
  }

  globalThis.SociDom = Object.freeze({
    wait,
    until,
    random,
    openChatByPhone,
    waitComposer,
    isBlocked,
    clearComposer,
    typeText,
    attachFiles,
    discardPreview,
    waitForSent,
    outgoingCount,
    alreadySent,
    detectInvalidNumberDialog,
    isLoggedOut,
    readOpenChat,
    insertText,
    clickSend,
    currentChatKey,
    composerText,
    first,
  });
})();
