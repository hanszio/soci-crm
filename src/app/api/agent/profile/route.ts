import { eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, forbidUnless, parseBody, withAuth } from "@/lib/api";
import { resolveBrandParam } from "@/lib/auth/permissions";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { isAiAvailable } from "@/lib/ai";
import { allowedDomainsSchema } from "@/lib/allowed-domains";
import { jevEnabled } from "@/server/jev/flag";
import { LANGUAGES, normalizeLanguages } from "@/lib/languages";

export const dynamic = "force-dynamic";

/**
 * 023 — Un perfil por marca: `?brandId=`. Al leer, sin marca se toma la por
 * defecto (la usa también el panel del contacto, que no elige marca); al
 * escribir, con varias marcas es obligatoria.
 */
export const GET = withAuth(async (session, req: Request) => {
  const brand = await resolveBrandParam(
    session,
    new URL(req.url).searchParams.get("brandId"),
    { fallback: true }
  );
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.agentProfile)
    .where(
      scoped(
        schema.agentProfile.organizationId,
        session.organizationId,
        eq(schema.agentProfile.brandId, brand.id)
      )
    )
    .limit(1);
  const p = rows[0];
  if (!p) return apiError(404, "not_found", "Perfil del agente no encontrado");
  return Response.json({
    brandId: brand.id,
    profile: {
      enabled: p.enabled,
      name: p.name,
      tone: p.tone,
      instructions: p.instructions,
      escalationRules: p.escalationRules,
      greeting: p.greeting,
      escalationMode: p.escalationMode,
      delayMinSec: p.delayMinSec,
      delayMaxSec: p.delayMaxSec,
      jevMode: p.jevMode,
      formality: p.formality,
      playbook: p.playbook,
      warmth: p.warmth,
      humanPersona: p.humanPersona,
      guardMode: p.guardMode,
      allowedDomains: p.allowedDomains,
      maxReplyChars: p.maxReplyChars,
      languages: normalizeLanguages(p.languages),
    },
    // El panel del contacto lo usa para mostrar «Datos del contacto» solo a owner/admin.
    role: session.role,
    jevAvailable: jevEnabled(),
    aiConfigured: await isAiAvailable(session.organizationId),
  });
});

const putSchema = z.object({
  enabled: z.boolean().optional(),
  name: z.string().trim().min(1).max(60).optional(),
  tone: z.string().max(500).nullable().optional(),
  instructions: z.string().max(8000).nullable().optional(),
  escalationRules: z.string().max(4000).nullable().optional(),
  greeting: z.string().max(1000).nullable().optional(),
  escalationMode: z.enum(["cita", "humano"]).optional(),
  delayMinSec: z.number().int().min(0).max(900).optional(),
  delayMaxSec: z.number().int().min(0).max(1800).optional(),
  jevMode: z.enum(["off", "shadow", "on"]).optional(),
  formality: z.enum(["usted", "tu"]).optional(),
  playbook: z.enum(["general", "turismo"]).optional(),
  warmth: z.enum(["sobria", "equilibrada", "calida"]).optional(),
  humanPersona: z.boolean().optional(),
  guardMode: z.enum(["off", "shadow", "on"]).optional(),
  allowedDomains: allowedDomainsSchema.optional(),
  maxReplyChars: z.number().int().min(200).max(2000).optional(),
  /** 021: el primero es el idioma principal. Sin repetidos. */
  languages: z
    .array(z.enum(LANGUAGES))
    .min(1)
    .max(LANGUAGES.length)
    .refine((l) => new Set(l).size === l.length, "Idiomas repetidos")
    .optional(),
});

export const PUT = withAuth(async (session, req: Request) => {
  const denied = forbidUnless(session, "agent.manage", "Solo el dueño o un admin editan el agente");
  if (denied) return denied;
  const brand = await resolveBrandParam(
    session,
    new URL(req.url).searchParams.get("brandId")
  );
  const body = await parseBody(req, putSchema);
  if (!body.ok) return body.response;

  // Solo el perfil de ESA marca: las demás conservan su agente.
  const db = getDb();
  const updated = await db
    .update(schema.agentProfile)
    .set({ ...body.data, updatedAt: new Date() })
    .where(
      scoped(
        schema.agentProfile.organizationId,
        session.organizationId,
        eq(schema.agentProfile.brandId, brand.id)
      )
    )
    .returning();
  if (!updated[0]) return apiError(404, "not_found", "Perfil no encontrado");
  return Response.json({ ok: true });
});
