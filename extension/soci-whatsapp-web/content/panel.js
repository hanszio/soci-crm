/**
 * El panel y los botones de Soci. Solo dibuja: recibe datos y avisa por
 * `handlers`. Todo texto del chat o del servidor entra por `textContent`.
 */
(() => {
  const SVG = "http://www.w3.org/2000/svg";
  const SERVERS = [
    ["Local", "http://localhost:3100"],
    ["Staging", "https://soci-staging.vibedigital.agency"],
    ["Producción", "https://soci.vibedigital.agency"],
  ];
  const RISK =
    "WhatsApp no permite automatizar cuentas normales: usar el modo automático puede hacer que bloqueen el número. Úsalo con moderación";
  const CAMPAIGN_RISK =
    "WhatsApp no permite automatizar cuentas normales: enviar campañas puede hacer que bloqueen el número. Escribe solo a quien te dio su número o ya es cliente";
  const CAP_RISK =
    "Más de 40 por día aumenta mucho el riesgo de que WhatsApp bloquee el número. WhatsApp Web no tiene un cupo oficial: este tope es tuyo";
  const SAFE_DAILY_CAP = 40;

  let handlers = {};
  let root = null;
  let views = {};
  let tabs = {};
  let form = {};
  /** Partes de Campañas. El estado cambia cada segundo: va aparte de la lista para no borrar un botón a medio pulsar. */
  let campaign = {};
  /** Partes de Conocimiento: los campos se crean una vez, para no borrar lo escrito al redibujar la lista. */
  let knowledge = {};
  let banner = null;
  let connection = null;

  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (key === "class") el.className = value;
      else if (key === "text") el.textContent = value;
      else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
      else if (key in el) el[key] = value;
      else el.setAttribute(key, value);
    }
    el.append(...children.filter(Boolean));
    return el;
  }

  /** La «v» de la marca (`src/lib/brand.ts`). */
  function mark() {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "soci-ext-mark");
    for (const [d, stroke] of [
      ["M4 5c2 8 5 14.5 7.8 14.7 2.3.2 3.7-4.1 4.7-8.2", "currentColor"],
      ["M16.5 11.5c.8-3 2-5.5 4-6.1", "#3fdcff"],
    ]) {
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", d);
      path.setAttribute("stroke", stroke);
      path.setAttribute("stroke-width", "3.4");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("fill", "none");
      svg.append(path);
    }
    return svg;
  }

  const button = (text, onclick, variant = "primary", extra = {}) =>
    h("button", { type: "button", class: `soci-ext-btn soci-ext-btn-${variant}`, text, onclick, ...extra });

  const note = (text, kind = "muted") => h("p", { class: `soci-ext-note soci-ext-note-${kind}`, text });

  /** Bloque con título: agrupa lo que va junto. */
  const section = (title, ...children) =>
    h("section", { class: "soci-ext-section" }, h("h3", { class: "soci-ext-section-title", text: title }), ...children);

  function toggleRow(label, checked, onchange) {
    const input = h("input", { type: "checkbox", class: "soci-ext-switch", checked, onchange });
    input.setAttribute("role", "switch");
    return { row: h("label", { class: "soci-ext-row" }, h("span", { text: label }), input), input };
  }

  /** `kind`: "header" | "rail" | "float". */
  function createButton(kind) {
    const el = h(
      "button",
      {
        type: "button",
        class: `soci-ext-launch soci-ext-launch-${kind}`,
        title: "Soci",
        "aria-label": "Soci",
        "data-soci-ext": "1",
        "data-soci-kind": kind,
        onclick: (event) => {
          event.stopPropagation();
          toggle();
        },
      },
      mark(),
      kind === "header" ? h("span", { text: "Soci" }) : null
    );
    return el;
  }

  function buildSettings() {
    const server = h(
      "select",
      { class: "soci-ext-input", name: "server" },
      ...SERVERS.map(([label, url]) => h("option", { value: url, text: label }))
    );
    const token = h("input", {
      type: "password",
      class: "soci-ext-input",
      name: "token",
      autocomplete: "off",
      spellcheck: false,
    });
    const show = button("Mostrar", () => {
      const hidden = token.type === "password";
      token.type = hidden ? "text" : "password";
      show.textContent = hidden ? "Ocultar" : "Mostrar";
    }, "ghost");
    const status = h("p", { class: "soci-ext-note", role: "status" });
    const autoDefault = toggleRow("Automático encendido por defecto en chats nuevos", false, async (e) => {
      const input = e.target;
      if (input.checked && !(await handlers.onAcceptRisk())) input.checked = false;
    });
    const number = (name) =>
      h("input", { type: "number", class: "soci-ext-input", name, min: "3", step: "1" });
    const delayMin = number("delayMin");
    const delayMax = number("delayMax");
    const values = () => ({
      server: server.value,
      token: token.value.trim(),
      autoDefault: autoDefault.input.checked,
      delayMin: Number(delayMin.value),
      delayMax: Number(delayMax.value),
    });

    form = { server, token, autoDefault: autoDefault.input, delayMin, delayMax, status };
    return h(
      "div",
      { class: "soci-ext-view" },
      section("Conexión con Soci",
        note("Crea el token en Soci → Ajustes → WhatsApp Web y pégalo aquí."),
        h("label", { class: "soci-ext-field" }, h("span", { class: "soci-ext-label", text: "Servidor" }), server),
        h("label", { class: "soci-ext-field" }, h("span", { class: "soci-ext-label", text: "Token" }),
          h("div", { class: "soci-ext-inline" }, token, show)),
        button("Probar conexión", () => handlers.onTest(values()), "secondary"),
        status),
      section("Modo automático",
        autoDefault.row,
        h("div", { class: "soci-ext-field" }, h("span", { class: "soci-ext-label", text: "Espera antes de responder (segundos)" }),
          h("div", { class: "soci-ext-range" },
            h("label", {}, h("span", { text: "Desde" }), delayMin),
            h("label", {}, h("span", { text: "Hasta" }), delayMax)))),
      button("Guardar", () => handlers.onSave(values()), "primary", { class: "soci-ext-btn soci-ext-btn-primary soci-ext-btn-block" })
    );
  }

  function buildCampaigns() {
    const create = button("+ Nueva campaña", () => handlers.onNewCampaign(), "primary", { "data-soci-new-campaign": "1" });
    campaign = {
      status: h("p", { class: "soci-ext-note", "data-soci-campaign-status": "1" }),
      head: h("div", { class: "soci-ext-row" }, h("h2", { class: "soci-ext-chat", text: "Campañas" }), create),
      create,
      form: h("div", { class: "soci-ext-view", "data-soci-campaign-form": "1", hidden: true }),
      list: h("div", { class: "soci-ext-view" }),
    };
    return h("div", { class: "soci-ext-view" }, campaign.status, campaign.head, campaign.form, campaign.list);
  }

  /** El asistente de campaña ocupa el lugar de la lista mientras está abierto. */
  function showCampaignForm(visible) {
    if (!campaign.form) return null;
    campaign.form.hidden = !visible;
    campaign.list.hidden = visible;
    campaign.head.hidden = visible;
    return campaign.form;
  }

  function buildKnowledge() {
    const url = h("input", { type: "url", class: "soci-ext-input", name: "knowledgeUrl", placeholder: "https://tusitio.com" });
    const file = h("input", { type: "file", class: "soci-ext-input", name: "catalogFile",
      accept: "application/pdf,image/jpeg,image/png,image/webp" });
    const add = button("Agregar sitio web", () => handlers.onAddSite(url.value.trim()), "secondary");
    const upload = button("Subir PDF o imagen", () => handlers.onUpload(file.files[0]), "secondary");
    url.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !add.disabled) add.click();
    });
    const link = h("a", { class: "soci-ext-btn soci-ext-btn-link", target: "_blank", text: "Abrir en Soci" });
    link.setAttribute("rel", "noopener noreferrer");
    const message = h("p", { class: "soci-ext-note", "aria-live": "polite", "data-soci-knowledge-status": "1" });
    const forms = h("div", { class: "soci-ext-view" },
      h("label", { class: "soci-ext-field" }, h("span", { text: "Sitio web" }), url), add,
      h("label", { class: "soci-ext-field" }, h("span", { text: "Archivo para el catálogo" }), file), upload);
    const setup = h("div", { class: "soci-ext-view" });
    const list = h("div", { class: "soci-ext-view" });
    knowledge = { url, file, add, upload, link, message, forms, setup, list };
    return h("div", { class: "soci-ext-view" }, setup, forms, message, list, link);
  }

  const SOURCE_STATUS = {
    pending: ["En cola", "muted"],
    indexing: ["Leyendo…", "muted"],
    ready: ["Listo", "ok"],
    error: ["Con error", "error"],
  };

  const knowledgeCard = (title, detail, state, kind, error) =>
    h("div", { class: "soci-ext-card", "data-soci-knowledge": "1" },
      h("div", { class: "soci-ext-row" },
        h("strong", { class: "soci-ext-file-name", text: title }),
        state ? h("span", { class: `soci-ext-note soci-ext-note-${kind}`, text: state }) : null),
      note(detail),
      error ? note(error, "error") : null);

  /** `view`: `{ hasToken, server, loading, busy, loaded, error, message, sources, items }`. */
  function renderKnowledge(view) {
    if (!knowledge.list) return;
    knowledge.setup.replaceChildren(...(view.hasToken ? [] : [note("Falta conectar la extensión con Soci."),
      button("Ir a Ajustes", () => showTab("settings"), "link")]));
    knowledge.forms.hidden = !view.hasToken;
    knowledge.link.hidden = !view.hasToken;
    knowledge.link.href = `${view.server}/agent`;
    knowledge.add.disabled = view.busy;
    knowledge.upload.disabled = view.busy;
    knowledge.message.textContent = view.message?.text ?? "";
    knowledge.message.className = `soci-ext-note soci-ext-note-${view.message?.kind ?? "muted"}`;

    const nodes = [];
    if (view.hasToken) {
      if (view.error) nodes.push(note(view.error, "error"));
      else if (!view.loaded) nodes.push(note("Cargando…"));
      else {
        nodes.push(h("h2", { class: "soci-ext-chat", text: "Sitios y textos" }));
        if (view.sources.length === 0) nodes.push(note("Todavía no hay sitios ni textos."));
        nodes.push(...view.sources.map((source) => {
          const [state, kind] = SOURCE_STATUS[source.status] ?? [source.status, "muted"];
          return knowledgeCard(source.title, source.url ?? "Texto", state, kind, source.error);
        }));
        nodes.push(h("h2", { class: "soci-ext-chat", text: "Catálogo" }));
        if (view.items.length === 0) nodes.push(note("Todavía no hay archivos."));
        nodes.push(...view.items.map((item) =>
          knowledgeCard(item.title, `${item.kind === "pdf" ? "PDF" : "Imagen"} · ${sizeOf(item.fileSize)}`)));
      }
    }
    knowledge.list.replaceChildren(...nodes);
  }

  function clearKnowledgeInput(name) {
    if (knowledge[name]) knowledge[name].value = "";
  }

  const isKnowledgeOpen = () => isOpen() && !views.knowledge.hidden;

  function buildBanner() {
    const detail = h("span", { class: "soci-ext-banner-detail" });
    const el = h("div", { class: "soci-ext-banner", "data-soci-ext": "1", hidden: true },
      h("strong", { text: "Campaña en curso: no cierres esta pestaña" }),
      detail,
      h("button", { type: "button", class: "soci-ext-banner-btn", text: "Pausar", onclick: () => handlers.onPauseCampaign() }));
    return { el, detail };
  }

  /** Crea el panel (una sola vez) como hijo de `body`. */
  function mount(nextHandlers) {
    handlers = nextHandlers;
    banner ??= buildBanner();
    if (!banner.el.isConnected) document.body.append(banner.el);
    if (root?.isConnected) return;
    if (root) {
      document.body.append(root);
      return;
    }
    views = { attend: h("div", { class: "soci-ext-view" }), campaigns: buildCampaigns(), knowledge: buildKnowledge(), settings: buildSettings() };
    tabs = {
      attend: h("button", { type: "button", class: "soci-ext-tab", text: "Atender", onclick: () => showTab("attend") }),
      campaigns: h("button", { type: "button", class: "soci-ext-tab", text: "Campañas", onclick: () => {
        showTab("campaigns");
        handlers.onCampaigns();
      } }),
      knowledge: h("button", { type: "button", class: "soci-ext-tab", text: "Conocimiento", onclick: () => {
        showTab("knowledge");
        handlers.onKnowledge();
      } }),
      settings: h("button", { type: "button", class: "soci-ext-tab", text: "Ajustes", onclick: () => showTab("settings") }),
    };
    root = h(
      "aside",
      { class: "soci-ext-panel", "data-soci-ext": "1", "aria-label": "Soci", hidden: true },
      h("header", { class: "soci-ext-head" },
        h("span", { class: "soci-ext-tile" }, mark()),
        h("div", { class: "soci-ext-title-box" },
          h("strong", { class: "soci-ext-title", text: "Soci" }),
          (connection = h("span", { class: "soci-ext-conn soci-ext-conn-off", text: "Sin conectar" }))),
        button("✕", () => close(), "ghost", { "aria-label": "Cerrar" })),
      h("nav", { class: "soci-ext-tabs" }, tabs.attend, tabs.campaigns, tabs.knowledge, tabs.settings),
      h("div", { class: "soci-ext-body" }, views.attend, views.campaigns, views.knowledge, views.settings)
    );
    // WhatsApp escucha el teclado en todo el documento y se llevaría lo que
    // se escribe aquí a su propia caja.
    for (const type of ["keydown", "keyup", "keypress", "paste", "copy", "cut"]) {
      root.addEventListener(type, (event) => event.stopPropagation());
    }
    document.body.append(root);
    showTab("attend");
  }

  function showTab(name) {
    for (const key of Object.keys(views)) {
      views[key].hidden = key !== name;
      tabs[key].classList.toggle("soci-ext-tab-active", key === name);
    }
  }

  const open = () => root && (root.hidden = false);
  const close = () => root && (root.hidden = true);
  const toggle = () => root && (root.hidden = !root.hidden);
  const isOpen = () => Boolean(root && !root.hidden);

  function replyCard(reply, index, busy) {
    // 030 — Lo que ya envió el automático queda a la vista, sin botones para reenviarlo.
    if (reply.sent) {
      return h("div", { class: "soci-ext-card" },
        h("p", { class: "soci-ext-report", text: reply.text }), note("Enviado por el automático", "ok"));
    }
    const area = h("textarea", {
      class: "soci-ext-input soci-ext-reply",
      rows: 4,
      value: reply.text,
      "aria-label": `Respuesta ${index + 1}`,
      oninput: () => (reply.text = area.value),
    });
    return h("div", { class: "soci-ext-card" }, area,
      h("div", { class: "soci-ext-actions" },
        button("Usar", () => handlers.onUse(reply.text, false), "secondary", { disabled: busy }),
        button("Usar y enviar", () => handlers.onUse(reply.text, true), "primary", { disabled: busy })));
  }

  const fileCard = (file, busy) =>
    h("div", { class: "soci-ext-card soci-ext-row" }, h("span", { class: "soci-ext-file-name", text: file.title }),
      file.sent
        ? note("Enviado", "ok")
        : button("Enviar archivo", () => handlers.onSendFile(file), "secondary", { disabled: busy }));

  const fold = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const sizeOf = (bytes) =>
    bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

  /** Lista buscable del catálogo. El filtro no redibuja el panel: se perdería el foco. */
  function catalogPicker(catalog, busy) {
    const nodes = [];
    if (catalog.loading) nodes.push(note("Cargando itinerarios…"));
    else if (catalog.error) nodes.push(note(catalog.error, "error"));
    else if (catalog.items.length === 0) nodes.push(note("Esta marca no tiene archivos activos en su catálogo."));
    else {
      const empty = note("Ningún archivo coincide");
      const rows = catalog.items.map((item) => ({
        haystack: fold(`${item.title} ${item.fileName}`),
        el: h("button", { type: "button", class: "soci-ext-pick", "data-soci-item": item.id, disabled: busy, onclick: () => handlers.onPickItem(item) },
          h("span", { class: "soci-ext-file-name", text: item.title }),
          h("span", { class: "soci-ext-note", text: `${item.kind === "pdf" ? "PDF" : "Imagen"} · ${sizeOf(item.fileSize)}` })),
      }));
      const filter = () => {
        catalog.query = search.value;
        const words = fold(search.value).split(/\s+/).filter(Boolean);
        for (const row of rows) row.el.hidden = !words.every((word) => row.haystack.includes(word));
        empty.hidden = rows.some((row) => !row.el.hidden);
      };
      const search = h("input", { type: "search", class: "soci-ext-input", placeholder: "Buscar itinerario",
        "aria-label": "Buscar itinerario", value: catalog.query, oninput: filter });
      filter();
      nodes.push(search, h("div", { class: "soci-ext-picks" }, ...rows.map((row) => row.el)), empty);
    }
    return h("div", { class: "soci-ext-card soci-ext-view" }, ...nodes);
  }

  const stagedCard = (staged, busy) =>
    h("div", { class: "soci-ext-card", "data-soci-staged": "1" },
      h("strong", { class: "soci-ext-file-name", text: staged.title }),
      note("Revisa la vista previa en WhatsApp antes de enviarlo"),
      h("div", { class: "soci-ext-actions" },
        button("Cancelar", () => handlers.onCancelStaged(), "secondary", { disabled: busy }),
        button("Enviar", () => handlers.onSendStaged(), "primary", { disabled: busy })));

  /** La línea del canal de Soci (028); `null` con el canal apagado. */
  function channelLine(channel) {
    if (!channel?.on) return null;
    const [text, kind] = channel.ready === true
      ? [`Canal de Soci activo · ${channel.sent} enviados`, "ok"]
      : channel.ready === false
        ? ["Modo pantalla: WhatsApp cambió, solo el chat abierto", "warn"]
        : ["Conectando con WhatsApp…", "muted"];
    return h("div", { class: "soci-ext-view", "data-soci-channel": channel.ready === true ? "on" : channel.ready === false ? "screen" : "wait" },
      note(text, kind),
      channel.error ? note(channel.error, "error") : null);
  }

  /**
   * @param view `{ hasToken, chat: {title,isGroup,blocked}|null, auto, channel,
   *   loading, replies, files, handoff, message: {text,kind}|null, sending,
   *   staged: {title}|null, catalog: {open,loading,error,items,query} }`
   */
  function renderAttend(view) {
    if (!views.attend) return;
    const nodes = [];
    const { chat } = view;
    if (!view.hasToken) {
      nodes.push(note("Falta conectar la extensión con Soci."),
        button("Ir a Ajustes", () => showTab("settings"), "link"));
    } else if (!chat) {
      nodes.push(channelLine(view.channel));
      nodes.push(note("Abre un chat para empezar"));
    } else {
      nodes.push(channelLine(view.channel));
      nodes.push(h("h2", { class: "soci-ext-chat", text: chat.title }));
      if (chat.isGroup) {
        nodes.push(note("Soci no atiende grupos"));
      } else {
        // Con el canal activo, el automático lo maneja Soci (fase D lo une al interruptor de Soci web).
        if (view.channel?.active) nodes.push(note("El automático se maneja en Soci"));
        else nodes.push(toggleRow("Automático en este chat", view.auto, (e) => handlers.onAuto(e.target.checked)).row);
        if (view.campaignRunning) nodes.push(note("El automático no contesta mientras corre una campaña", "warn"));
        if (chat.blocked) nodes.push(note("En este chat no se puede escribir.", "warn"));
        nodes.push(button("Sugerir respuesta", () => handlers.onSuggest(), "primary", { disabled: view.loading || view.sending }));
        if (!chat.blocked) {
          nodes.push(button("Itinerarios", () => handlers.onToggleCatalog(), "secondary", { "aria-expanded": String(view.catalog.open) }));
          if (view.staged) nodes.push(stagedCard(view.staged, view.sending));
          else if (view.catalog.open) nodes.push(catalogPicker(view.catalog, view.sending));
        }
        if (view.loading) {
          nodes.push(h("div", { class: "soci-ext-loading", role: "status" },
            h("span", { class: "soci-ext-spinner" }), h("span", { text: "El agente está pensando…" })));
        }
        if (view.sending) nodes.push(note("Trabajando en WhatsApp: no cambies de chat"));
        if (view.message) nodes.push(note(view.message.text, view.message.kind));
        if (view.handoff) nodes.push(handoffCard(view.handoff));
        nodes.push(...view.replies.map((reply, i) => replyCard(reply, i, view.sending)));
        nodes.push(...view.files.map((file) => fileCard(file, view.sending)));
      }
    }
    views.attend.replaceChildren(...nodes.filter(Boolean));
  }

  /**
   * 030 — El chat pasó a una persona: el automático se apaga y queda el reporte
   * de lo conversado (qué quiere el cliente, qué se le dijo, qué falta).
   */
  function handoffCard(handoff) {
    const summary = (handoff.summary ?? "").trim();
    const copy = button("Copiar reporte", async (e) => {
      try {
        await navigator.clipboard.writeText(summary);
        e.currentTarget.textContent = "Copiado";
      } catch {
        e.currentTarget.textContent = "No se pudo copiar";
      }
    }, "link");
    return section("Te toca seguir a ti",
      note("El automático se apagó en este chat.", "warn"),
      summary ? h("p", { class: "soci-ext-report", text: summary }) : note("Sin reporte: revisa la conversación."),
      summary ? copy : null);
  }

  const CAMPAIGN_STATUS = {
    borrador: ["Borrador", "muted"],
    activa: ["Activa", "ok"],
    pausada: ["Pausada", "warn"],
    terminada: ["Terminada", "ok"],
    cancelada: ["Cancelada", "muted"],
  };

  function campaignCard(item, view) {
    const running = view.runningId === item.id;
    const done = item.sent + item.failed + item.skipped;
    const progress = [`${item.sent} de ${item.total} enviados`];
    if (item.failed) progress.push(`${item.failed} fallidos`);
    if (item.skipped) progress.push(`${item.skipped} omitidos`);
    const link = h("a", {
      class: "soci-ext-btn soci-ext-btn-link",
      href: `${view.server}/campaigns/${encodeURIComponent(item.id)}`,
      target: "_blank",
      text: "Ver en Soci",
    });
    link.setAttribute("rel", "noopener noreferrer");
    const busy = Boolean(view.runningId) || view.busy;
    const actions = [];
    if (running) actions.push(button("Pausar", () => handlers.onPauseCampaign(), "secondary", { disabled: view.stopping }));
    else if (item.status === "borrador") {
      actions.push(button("Eliminar", () => handlers.onDeleteCampaign(item.id), "ghost", { disabled: busy }),
        button("Continuar", () => handlers.onEditCampaign(item.id), "primary", { disabled: busy }));
    } else if (item.status === "pausada") {
      actions.push(button("Reanudar", () => handlers.onResumeCampaign(item.id), "primary", { disabled: busy }));
    } else {
      actions.push(button("Ejecutar", () => handlers.onRunCampaign(item.id), "primary", {
        disabled: Boolean(view.runningId) || item.status !== "activa",
      }));
    }
    const [label, kind] = running ? ["En curso", "ok"] : (CAMPAIGN_STATUS[item.status] ?? [item.status, "muted"]);
    const bar = h("div", { class: "soci-ext-bar", role: "progressbar", "aria-label": "Avance",
      "aria-valuemin": "0", "aria-valuemax": String(item.total), "aria-valuenow": String(done) },
      h("span", { style: `width:${item.total ? Math.round((done / item.total) * 100) : 0}%` }));
    return h("div", { class: "soci-ext-card", "data-soci-campaign": item.id },
      h("div", { class: "soci-ext-row" },
        h("strong", { class: "soci-ext-campaign-name", text: item.name }),
        h("span", { class: `soci-ext-chip soci-ext-chip-${kind}`, text: label })),
      item.status === "borrador" ? note("Sin iniciar: termina de prepararla") : bar,
      item.status === "borrador" ? null : note(progress.join(" · ")),
      note(`Hasta ${item.dailyCap} por día · de ${item.windowStartHour}:00 a ${item.windowEndHour}:00 · pausa ${item.delayMinSec}–${item.delayMaxSec} s`),
      item.dailyCap > SAFE_DAILY_CAP ? note(CAP_RISK, "warn") : null,
      h("div", { class: "soci-ext-actions" }, item.status === "borrador" ? null : link, ...actions));
  }

  /**
   * @param view `{ hasToken, server, campaigns, loading, error, log,
   *   runningId, stopping }`
   */
  function renderCampaigns(view) {
    if (!campaign.list) return;
    const nodes = [];
    if (campaign.create) campaign.create.disabled = !view.hasToken || Boolean(view.runningId);
    if (!view.hasToken) {
      nodes.push(note("Falta conectar la extensión con Soci."),
        button("Ir a Ajustes", () => showTab("settings"), "link"));
    } else {
      if (view.error) nodes.push(note(view.error, "error"));
      if (view.campaigns.length > 0) nodes.push(...view.campaigns.map((item) => campaignCard(item, view)));
      else if (view.loading) nodes.push(note("Cargando campañas…"));
      else if (!view.error) {
        nodes.push(h("div", { class: "soci-ext-empty" },
          h("strong", { text: "Aún no hay campañas" }),
          note("Sube tu lista en CSV, escribe los textos con variantes y Soci los envía de a uno con pausas.")));
      }
    }
    if (view.log.length > 0) {
      nodes.push(h("h2", { class: "soci-ext-chat", text: "Registro" }),
        h("ol", { class: "soci-ext-log" }, ...view.log.map((entry) =>
          h("li", { class: `soci-ext-note soci-ext-note-${entry.kind}`,
            text: [entry.time, entry.phone, entry.text].filter(Boolean).join(" · ") }))));
    }
    campaign.list.replaceChildren(...nodes);
  }

  /** `status`: `{ text, kind }` o `null`. El aviso fijo solo sale si corre una campaña. */
  function setCampaignStatus(status, running) {
    if (campaign.status) {
      campaign.status.textContent = status?.text ?? "";
      campaign.status.className = `soci-ext-note soci-ext-note-${status?.kind ?? "muted"}`;
    }
    if (!banner) return;
    banner.el.hidden = !running;
    banner.detail.textContent = status?.text ?? "";
  }

  /** `state`: `{ text, kind: "ok" | "off" | "error" }`. */
  function setConnection(state) {
    if (!connection) return;
    connection.textContent = state.text;
    connection.className = `soci-ext-conn soci-ext-conn-${state.kind}`;
    connection.title = state.text;
  }

  function setSettings(values) {
    if (!views.settings) return;
    form.server.value = values.server;
    form.token.value = "";
    form.token.type = "password";
    form.token.placeholder = values.hasToken ? "Guardado (escribe para cambiarlo)" : "soci_wwt_…";
    form.autoDefault.checked = values.autoDefault;
    form.delayMin.value = values.delayMin;
    form.delayMax.value = values.delayMax;
  }

  function setStatus(text, kind = "muted") {
    if (!form.status) return;
    form.status.textContent = text;
    form.status.className = `soci-ext-note soci-ext-note-${kind}`;
  }

  /** Diálogo propio: un `confirm` nativo congelaría WhatsApp Web. */
  function confirmRisk(forCampaign = false) {
    return new Promise((resolve) => {
      open();
      const done = (accepted) => {
        overlay.remove();
        resolve(accepted);
      };
      const overlay = h("div", { class: "soci-ext-overlay" },
        h("div", { class: "soci-ext-dialog", role: "alertdialog", "aria-label": "Aviso de riesgo" },
          h("p", { text: forCampaign ? CAMPAIGN_RISK : RISK }),
          h("div", { class: "soci-ext-actions" },
            button("Cancelar", () => done(false), "secondary"),
            button("Entiendo, activar", () => done(true)))));
      root.append(overlay);
    });
  }

  globalThis.SociPanel = Object.freeze({
    mount,
    createButton,
    open,
    close,
    toggle,
    isOpen,
    showTab,
    renderAttend,
    renderCampaigns,
    setCampaignStatus,
    showCampaignForm,
    setConnection,
    ui: Object.freeze({ h, button, note, section, toggleRow, sizeOf }),
    renderKnowledge,
    clearKnowledgeInput,
    isKnowledgeOpen,
    setSettings,
    setStatus,
    confirmRisk,
  });
})();
