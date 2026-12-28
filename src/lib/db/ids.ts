import { customAlphabet } from "nanoid";

const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";
const nano = customAlphabet(alphabet, 20);

const prefixes = {
  organization: "org",
  member: "mem",
  contact: "ct",
  conversation: "cv",
  message: "msg",
  lead: "ld",
  stage: "stg",
  leadStageEvent: "lse",
  credentials: "cred",
  agentProfile: "agp",
  kbEntry: "kb",
  template: "tpl",
  testRun: "run",
  testCase: "case",
  mediaAsset: "ma",
  // 015 — motor de agenda
  calendarSettings: "cal",
  booking: "bk",
  offeredSlot: "ofs",
  zoomCredentials: "zcred",
  googleCredentials: "gcred",
  // 016 — atribución de anuncios
  adAttribution: "att",
  conversionEvent: "cve",
  capiSettings: "capi",
  // T1.1/T1.6 — IA por organización y uso
  aiSettings: "ais",
  usageEvent: "use",
  // T1.2 — cola persistente
  agentJob: "ajb",
  // T5.1 — catálogo del agente
  catalogItem: "cat",
  // 018 — Jev y banco de respuestas
  replyVariant: "rv",
  turnDecision: "td",
  // 019 — conocimiento documental
  knowledgeSource: "ks",
  knowledgeChunk: "kc",
  // 020 — reglas deterministas
  guardEvent: "ge",
  // 023 — marcas
  brand: "br",
  memberBrand: "mb",
  // 024 — File del pasajero
  trip: "tr",
  // 027 — leads de formulario
  leadImport: "li",
  leadImportRow: "lir",
  emailTemplate: "etpl",
  // Extensión de WhatsApp Web
  waWebToken: "wwt",
  // Campañas de WhatsApp Web
  waWebCampaign: "wcp",
  waWebCampaignRecipient: "wcr",
  waWebCampaignAttachment: "wca",
  // 028 — canal WhatsApp Web y file del cliente
  waWebOutbox: "wob",
  clientFile: "cf",
  // 029 — asistente personal (MCP)
  assistantDraft: "adr",
} as const;

export type IdKind = keyof typeof prefixes;

export function newId(kind: IdKind): string {
  return `${prefixes[kind]}_${nano()}`;
}
