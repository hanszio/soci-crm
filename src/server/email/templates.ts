import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { LANGUAGES, type Lang } from "@/lib/languages";
import {
  DEFAULT_EMAIL_TEMPLATES,
  EMAIL_TEMPLATE_KEYS,
  FOOTER,
  type EmailTemplateKey,
  type EmailTexts,
} from "@/server/email/defaults";

/**
 * 027 — Textos de correo por marca, clave e idioma (con los de fábrica como
 * respaldo) y su render a texto + HTML.
 */

export type EmailTemplateView = {
  key: EmailTemplateKey;
  language: Lang;
  subject: string;
  body: string;
  /** true = no hay texto propio de la marca: es el de fábrica. */
  isDefault: boolean;
};

export function isEmailTemplateKey(v: unknown): v is EmailTemplateKey {
  return typeof v === "string" && (EMAIL_TEMPLATE_KEYS as readonly string[]).includes(v);
}

/** Todos los textos de la marca (propios o de fábrica) por clave e idioma. */
export async function listEmailTemplates(organizationId: string, brandId: string): Promise<EmailTemplateView[]> {
  const rows = await getDb()
    .select()
    .from(schema.emailTemplate)
    .where(scoped(schema.emailTemplate.organizationId, organizationId, eq(schema.emailTemplate.brandId, brandId)));
  const out: EmailTemplateView[] = [];
  for (const key of EMAIL_TEMPLATE_KEYS) {
    for (const language of LANGUAGES) {
      const own = rows.find((r) => r.key === key && r.language === language);
      const def = DEFAULT_EMAIL_TEMPLATES[key][language];
      out.push(
        own
          ? { key, language, subject: own.subject, body: own.body, isDefault: false }
          : { key, language, subject: def.subject, body: def.body, isDefault: true }
      );
    }
  }
  return out;
}

export async function getEmailTexts(
  organizationId: string,
  brandId: string,
  key: EmailTemplateKey,
  language: Lang
): Promise<EmailTexts> {
  const [own] = await getDb()
    .select({ subject: schema.emailTemplate.subject, body: schema.emailTemplate.body })
    .from(schema.emailTemplate)
    .where(
      scoped(
        schema.emailTemplate.organizationId,
        organizationId,
        and(
          eq(schema.emailTemplate.brandId, brandId),
          eq(schema.emailTemplate.key, key),
          eq(schema.emailTemplate.language, language)
        )
      )
    )
    .limit(1);
  return own ?? DEFAULT_EMAIL_TEMPLATES[key][language];
}

export async function saveEmailTemplate(input: {
  organizationId: string;
  brandId: string;
  key: EmailTemplateKey;
  language: Lang;
  subject: string;
  body: string;
}): Promise<void> {
  await getDb()
    .insert(schema.emailTemplate)
    .values({
      id: newId("emailTemplate"),
      organizationId: input.organizationId,
      brandId: input.brandId,
      key: input.key,
      language: input.language,
      subject: input.subject,
      body: input.body,
    })
    .onConflictDoUpdate({
      target: [schema.emailTemplate.brandId, schema.emailTemplate.key, schema.emailTemplate.language],
      set: { subject: input.subject, body: input.body, updatedAt: new Date() },
    });
}

/** Vuelve al texto de fábrica. */
export async function resetEmailTemplate(input: {
  organizationId: string;
  brandId: string;
  key: EmailTemplateKey;
  language: Lang;
}): Promise<void> {
  await getDb()
    .delete(schema.emailTemplate)
    .where(
      scoped(
        schema.emailTemplate.organizationId,
        input.organizationId,
        and(
          eq(schema.emailTemplate.brandId, input.brandId),
          eq(schema.emailTemplate.key, input.key),
          eq(schema.emailTemplate.language, input.language)
        )
      )
    );
}

/* ---------------- Render ---------------- */

export type EmailVars = {
  /** Primer nombre del lead; vacío ⇒ el saludo queda sin nombre. */
  firstName: string | null;
  agentName: string;
  brandName: string;
  /** Frase de viaje ya en el idioma (`tripPhrase`). */
  trip: string;
  /** Datos de la empresa para la firma (razón social, RUC, licencia); vacío ⇒ la línea no aparece. */
  company: string | null;
  /** `instagram` | `facebook` | otro | null. */
  platform: string | null;
  /** Cuándo llenó el formulario (ISO), para el pie. */
  formDate: string | null;
  timezone: string;
};

/** Nombre de variable (en cualquiera de los tres idiomas) → valor. */
function varValue(rawName: string, vars: EmailVars): string | undefined {
  const name = rawName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
  switch (name) {
    case "nombre":
    case "nome":
    case "name":
      return vars.firstName ?? "";
    case "agente":
    case "agent":
      return vars.agentName;
    case "agencia":
    case "agency":
    case "marca":
      return vars.brandName;
    case "viaje":
    case "viagem":
    case "trip":
      return vars.trip;
    case "empresa":
    case "company":
      return vars.company ?? "";
    default:
      return undefined;
  }
}

const VAR_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Sustituye variables; una desconocida se deja tal cual (se ve y se corrige en Ajustes). */
export function fillVariables(text: string, vars: EmailVars): string {
  // Sin nombre: "Olá, {{nome}}!" → "Olá!" y "{{nome}}, vamos…" → "Vamos…".
  let t = text;
  let leading = false;
  if (!vars.firstName) {
    t = t.replace(/,\s*\{\{\s*(nombre|nome|name)\s*\}\}/gi, "");
    const before = t;
    t = t.replace(/^\s*\{\{\s*(nombre|nome|name)\s*\}\}\s*,?\s*/gim, "");
    leading = t !== before;
  }
  const out = t.replace(VAR_RE, (whole, name: string) => varValue(name, vars) ?? whole);
  return leading ? out.replace(/^(\s*[¿¡]?)(\p{Ll})/u, (_m, p: string, c: string) => p + c.toUpperCase()) : out;
}

const BUTTON_RE = /^\s*\[\s*(.+?)\s*\]\s*$/;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function platformLabel(platform: string | null, lang: Lang): string {
  if (platform === "instagram") return "Instagram";
  if (platform === "facebook") return "Facebook";
  return FOOTER[lang].platformUnknown;
}

function formatDate(iso: string | null, lang: Lang, timezone: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const locale = lang === "pt" ? "pt-BR" : lang === "en" ? "en-US" : "es-PE";
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: timezone }).format(d);
  } catch {
    return new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(d);
  }
}

export type RenderedEmail = { subject: string; text: string; html: string };

/**
 * Asunto + cuerpo → correo listo. Texto plano y HTML simple (todo escapado);
 * la línea `[ … ]` es un botón a `waUrl` (sin número de WhatsApp, queda como
 * texto); el pie con el porqué y la baja va siempre.
 */
export function renderEmail(input: {
  texts: EmailTexts;
  lang: Lang;
  vars: EmailVars;
  waUrl: string | null;
  unsubscribeUrl: string;
}): RenderedEmail {
  const { vars, lang } = input;
  const subject = fillVariables(input.texts.subject, vars).replace(/\s+/g, " ").trim();

  // Líneas: las que eran solo variables y quedaron vacías desaparecen.
  const lines: string[] = [];
  for (const raw of input.texts.body.replace(/\r\n/g, "\n").split("\n")) {
    const onlyVars = raw.trim() !== "" && raw.replace(VAR_RE, "").trim() === "";
    const filled = fillVariables(raw, vars);
    if (onlyVars && filled.trim() === "") continue;
    lines.push(filled);
  }

  const footer = FOOTER[lang];
  const date = formatDate(vars.formDate, lang, vars.timezone);
  const why = (date ? footer.why : footer.whyNoDate)
    .replace("{agency}", vars.brandName)
    .replace("{platform}", platformLabel(vars.platform, lang))
    .replace("{date}", date ?? "");

  // Texto plano
  const textBody = lines
    .map((l) => {
      const b = l.match(BUTTON_RE);
      if (!b) return l;
      return input.waUrl ? `${b[1]}: ${input.waUrl}` : (b[1] ?? "");
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const text = `${textBody}\n\n—\n${why}\n${footer.unsubscribeAsk} ${footer.unsubscribeLink}: ${input.unsubscribeUrl}\n`;

  // HTML: párrafos por línea en blanco; dentro, saltos con <br>.
  const paragraphs: string[][] = [[]];
  for (const l of lines) {
    if (l.trim() === "") {
      if (paragraphs[paragraphs.length - 1]!.length > 0) paragraphs.push([]);
    } else {
      paragraphs[paragraphs.length - 1]!.push(l);
    }
  }
  const blocks = paragraphs
    .filter((p) => p.length > 0)
    .map((p) => {
      const button = p.length === 1 ? p[0]!.match(BUTTON_RE) : null;
      if (button) {
        const label = escapeHtml(button[1] ?? "");
        if (!input.waUrl) return `<p>${label}</p>`;
        return `<p style="margin:24px 0"><a href="${escapeHtml(input.waUrl)}" style="display:inline-block;background:#25d366;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">${label}</a></p>`;
      }
      return `<p style="margin:0 0 16px">${p.map(escapeHtml).join("<br>")}</p>`;
    })
    .join("\n");
  const html = [
    "<!DOCTYPE html>",
    `<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>`,
    '<body style="margin:0;padding:0;background:#f6f6f6">',
    '<div style="max-width:560px;margin:0 auto;padding:24px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1a1a1a">',
    blocks,
    '<hr style="border:none;border-top:1px solid #e5e5e5;margin:24px 0 12px">',
    `<p style="margin:0;font-size:12px;color:#6b6b6b">${escapeHtml(why)}<br>${escapeHtml(footer.unsubscribeAsk)} <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#6b6b6b">${escapeHtml(footer.unsubscribeLink)}</a></p>`,
    "</div></body></html>",
  ].join("\n");

  return { subject, text, html };
}
