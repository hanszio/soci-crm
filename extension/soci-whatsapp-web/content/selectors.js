/**
 * Todos los selectores del DOM de WhatsApp Web. Cada entrada es una lista de
 * respaldos en orden de preferencia: cuando WhatsApp cambie, se toca solo aquí.
 */
(() => {
  globalThis.SOCI_SEL = Object.freeze({
    main: ["#main"],
    header: ["#main header"],
    headerTitle: ['span[dir="auto"]', "[title]"],
    headerSubtitle: ['span[title*=","]', 'span[dir="auto"]'],
    // «Información de contacto»: muestra el número aunque el contacto esté guardado con otro nombre.
    infoOpen: [
      '#main header [title="Información de contacto"]',
      '#main header [title="Contact info"]',
      '#main header [title="Info. del contacto"]',
    ],
    infoDrawer: ['[data-testid="chat-info-drawer"]'],
    infoClose: [
      '[data-testid="drawer-right"] button[aria-label="Cerrar"]',
      '[data-testid="drawer-right"] button[aria-label="Close"]',
    ],
    messages: [
      "#main .copyable-area .copyable-text[data-pre-plain-text]",
      "#main .copyable-text[data-pre-plain-text]",
    ],
    /** Filas del chat en orden del DOM (la primera lista que encuentre algo). */
    rows: ['#main [role="row"]', '#main [data-testid^="conv-msg-"]', "#main .focusable-list-item"],
    messageRow: ['[role="row"]', '[data-testid^="conv-msg-"]', ".focusable-list-item"],
    /** Lo que distingue a un mensaje de otras filas (avisos, separadores, emojis). */
    messageContent: [
      '[data-testid^="conv-msg-"]',
      '[data-testid="msg-container"]',
      ".copyable-text",
      '[class*="message-in"]',
      '[class*="message-out"]',
    ],
    bubbleBox: [".copyable-text", '[data-testid="msg-container"]'],
    /** La cola solo la lleva la primera burbuja de cada grupo seguido. */
    tailOut: ['[data-icon="tail-out"]', '[data-testid="tail-out"]'],
    tailIn: ['[data-icon="tail-in"]', '[data-testid="tail-in"]'],
    /** Estado de entrega: solo lo llevan las salientes. */
    statusIcon: [
      '[data-icon="msg-check"]',
      '[data-icon="msg-dblcheck"]',
      '[data-icon="msg-time"]',
      '[data-icon="msg-dblcheck-ack"]',
    ],
    statusLabel: ["[aria-label]"],
    quoted: ['[data-testid="quoted-message"]'],
    author: ['[data-testid="author"]'],
    messageOut: [".message-out", '[class*="message-out"]'],
    messageIn: [".message-in", '[class*="message-in"]'],
    messageId: ["[data-id]"],
    messageText: [".selectable-text"],
    groupMarker: ['#main [data-id*="@g.us"]'],
    composer: [
      '#main footer div[contenteditable="true"][data-lexical-editor]',
      '#main footer div[contenteditable="true"]',
    ],
    send: [
      '#main footer [data-icon="send"]',
      '#main footer [data-icon="wds-ic-send-filled"]',
      '#main footer button[aria-label="Send"]',
      '#main footer button[aria-label="Enviar"]',
      '#main [data-icon="send"]',
      '#main [data-icon="wds-ic-send-filled"]',
      '#main button[aria-label="Send"]',
      '#main button[aria-label="Enviar"]',
    ],
    blocked: [
      '#main footer > div[data-testid="block-message"]',
      "#main footer > div._amm8",
      "#main footer._amm5",
    ],
    /** Aviso de un número sin WhatsApp: se reconoce por el texto (`dom.js`). */
    dialog: ['[role="dialog"]'],
    dialogButton: ["button", '[role="button"]'],
    /** Vista previa de un adjunto: su botón de enviar y el campo del comentario. */
    previewSend: [
      '[aria-label^="Enviar "][aria-label*="seleccionado"]',
      '[aria-label^="Send "][aria-label*="selected"]',
    ],
    caption: [
      '[contenteditable="true"][aria-label*="comentario" i]',
      '[contenteditable="true"][aria-placeholder*="comentario" i]',
      '[contenteditable="true"][data-placeholder*="comentario" i]',
      '[contenteditable="true"][aria-label*="caption" i]',
      '[contenteditable="true"][aria-placeholder*="caption" i]',
      '[data-testid="media-caption-input-container"] [contenteditable="true"]',
    ],
    previewClose: [
      '[role="button"][aria-label="Cerrar"]',
      'button[aria-label="Cerrar"]',
      '[role="button"][aria-label="Close"]',
      'button[aria-label="Close"]',
    ],
    attachButton: [
      '#main footer button[aria-label="Adjuntar"]',
      '#main footer button[aria-label="Attach"]',
      '#main footer [data-icon="attach-menu-plus"]',
      '#main footer [data-icon="plus-rounded"]',
      '#main footer [data-icon="plus"]',
      '#main button[aria-label="Adjuntar"]',
    ],
    fileInput: ['input[type="file"]'],
    chatList: ["#side", "#pane-side"],
    qr: ['canvas[aria-label*="QR" i]', '[data-testid="qrcode"]', "[data-ref] canvas"],
    appReady: ["#side", "#pane-side", "#main"],
    /** El título «WhatsApp» de la lista de chats: el botón va a su lado. */
    listTitle: [
      '[data-testid="chatlist-header"] h1',
      "#side header h1",
      "#app header h1",
      "#side header [title='WhatsApp']",
    ],
    /** El botón «Chats» de la barra izquierda: el nuestro va debajo. */
    railAnchor: [
      'header button[aria-label="Chats"]',
      'header button[aria-label^="Chats"]',
      'button[data-navbar-item="true"]',
      'header [data-icon="chats-filled"]',
      'header [data-icon="wds-ic-chat-filled"]',
    ],
  });
})();
