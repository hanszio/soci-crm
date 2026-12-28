/**
 * Asistente para crear una campaña desde la extensión, como el «Sender» de
 * otras herramientas: lista en CSV, textos con variantes, adjuntos y ritmo.
 * Todo se guarda en Soci a medida que se avanza (queda como borrador); las
 * reglas (bajas, tope, horario, pausa mínima) las sigue aplicando Soci.
 */
(() => {
  const panel = globalThis.SociPanel;
  const { h, button, note, section, toggleRow, sizeOf } = panel.ui;

  const STEPS = ["Contactos", "Mensaje", "Adjuntos", "Envío"];
  const MAX_CSV_BYTES = 5 * 1024 * 1024;
  /** En base64 un archivo mayor no cabe en un mensaje de Chrome. */
  const MAX_FILE_BYTES = 45 * 1024 * 1024;
  const MAX_BODIES = 5;
  const SAFE_DAILY_CAP = 40;
  const CAPS = [10, 20, 30, 40, 60, 80, 100, 150, 200];
  const BUILTIN = ["nombre", "primer_nombre", "saludo_hora"];
  const CAP_RISK =
    "Más de 40 por día aumenta mucho el riesgo de que WhatsApp bloquee el número. WhatsApp Web no tiene un cupo oficial: este tope es tuyo";
  const DEFAULTS = {
    delayMinSec: 45,
    delayMaxSec: 120,
    dailyCap: 40,
    windowStartHour: 9,
    windowEndHour: 20,
    typingSim: true,
    textMode: "junto",
    captionMode: "texto_aparte",
  };

  let ask = null;
  let onClose = () => {};
  let onStarted = () => {};
  let root = null;
  let state = null;
  /** Partes que cambian sin redibujar el paso (para no perder lo que se escribe). */
  let parts = {};

  const fresh = () => ({
    step: 0,
    visited: 0,
    busy: false,
    message: null,
    id: null,
    name: "",
    countryCode: "51",
    csv: null, // { fileName, mimeType, base64 }
    preview: null,
    mapping: { phone: null, name: null },
    mappingTouched: false,
    loaded: false,
    imported: null, // conteos del alta, o `{ added: n }` de un borrador
    greetings: "",
    bodies: [""],
    attachments: [],
    fields: { ...DEFAULTS },
    samples: null,
    consent: false,
    focused: null,
  });

  const base64Of = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });

  // ---- Estado y avisos ----

  function say(text, kind = "muted") {
    state.message = text ? { text, kind } : null;
    if (!parts.message) return;
    parts.message.textContent = text ?? "";
    parts.message.className = `soci-ext-note soci-ext-note-${kind}`;
  }

  function setBusy(busy) {
    state.busy = busy;
    for (const el of root?.querySelectorAll("[data-soci-lock]") ?? []) el.disabled = busy;
  }

  /** Corre un pedido con el panel bloqueado; devuelve la respuesta o `null` si falló. */
  async function run(progress, request) {
    if (state.busy) return null;
    setBusy(true);
    say(progress);
    let response;
    try {
      response = await ask(await request());
    } catch {
      response = { ok: false, error: "No se pudo leer el archivo" };
    }
    setBusy(false);
    if (!response.ok) {
      say(response.error, "error");
      return null;
    }
    say(null);
    return response;
  }

  const defaultName = () =>
    `Campaña ${new Date().toLocaleDateString("es", { day: "2-digit", month: "2-digit" })}`;

  /** El borrador en Soci: se crea al subir la lista. */
  async function ensureDraft() {
    if (state.id) return true;
    const response = await run("Creando el borrador…", () => ({
      type: "campaignCreate",
      fields: { name: state.name.trim() || defaultName(), defaultCountryCode: state.countryCode.trim() || null, ...state.fields },
    }));
    if (!response) return false;
    state.id = response.data.campaign.id;
    if (!state.name.trim()) state.name = response.data.campaign.name;
    return true;
  }

  const update = (fields, progress = "Guardando…") =>
    run(progress, () => ({ type: "campaignUpdate", id: state.id, fields }));

  const messageFields = () => ({
    greetings: state.greetings.split("\n").map((line) => line.trim()).filter(Boolean),
    bodies: state.bodies.map((body) => body.trim()).filter(Boolean),
  });

  // ---- Paso 1: contactos ----

  async function previewCsv() {
    if (!state.csv || !(await ensureDraft())) return;
    const mapping = state.mapping.phone ? { phone: state.mapping.phone, name: state.mapping.name } : null;
    const response = await run("Leyendo el archivo…", () => ({ type: "campaignCsv", id: state.id, ...state.csv, mapping }));
    if (!response) return renderCsv();
    const preview = response.data.preview;
    state.preview = preview;
    state.mapping.phone ??= preview.suggested.phone;
    if (state.mapping.name === null && !state.mappingTouched) state.mapping.name = preview.suggested.name;
    renderCsv();
  }

  async function chooseCsv(file) {
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) return say("El archivo pasa de 5 MB", "error");
    let base64;
    try {
      base64 = await base64Of(file);
    } catch {
      return say("No se pudo leer el archivo", "error");
    }
    state.csv = { fileName: file.name, mimeType: file.type || "text/csv", base64 };
    state.preview = null;
    state.mapping = { phone: null, name: null };
    state.mappingTouched = false;
    await previewCsv();
  }

  async function changeCountry(value) {
    state.countryCode = value.trim();
    if (!state.id) return;
    if (await update({ defaultCountryCode: state.countryCode || null })) await previewCsv();
  }

  function csvSummary() {
    const { preview, mapping } = state;
    if (state.imported) {
      const { added, invalid = 0, duplicated = 0, optedOut = 0 } = state.imported;
      const extra = [];
      if (invalid) extra.push(`${invalid} sin teléfono válido`);
      if (duplicated) extra.push(`${duplicated} repetidos`);
      if (optedOut) extra.push(`${optedOut} dados de baja`);
      return [
        h("div", { class: "soci-ext-card soci-ext-card-ok" },
          h("strong", { text: `Lista cargada: ${added} destinatarios` }),
          extra.length ? note(`Se dejaron fuera: ${extra.join(", ")}`) : null,
          note("Para usar otra lista, crea otra campaña.")),
      ];
    }
    if (!preview) return [];
    const column = (label, key, optional) =>
      h("label", { class: "soci-ext-field" }, h("span", { class: "soci-ext-label", text: label }),
        h("select", {
          class: "soci-ext-input",
          "data-soci-lock": "1",
          disabled: state.busy,
          onchange: (event) => {
            state.mapping[key] = event.target.value || null;
            state.mappingTouched = true;
            if (key === "phone") previewCsv();
            else renderCsv();
          },
        },
        optional ? h("option", { value: "", text: "— Ninguna —" }) : null,
        ...preview.headers.map((header) => h("option", { value: header, text: header, selected: mapping[key] === header }))));
    const phones = preview.phones;
    const nodes = [
      h("div", { class: "soci-ext-card soci-ext-view" },
        h("div", { class: "soci-ext-row" },
          h("strong", { class: "soci-ext-file-name", text: state.csv?.fileName ?? "Archivo" }),
          h("span", { class: "soci-ext-chip soci-ext-chip-ok", text: `${preview.rows} filas` })),
        h("div", { class: "soci-ext-range" }, column("Columna del teléfono", "phone", false), column("Columna del nombre", "name", true)),
        phones && phones.invalid ? note(`${phones.invalid} filas sin un teléfono válido: se omitirán`, "warn") : null,
        phones && phones.completed ? note(`A ${phones.completed} números se les agregará el código +${state.countryCode}`) : null,
        phones && phones.withoutCountryCode
          ? note(`${phones.withoutCountryCode} números parecen locales y no tienen código de país: escríbelo arriba`, "error")
          : null,
        !mapping.phone ? note("Elige la columna que tiene los teléfonos", "error") : null,
        sampleTable(preview)),
    ];
    return nodes;
  }

  function sampleTable(preview) {
    const phoneAt = preview.headers.indexOf(state.mapping.phone ?? "");
    const nameAt = preview.headers.indexOf(state.mapping.name ?? "");
    if (phoneAt < 0) return null;
    const rows = preview.sample.slice(0, 3).map((row) =>
      h("tr", {}, h("td", { text: row[nameAt] ?? "—" }), h("td", { text: row[phoneAt] ?? "" })));
    return h("table", { class: "soci-ext-table" },
      h("thead", {}, h("tr", {}, h("th", { text: "Nombre" }), h("th", { text: "Teléfono" }))),
      h("tbody", {}, ...rows));
  }

  function renderCsv() {
    parts.csv?.replaceChildren(...csvSummary());
  }

  function stepContacts() {
    const name = h("input", { class: "soci-ext-input", name: "campaignName", maxLength: 80, placeholder: defaultName(),
      value: state.name, oninput: (e) => (state.name = e.target.value) });
    const country = h("input", { class: "soci-ext-input soci-ext-input-short", name: "countryCode", inputMode: "numeric",
      maxLength: 5, value: state.countryCode, onchange: (e) => changeCountry(e.target.value) });
    const file = h("input", { type: "file", class: "soci-ext-file", name: "campaignCsv", accept: ".csv,text/csv,.txt",
      "data-soci-lock": "1", onchange: (e) => chooseCsv(e.target.files[0]) });
    parts.csv = h("div", { class: "soci-ext-view" });
    renderCsv();
    return [
      h("label", { class: "soci-ext-field" }, h("span", { class: "soci-ext-label", text: "Nombre de la campaña" }), name),
      state.imported
        ? null
        : h("label", { class: "soci-ext-drop" },
            h("strong", { text: state.csv ? "Cambiar archivo CSV" : "Elegir archivo CSV" }),
            note("Una fila por persona, con una columna de teléfono. Hasta 5000 filas."),
            file),
      state.imported
        ? null
        : h("label", { class: "soci-ext-field" },
            h("span", { class: "soci-ext-label", text: "Código de país para números sin él" }),
            h("div", { class: "soci-ext-inline" }, h("span", { class: "soci-ext-prefix", text: "+" }), country)),
      parts.csv,
    ];
  }

  async function leaveContacts() {
    if (state.imported) {
      if (state.name.trim()) await update({ name: state.name.trim() });
      return Boolean(state.imported);
    }
    const missing = !state.preview ? "Elige el archivo CSV con tu lista" : !state.mapping.phone ? "Elige la columna del teléfono" : null;
    if (missing) {
      say(missing, "error");
      return false;
    }
    if (state.name.trim() && !(await update({ name: state.name.trim() }))) return false;
    const response = await run("Cargando la lista…", () => ({
      type: "campaignCsv",
      id: state.id,
      ...state.csv,
      commit: true,
      mapping: { phone: state.mapping.phone, name: state.mapping.name },
    }));
    if (!response) return false;
    state.imported = response.data.counts;
    if (state.imported.added === 0) {
      say("Ningún número quedó para enviar: revisa la columna del teléfono y el código de país", "error");
      return false;
    }
    return true;
  }

  // ---- Paso 2: mensaje ----

  function insertVariable(name) {
    const target = state.focused?.isConnected ? state.focused : parts.bodies?.querySelector("textarea");
    if (!target) return;
    const token = `{{${name}}}`;
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    target.setRangeText(token, start, end, "end");
    target.dispatchEvent(new Event("input"));
    target.focus();
  }

  function variableChips() {
    const columns = (state.preview?.headers ?? []).filter((header) => header !== state.mapping.phone);
    return h("div", { class: "soci-ext-chips" },
      ...[...BUILTIN, ...columns].map((name) =>
        h("button", { type: "button", class: "soci-ext-chip soci-ext-chip-btn", text: `{{${name}}}`,
          onmousedown: (e) => e.preventDefault(), onclick: () => insertVariable(name) })));
  }

  function bodyArea(index) {
    const area = h("textarea", {
      class: "soci-ext-input soci-ext-reply",
      rows: 4,
      maxLength: 4000,
      value: state.bodies[index],
      placeholder: index === 0 ? "Te escribo por tu consulta sobre {el viaje|el tour}…" : "Otra forma de decir lo mismo",
      "aria-label": `Texto ${index + 1}`,
      oninput: () => (state.bodies[index] = area.value),
      onfocus: () => (state.focused = area),
    });
    const remove = state.bodies.length > 1
      ? button("Quitar", () => {
          state.bodies.splice(index, 1);
          renderBodies();
        }, "link")
      : null;
    return h("div", { class: "soci-ext-field" },
      h("div", { class: "soci-ext-row" }, h("span", { class: "soci-ext-label", text: `Versión ${index + 1}` }), remove),
      area);
  }

  function renderBodies() {
    if (!parts.bodies) return;
    parts.bodies.replaceChildren(...state.bodies.map((_, i) => bodyArea(i)),
      state.bodies.length < MAX_BODIES
        ? button("+ Agregar otra versión", () => {
            state.bodies.push("");
            renderBodies();
            parts.bodies.querySelectorAll("textarea")[state.bodies.length - 1]?.focus();
          }, "secondary")
        : null);
  }

  async function showSamples() {
    const fields = messageFields();
    if (fields.bodies.length === 0) return say("Escribe al menos un texto", "error");
    if (!(await update(fields))) return;
    const response = await run("Armando ejemplos…", () => ({ type: "campaignAction", id: state.id, action: "preview" }));
    if (!response) return;
    parts.samples.replaceChildren(
      h("span", { class: "soci-ext-label", text: "Así les llegará (cada persona recibe una mezcla distinta)" }),
      ...response.data.samples.map((sample) =>
        h("div", { class: "soci-ext-bubble" },
          h("span", { class: "soci-ext-bubble-name", text: sample.name ?? "Sin nombre" }),
          ...sample.texts.map((text) => h("p", { text })))));
  }

  function stepMessage() {
    const greetings = h("textarea", {
      class: "soci-ext-input soci-ext-reply",
      rows: 3,
      value: state.greetings,
      placeholder: "{Hola|Buenas} {{primer_nombre}}\nHola {{primer_nombre}}, {{saludo_hora}}",
      "aria-label": "Saludos",
      oninput: () => (state.greetings = greetings.value),
      onfocus: () => (state.focused = greetings),
    });
    parts.bodies = h("div", { class: "soci-ext-view" });
    parts.samples = h("div", { class: "soci-ext-view" });
    renderBodies();
    return [
      section("Saludos",
        note("Uno por línea: a cada persona le toca uno al azar. Opcional."),
        greetings),
      section("Textos",
        note("Escribe varias versiones y usa {hola|buenas} para alternar palabras: así no todos reciben el mismo mensaje."),
        parts.bodies),
      section("Variables", note("Toca una para ponerla donde está el cursor."), variableChips()),
      button("Ver ejemplos", () => showSamples(), "secondary", { "data-soci-lock": "1" }),
      parts.samples,
    ];
  }

  async function leaveMessage() {
    const fields = messageFields();
    if (fields.bodies.length === 0) {
      say("Escribe al menos un texto", "error");
      return false;
    }
    return Boolean(await update(fields));
  }

  // ---- Paso 3: adjuntos ----

  function renderAttachments() {
    if (!parts.attachments) return;
    const kinds = { image: "Imagen", video: "Video", audio: "Audio", document: "Documento" };
    parts.attachments.replaceChildren(
      ...(state.attachments.length === 0 ? [note("Sin adjuntos: solo se enviará el texto.")] : []),
      ...state.attachments.map((attachment) =>
        h("div", { class: "soci-ext-card soci-ext-row", "data-soci-attachment": attachment.id },
          h("span", { class: "soci-ext-file-name", text: attachment.fileName }),
          h("span", { class: "soci-ext-note", text: `${kinds[attachment.kind] ?? attachment.kind} · ${sizeOf(attachment.fileSize)}` }),
          button("Quitar", () => detach(attachment.id), "link", { "data-soci-lock": "1" }))));
  }

  async function attach(files) {
    for (const file of files) {
      if (file.size > MAX_FILE_BYTES) {
        say(`${file.name} pesa más de 45 MB`, "error");
        continue;
      }
      const response = await run(`Subiendo ${file.name}…`, async () => ({
        type: "campaignAttach",
        id: state.id,
        fileName: file.name,
        mimeType: file.type,
        base64: await base64Of(file),
      }));
      if (!response) break;
      state.attachments.push(response.data.attachment);
      renderAttachments();
    }
    if (parts.attachInput) parts.attachInput.value = "";
  }

  async function detach(attachmentId) {
    const response = await run("Quitando…", () => ({ type: "campaignDetach", id: state.id, attachmentId }));
    if (!response) return;
    state.attachments = state.attachments.filter((a) => a.id !== attachmentId);
    renderAttachments();
  }

  function stepAttachments() {
    parts.attachInput = h("input", { type: "file", class: "soci-ext-file", name: "campaignFiles", multiple: true,
      accept: "application/pdf,image/jpeg,image/png,image/webp,video/mp4,video/3gpp,audio/mpeg,audio/ogg,audio/aac,audio/mp4,audio/amr",
      "data-soci-lock": "1", onchange: (e) => attach([...e.target.files]) });
    parts.attachments = h("div", { class: "soci-ext-view" });
    renderAttachments();
    const caption = toggleRow("Poner el texto como comentario del primer adjunto", state.fields.captionMode === "comentario_del_primer_adjunto",
      (e) => (state.fields.captionMode = e.target.checked ? "comentario_del_primer_adjunto" : "texto_aparte"));
    return [
      h("label", { class: "soci-ext-drop" },
        h("strong", { text: "Agregar archivos" }),
        note("PDF hasta 45 MB · imagen 5 MB · video y audio 16 MB. Hasta 10."),
        parts.attachInput),
      parts.attachments,
      caption.row,
    ];
  }

  // ---- Paso 4: envío ----

  function numberInput(name, min, max) {
    return h("input", { type: "number", class: "soci-ext-input", name, min: String(min), max: String(max), step: "1",
      value: String(state.fields[name]), oninput: (e) => (state.fields[name] = Number(e.target.value)) });
  }

  function hourSelect(name, from, to) {
    return h("select", { class: "soci-ext-input", name, onchange: (e) => (state.fields[name] = Number(e.target.value)) },
      ...Array.from({ length: to - from + 1 }, (_, i) => from + i).map((hour) =>
        h("option", { value: String(hour), text: `${hour}:00`, selected: state.fields[name] === hour })));
  }

  function stepSending() {
    const capWarning = h("p", { class: "soci-ext-note soci-ext-note-warn", text: CAP_RISK, hidden: state.fields.dailyCap <= SAFE_DAILY_CAP });
    const cap = h("select", { class: "soci-ext-input", name: "dailyCap", onchange: (e) => {
      state.fields.dailyCap = Number(e.target.value);
      capWarning.hidden = state.fields.dailyCap <= SAFE_DAILY_CAP;
    } }, ...CAPS.map((n) => h("option", { value: String(n), text: n === SAFE_DAILY_CAP ? `${n} (recomendado)` : String(n), selected: state.fields.dailyCap === n })));
    const typing = toggleRow("Simular que se escribe", state.fields.typingSim, (e) => (state.fields.typingSim = e.target.checked));
    const split = toggleRow("Saludo y texto en mensajes separados", state.fields.textMode === "separado",
      (e) => (state.fields.textMode = e.target.checked ? "separado" : "junto"));
    const consent = h("input", { type: "checkbox", name: "consent", checked: state.consent, onchange: (e) => (state.consent = e.target.checked) });
    const total = state.imported?.added ?? 0;
    return [
      section("Ritmo",
        h("div", { class: "soci-ext-field" }, h("span", { class: "soci-ext-label", text: "Pausa entre personas (segundos, mínimo 20)" }),
          h("div", { class: "soci-ext-range" },
            h("label", {}, h("span", { text: "Desde" }), numberInput("delayMinSec", 20, 7200)),
            h("label", {}, h("span", { text: "Hasta" }), numberInput("delayMaxSec", 20, 7200)))),
        h("label", { class: "soci-ext-field" }, h("span", { class: "soci-ext-label", text: "Tope por día" }), cap),
        capWarning,
        h("div", { class: "soci-ext-field" }, h("span", { class: "soci-ext-label", text: "Horario de envío" }),
          h("div", { class: "soci-ext-range" },
            h("label", {}, h("span", { text: "Desde" }), hourSelect("windowStartHour", 0, 23)),
            h("label", {}, h("span", { text: "Hasta" }), hourSelect("windowEndHour", 1, 24))))),
      section("Estilo", typing.row, split.row),
      h("div", { class: "soci-ext-card" },
        h("strong", { text: `${total} destinatarios · ${state.attachments.length} adjuntos` }),
        note(`A ${state.fields.dailyCap} por día, terminaría en unos ${Math.max(1, Math.ceil(total / state.fields.dailyCap))} días.`)),
      h("label", { class: "soci-ext-check" }, consent,
        h("span", { text: "Confirmo que estas personas me dieron su número o ya son clientes" })),
    ];
  }

  const sendingFields = () => {
    const { delayMinSec, delayMaxSec, dailyCap, windowStartHour, windowEndHour, typingSim, textMode, captionMode } = state.fields;
    return { delayMinSec, delayMaxSec, dailyCap, windowStartHour, windowEndHour, typingSim, textMode, captionMode };
  };

  async function saveDraft() {
    if (!(await update({ ...sendingFields(), captionMode: state.fields.captionMode }))) return;
    close("Borrador guardado");
  }

  async function startCampaign() {
    if (!state.consent) return say("Marca la casilla de consentimiento para iniciar", "error");
    if (!(await update(sendingFields()))) return;
    const response = await run("Iniciando…", () => ({
      type: "campaignAction",
      id: state.id,
      action: "state",
      body: { action: "start", consent: true },
    }));
    if (!response) return;
    const id = state.id;
    close(null);
    onStarted(id);
  }

  // ---- Armado ----

  const LEAVE = [leaveContacts, leaveMessage, async () => Boolean(await update({ captionMode: state.fields.captionMode })), null];
  const BUILD = [stepContacts, stepMessage, stepAttachments, stepSending];

  async function go(step) {
    if (state.busy || step === state.step) return;
    if (step > state.step) {
      for (let i = state.step; i < step; i++) if (!(await LEAVE[i]())) return;
    }
    state.step = step;
    state.visited = Math.max(state.visited, step);
    say(null);
    render();
  }

  function stepper() {
    return h("ol", { class: "soci-ext-steps" },
      ...STEPS.map((label, i) =>
        h("li", {},
          h("button", {
            type: "button",
            class: `soci-ext-step${i === state.step ? " soci-ext-step-active" : ""}${i < state.step ? " soci-ext-step-done" : ""}`,
            disabled: i > state.visited || state.busy,
            "aria-current": i === state.step ? "step" : null,
            onclick: () => go(i),
          }, h("span", { class: "soci-ext-step-n", text: String(i + 1) }), h("span", { text: label })))));
  }

  function render() {
    if (!root) return;
    parts = {};
    parts.message = h("p", { class: "soci-ext-note", "aria-live": "polite", "data-soci-form-status": "1" });
    const last = state.step === STEPS.length - 1;
    const footer = h("div", { class: "soci-ext-actions soci-ext-footer" },
      state.step > 0 ? button("Atrás", () => go(state.step - 1), "ghost", { "data-soci-lock": "1" }) : null,
      last ? button("Guardar borrador", () => saveDraft(), "secondary", { "data-soci-lock": "1", disabled: !state.id }) : null,
      last
        ? button("Iniciar campaña", () => startCampaign(), "primary", { "data-soci-lock": "1" })
        : button("Siguiente", () => go(state.step + 1), "primary", { "data-soci-lock": "1" }));
    root.replaceChildren(
      h("div", { class: "soci-ext-row" },
        h("h2", { class: "soci-ext-chat", text: state.id && state.loaded ? "Continuar campaña" : "Nueva campaña" }),
        button("Cancelar", () => close(state.id ? "Quedó guardada como borrador" : null), "link")),
      stepper(),
      ...BUILD[state.step]().filter(Boolean),
      parts.message,
      footer);
    if (state.message) say(state.message.text, state.message.kind);
    setBusy(state.busy);
  }

  function close(message) {
    panel.showCampaignForm(false);
    root?.replaceChildren();
    root = null;
    state = null;
    parts = {};
    onClose(message);
  }

  /** Abre el asistente; con `id`, sigue un borrador. */
  async function open(id = null) {
    root = panel.showCampaignForm(true);
    state = fresh();
    render();
    if (!id) return;
    const response = await run("Cargando el borrador…", () => ({ type: "campaignGet", id }));
    if (!response) return;
    const c = response.data.campaign;
    Object.assign(state, {
      id: c.id,
      loaded: true,
      name: c.name,
      countryCode: c.defaultCountryCode ?? "",
      greetings: c.greetings.join("\n"),
      bodies: c.bodies.length ? [...c.bodies] : [""],
      attachments: c.attachments,
      fields: Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, c[key]])),
      imported: c.counts.pendiente > 0 ? { added: c.counts.pendiente } : null,
    });
    state.visited = state.imported ? (c.bodies.length ? 3 : 1) : 0;
    render();
  }

  const isOpen = () => Boolean(state);

  /** `deps`: `{ ask, onClose(message), onStarted(id) }`. */
  function init(deps) {
    ({ ask, onClose, onStarted } = deps);
  }

  globalThis.SociCampaignForm = Object.freeze({ init, open, isOpen });
})();
