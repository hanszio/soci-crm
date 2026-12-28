/**
 * Único que habla con Soci. El content script solo dice QUÉ quiere
 * (`me`, `reply`, `file`, `catalog`, `knowledge…`, `campaign…`, y el canal: `channelInbox`, `outbox…`): la URL y el token salen de `chrome.storage.local`,
 * así que la página no puede desviar el Bearer a otro sitio.
 */
const SERVERS = [
  "http://localhost:3100",
  "https://soci-staging.vibedigital.agency",
  "https://soci.vibedigital.agency",
];
const DEFAULT_SERVER = "https://soci-staging.vibedigital.agency";
const FILE_ID = /^[a-z0-9_]{1,64}$/;
const TIMEOUT_MS = 90_000;
/** Chrome corta los mensajes de más de 64 MB, y en base64 el archivo crece un tercio. */
const MAX_FILE_BYTES = 45 * 1024 * 1024;
const MAX_WAIT_MS = 20_000;

const ERRORS = {
  401: "Token inválido o revocado",
  402: "Licencia vencida o sin puestos: contacta a tu proveedor de Soci",
  404: "Este servidor no tiene la extensión activada",
  409: "El agente ya está respondiendo, intenta en unos segundos",
  422: "Soci no pudo leer los mensajes de este chat",
  429: "Demasiados pedidos, espera un minuto",
};
const NETWORK_ERROR = "No se pudo conectar con el servidor";

const fail = (status, error) => ({ ok: false, status, error });

/** El motivo que da Soci, para las acciones donde el mensaje genérico no sirve. */
const DETAILED = [403, 409, 413, 415, 422];
async function serverMessage(response) {
  try {
    return (await response.json()).error?.message;
  } catch {
    return undefined;
  }
}

async function call(path, init = {}, detailed = false) {
  const stored = await chrome.storage.local.get(["server", "token"]);
  const server = stored.server ?? DEFAULT_SERVER;
  if (!SERVERS.includes(server)) return { failure: fail(0, "Servidor no permitido") };
  if (!stored.token) return { failure: fail(0, "Falta el token: configúralo en Ajustes") };
  try {
    const response = await fetch(server + path, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${stored.token}` },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const reason = detailed && DETAILED.includes(response.status) ? await serverMessage(response) : undefined;
      const message = reason ?? ERRORS[response.status] ?? `Error del servidor (${response.status})`;
      return { failure: fail(response.status, message) };
    }
    return { response };
  } catch {
    return { failure: { ...fail(0, NETWORK_ERROR), retry: true } };
  }
}

async function json(path, init, detailed) {
  const { response, failure } = await call(path, init, detailed);
  if (failure) return failure;
  try {
    return { ok: true, status: response.status, data: await response.json() };
  } catch {
    return fail(response.status, "El servidor respondió algo que no se entiende");
  }
}

function fileNameFrom(header, fallback) {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header ?? "")?.[1];
  try {
    return encoded ? decodeURIComponent(encoded) : fallback;
  } catch {
    return fallback;
  }
}

const validId = (id) => typeof id === "string" && FILE_ID.test(id);

async function campaignPost(id, action, body) {
  if (!validId(id)) return fail(0, "Campaña no válida");
  const result = await json(`/api/waweb/campaigns/${id}/${action}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return result.status === 404 ? fail(404, "La campaña ya no existe en Soci") : result;
}

async function file(id, folder, suffix = "") {
  if (!validId(id)) return fail(0, "Archivo no válido");
  const { response, failure } = await call(`/api/waweb/${folder}/${id}${suffix}`);
  if (failure) {
    return failure.status === 404 ? fail(404, "Archivo no encontrado") : failure;
  }
  let bytes;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    return { ...fail(0, NETWORK_ERROR), retry: true };
  }
  if (bytes.length > MAX_FILE_BYTES) return fail(0, "El archivo pesa más de 45 MB: la extensión no puede enviarlo");
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const mimeType = response.headers.get("content-type") || "application/octet-stream";
  return {
    ok: true,
    status: response.status,
    fileName: fileNameFrom(response.headers.get("content-disposition"), id),
    mimeType,
    dataUrl: `data:${mimeType};base64,${btoa(binary)}`,
  };
}

/** Canal (028): el puente quiere base64 puro, sin el prefijo `data:`. */
async function outboxFile(id) {
  const result = await file(id, "outbox", "/file");
  if (!result.ok) return result;
  const { dataUrl, ...rest } = result;
  return { ...rest, base64: dataUrl.slice(dataUrl.indexOf(",") + 1) };
}

const postJson = (path, body) =>
  json(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, true);

/** Lo que llega del puente ya viene validado por el content script; aquí solo se acota. */
function channelInbox(messages) {
  if (!Array.isArray(messages) || messages.length === 0 || messages.length > 50) return Promise.resolve(fail(0, "Lote no válido"));
  return postJson("/api/waweb/inbox", { messages });
}

function outboxReport(id, body) {
  if (!validId(id)) return Promise.resolve(fail(0, "Mensaje no válido"));
  const valid =
    (body?.status === "sent" && typeof body.waId === "string") ||
    (body?.status === "failed" && typeof body.reason === "string");
  if (!valid) return Promise.resolve(fail(0, "Reporte no válido"));
  return postJson(`/api/waweb/outbox/${id}`, body);
}

/** El archivo llega en base64 desde la pestaña: los mensajes de Chrome no llevan binarios. */
function upload(path, { fileName, mimeType, base64 }) {
  let bytes;
  try {
    bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  } catch {
    return Promise.resolve(fail(0, "Archivo no válido"));
  }
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: mimeType || "application/octet-stream" }), fileName);
  return json(path, { method: "POST", body: form }, true);
}

const CAMPAIGN_ACTIONS = ["state", "preview"];

/** Crear y editar campañas: siempre con el motivo que da Soci. */
async function campaignEdit(message) {
  const { id } = message;
  if (message.type !== "campaignCreate" && !validId(id)) return fail(0, "Campaña no válida");
  const base = `/api/waweb/campaigns${id ? `/${id}` : ""}`;
  const send = (path, method, body) =>
    json(path, {
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    }, true);
  let result;
  switch (message.type) {
    case "campaignCreate":
      return send(base, "POST", message.fields ?? {});
    case "campaignGet":
      result = await send(base, "GET");
      break;
    case "campaignUpdate":
      result = await send(base, "PATCH", message.fields ?? {});
      break;
    case "campaignDelete":
      result = await send(base, "DELETE");
      break;
    case "campaignAction":
      if (!CAMPAIGN_ACTIONS.includes(message.action)) return fail(0, "Pedido desconocido");
      result = await send(`${base}/${message.action}`, "POST", message.body ?? {});
      break;
    case "campaignCsv": {
      const query = new URLSearchParams();
      if (message.commit) query.set("commit", "1");
      if (message.mapping) query.set("mapping", JSON.stringify(message.mapping));
      result = await upload(`${base}/csv?${query}`, message);
      break;
    }
    case "campaignAttach":
      result = await upload(`${base}/attachments`, message);
      break;
    case "campaignDetach":
      if (!validId(message.attachmentId)) return fail(0, "Adjunto no válido");
      result = await send(`${base}/attachments/${message.attachmentId}`, "DELETE");
      break;
    default:
      return fail(0, "Pedido desconocido");
  }
  return result.status === 404 && !result.ok ? fail(404, "La campaña ya no existe en Soci") : result;
}

// ---- 030: aviso de traspaso ----

/** Los temas que piden atención ya: el aviso se queda hasta que lo cierren. */
const URGENT_TOPICS = ["bot", "hostil", "descuento", "operaciones", "persona"];

function notify(message) {
  const text = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const title = text(message.title, 80);
  if (!title) return Promise.resolve(fail(0, "Aviso vacío"));
  return new Promise((resolve) => {
    chrome.notifications.create(
      `soci-handoff-${Date.now()}`,
      {
        type: "basic",
        iconUrl: "icons/icon-128.png",
        title,
        message: text(message.body, 240) || " ",
        priority: 2,
        requireInteraction: URGENT_TOPICS.includes(message.topic),
      },
      () => resolve({ ok: true })
    );
  });
}

// Clic en el aviso: vuelve a la pestaña de WhatsApp Web.
chrome.notifications.onClicked.addListener(async (id) => {
  if (!id.startsWith("soci-handoff-")) return;
  chrome.notifications.clear(id);
  const [tab] = await chrome.tabs.query({ url: "https://web.whatsapp.com/*" });
  if (!tab?.id) return;
  await chrome.tabs.update(tab.id, { active: true });
  if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
});

function handle(message) {
  switch (message?.type) {
    case "me":
      return json("/api/waweb/me");
    case "reply":
      return json("/api/waweb/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(message.payload),
      });
    case "file":
      return file(message.id, "files");
    case "catalog":
      return json("/api/waweb/catalog");
    case "knowledge":
      return json("/api/waweb/knowledge", {}, true);
    case "knowledgeAdd":
      return json("/api/waweb/knowledge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: message.url }),
      }, true);
    case "catalogUpload":
      return upload("/api/waweb/catalog/upload", message);
    case "campaigns":
      return json("/api/waweb/campaigns");
    case "campaignNext":
      return campaignPost(message.id, "next", {});
    case "campaignReport":
      return campaignPost(message.id, "report", message.payload);
    case "campaignFile":
      return file(message.id, "campaign-files");
    case "campaignCreate":
    case "campaignGet":
    case "campaignUpdate":
    case "campaignDelete":
    case "campaignAction":
    case "campaignCsv":
    case "campaignAttach":
    case "campaignDetach":
      return campaignEdit(message);
    case "channelInbox":
      return channelInbox(message.messages);
    case "outboxClaim":
      return postJson("/api/waweb/outbox/claim", { max: Math.min(5, Math.max(1, Math.round(Number(message.max)) || 1)) });
    case "outboxReport":
      return outboxReport(message.id, message.body);
    case "outboxFile":
      return outboxFile(message.id);
    case "notify":
      return notify(message);
    // Chrome frena los relojes de una pestaña oculta hasta uno por minuto; aquí no.
    case "wait":
      return new Promise((resolve) => {
        setTimeout(() => resolve({ ok: true }), Math.min(Number(message.ms) || 0, MAX_WAIT_MS));
      });
    default:
      return Promise.resolve(fail(0, "Pedido desconocido"));
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(message).then(sendResponse, () => sendResponse(fail(0, NETWORK_ERROR)));
  return true; // la respuesta llega después
});
