import { z } from "zod";

/**
 * Validación central del entorno.
 *
 * Lazy + memoizada: se evalúa en el primer uso en runtime, nunca al importar.
 * Durante `next build` no hay secretos (la imagen se construye sin ellos), así
 * que en esa fase se aceptan placeholders — los valores reales llegan al boot.
 */

const envSchema = z.object({
  APP_BASE_URL: z.string().url(),
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(16),
  ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length === 32, {
      message:
        "ENCRYPTION_KEY debe ser 32 bytes en base64 (genera con: openssl rand -base64 32)",
    }),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(8),
  META_APP_SECRET: z.string().optional(),
  /**
   * Secretos de otras apps de Meta cuyos webhooks de WhatsApp también se
   * aceptan, separados por coma. Caso: un negocio con su propia app de Meta
   * (modo directo) apunta su webhook a esta instancia y firma con SU secreto.
   */
  META_EXTRA_APP_SECRETS: z.string().optional(),
  META_GRAPH_API_VERSION: z.string().default("v25.0"),
  META_GRAPH_BASE_URL: z.string().url().default("https://graph.facebook.com"),
  OPENROUTER_API_TOKEN: z.string().optional(),
  OPENROUTER_BASE_URL: z.string().url().default("https://openrouter.ai/api"),
  OPENROUTER_MODEL: z.string().optional(),
  OPENROUTER_JUDGE_MODEL: z.string().optional(),
  // T1.1 — proveedores de IA por Vercel AI SDK. Modelo en formato
  // `proveedor/modelo` (anthropic/claude-sonnet-5-6, openai/gpt-5-mini,
  // google/gemini-2.5-flash, openrouter/anthropic/claude-sonnet-5.6,
  // compat/llama-3.3-70b-versatile). Sin AI_MODEL se deriva de OPENROUTER_*.
  AI_MODEL: z.string().optional(),
  AI_JUDGE_MODEL: z.string().optional(),
  AI_GATE_MODEL: z.string().optional(),
  AI_EMBED_MODEL: z.string().optional(),
  // Candidatos de respaldo, separados por coma, en orden.
  AI_FALLBACK: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  OPENROUTER_API_KEY: z.string().optional(),
  // OpenCode Zen (https://opencode.ai/auth): una clave para modelos de varios labs.
  OPENCODE_API_KEY: z.string().optional(),
  // OpenCode Go (suscripción): endpoint zen/go/v1; si falta, usa OPENCODE_API_KEY.
  OPENCODE_GO_API_KEY: z.string().optional(),
  // API compatible con OpenAI (Groq, DeepSeek, Ollama, OpenCode Zen…):
  // URL base SIN /chat/completions, p. ej. https://api.groq.com/openai/v1
  AI_COMPAT_BASE_URL: z.string().url().optional(),
  AI_COMPAT_API_KEY: z.string().optional(),
  // 014/017: canales encendidos, separados por coma. WhatsApp siempre esta on.
  // Ej.: CHANNELS=whatsapp,instagram,messenger. Sin ella, la instancia es solo
  // WhatsApp y las superficies de los demas canales responden 404.
  CHANNELS: z.string().optional(),
  // 015: motor de agenda. Apagado por defecto — sin el, toda la superficie de
  // agenda responde 404 y la UI no la menciona. Ej.: AGENDA=on
  AGENDA: z.string().optional(),
  // Extension de Chrome para WhatsApp Web. Apagada por defecto: sin ella su
  // superficie responde 404. Ej.: WA_WEB_EXT=on
  WA_WEB_EXT: z.string().optional(),
  // 029 — Asistente personal por MCP (Hermes, Claude…) sobre los chats de
  // WhatsApp Web. Requiere WA_WEB_EXT. Apagado: /api/waweb/asistente da 404.
  ASISTENTE_MCP: z.string().optional(),
  // 016: atribucion de anuncios y reporte a la Conversions API de Meta.
  // Apagada por defecto: sin ella no se captura de que anuncio vino una
  // conversacion, no se le reporta nada a Meta y la superficie da 404.
  // Ej.: ATRIBUCION=on
  ATRIBUCION: z.string().optional(),
  // 027: correo de bienvenida a los leads de formulario (SMTP por marca,
  // credenciales cifradas en Ajustes → Correo). Apagado por defecto: sin el,
  // la importacion de leads solo hace WhatsApp y la superficie da 404.
  // Ej.: EMAIL=on
  EMAIL: z.string().optional(),
  // 027: solo desarrollo, con WA_MOCK_ENABLED=true: los correos van a un
  // outbox en memoria (GET /api/dev/email-mock) en vez de al SMTP.
  EMAIL_MOCK: z.string().optional(),
  // 026: alta con Embedded Signup de un número que ya usa la app WhatsApp
  // Business. Apagada por defecto: sin ella la ruta responde 404 y la pantalla
  // no cambia. Necesita además META_APP_SECRET. Ej.: WA_EMBEDDED_SIGNUP=on
  WA_EMBEDDED_SIGNUP: z.string().optional(),
  META_APP_ID: z.string().optional(),
  META_ES_CONFIG_ID: z.string().optional(),
  // 015: bases de los conectores. Solo se sobreescriben para apuntar a los
  // mocks en el self-test; en producción se usan las reales.
  ZOOM_BASE_URL: z.string().url().default("https://api.zoom.us/v2"),
  ZOOM_OAUTH_BASE_URL: z.string().url().default("https://zoom.us"),
  GOOGLE_CAL_BASE_URL: z
    .string()
    .url()
    .default("https://www.googleapis.com/calendar/v3"),
  GOOGLE_OAUTH_BASE_URL: z.string().url().default("https://oauth2.googleapis.com"),
  ALLOW_SIGNUP: z.string().optional(),
  AGENT_COALESCE_MS: z.coerce.number().int().min(0).default(6000),
  // T1.2: `human` = retraso natural antes de contestar (lo configura cada
  // negocio en Ajustes → Agente); `instant` = sin retraso (tests, mocks).
  AGENT_DELAY_MODE: z.enum(["human", "instant"]).default("human"),
  // 022: una respuesta larga sale en 1 a 3 mensajes con pausa entre ellos.
  // Solo actúa con AGENT_DELAY_MODE=human; `off` la envía siempre entera.
  AGENT_BUBBLES: z.enum(["on", "off"]).default("on"),
  // Aviso «un momento» si la respuesta tarda más que esto desde el mensaje del
  // cliente (ms). 0 = apagado.
  AGENT_HOLD_AFTER_MS: z.coerce.number().int().min(0).default(12000),
  AGENT_JOB_POLL_MS: z.coerce.number().int().min(250).default(2000),
  // 018 — Jev (TypeSafe): decisor rápido del turno. Conector opcional: sin la
  // bandera o sin clave no existe. Cada negocio elige off | shadow | on.
  JEV: z.string().optional(),
  TYPESAFE_API_KEY: z.string().optional(),
  TYPESAFE_BASE_URL: z.string().url().optional(),
  TYPESAFE_MODEL: z.string().optional(),
  // 019 — Conocimiento documental: deja que el CRM lea direcciones de la red
  // interna (un sitio en localhost). Solo para desarrollo: sin ella, la guarda
  // SSRF rechaza todo lo que no sea un sitio público.
  KNOWLEDGE_ALLOW_PRIVATE_URLS: z.string().optional(),
  WA_MOCK_ENABLED: z.string().optional(),
  // API key de un cerebro externo que conduzca la conversación por /api/bot/*.
  // Sin ella, toda esa superficie responde 401.
  BOT_API_KEY: z.string().optional(),
  // 008: volumen local de adjuntos (constitución II: sin S3/R2).
  MEDIA_DIR: z.string().default("./.dev-media"),
  NODE_ENV: z.string().default("development"),
});

export type Env = z.infer<typeof envSchema>;

const BUILD_PLACEHOLDERS: Record<string, string> = {
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgresql://build:build@localhost:5432/build",
  BETTER_AUTH_SECRET: "placeholder-build-secret",
  ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
  META_WEBHOOK_VERIFY_TOKEN: "placeholder-verify-token",
};

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;
  const isBuild = process.env.NEXT_PHASE === "phase-production-build";
  // Los strings vacíos cuentan como ausentes: los compose/paneles suelen
  // inyectar VAR="" para opcionales y eso debe activar los defaults.
  const source = isBuild
    ? { ...BUILD_PLACEHOLDERS, ...stripEmpty(process.env) }
    : stripEmpty(process.env);
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const missing = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("\n  ");
    throw new Error(
      `Variables de entorno inválidas o faltantes:\n  ${missing}\n` +
        "Revisa .env.example para la guía de cada variable."
    );
  }
  cached = parsed.data;
  return cached;
}

function stripEmpty(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

/**
 * 026 — Embedded Signup (coexistencia). null = no existe en esta instancia:
 * bandera apagada o faltan variables (un marcador `REEMPLAZA_` no cuenta).
 * Lee `process.env` directo, como las demás banderas (`agendaEnabled`).
 */
export function embeddedSignupConfig(): {
  appId: string;
  configId: string;
  appSecret: string;
} | null {
  const flag = (process.env.WA_EMBEDDED_SIGNUP ?? "").trim().toLowerCase();
  if (!["on", "1", "true", "si", "sí", "yes"].includes(flag)) return null;
  const value = (k: string) => {
    const v = (process.env[k] ?? "").trim();
    return v.startsWith("REEMPLAZA_") ? "" : v;
  };
  const appId = value("META_APP_ID");
  const configId = value("META_ES_CONFIG_ID");
  const appSecret = value("META_APP_SECRET");
  return appId && configId && appSecret ? { appId, configId, appSecret } : null;
}

/** true si el entorno de pruebas interno (mocks) está habilitado y NO es producción. */
export function isMockEnabled(): boolean {
  return (
    process.env.WA_MOCK_ENABLED === "true" &&
    process.env.NODE_ENV !== "production"
  );
}

/**
 * true si la PLATAFORMA tiene algún proveedor de IA configurado por entorno.
 * Una organización puede tener el suyo propio (Ajustes → IA) aunque esto sea
 * false: para eso está `isAiAvailable(organizationId)` en `lib/ai`.
 */
export function isAiConfigured(): boolean {
  const has = (k: string) => {
    const v = process.env[k];
    return typeof v === "string" && v.trim().length > 0;
  };
  return (
    has("OPENROUTER_API_TOKEN") ||
    has("OPENROUTER_API_KEY") ||
    has("OPENCODE_API_KEY") ||
    has("OPENCODE_GO_API_KEY") ||
    has("ANTHROPIC_API_KEY") ||
    has("OPENAI_API_KEY") ||
    has("GOOGLE_GENERATIVE_AI_API_KEY") ||
    (has("AI_COMPAT_BASE_URL") && has("AI_MODEL"))
  );
}
