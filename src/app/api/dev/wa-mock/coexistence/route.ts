import { z } from "zod";
import { eq, inArray, and } from "drizzle-orm";
import { mockGuard } from "@/lib/dev-guard";
import { apiError, parseBody } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { getCredentialsByPhoneNumberId } from "@/server/whatsapp/credentials";
import { deliverToWebhook } from "@/server/dev/wa-mock-inbound";
import { resetSmbAppDataCalls, smbAppDataCalls } from "./store";

/**
 * 026 — Coexistencia en el wa-mock (solo dev/test).
 *
 * POST entrega al webhook público un cambio de los campos de coexistencia
 * (`history`, `smb_app_state_sync`, `account_update`) envuelto como Meta
 * (object/entry/changes) y firmado si hay META_APP_SECRET. El `value` lo arma
 * quien llama, con la forma de la referencia de Meta.
 *
 * GET devuelve, para un número, las llamadas a `smb_app_data` que recibió el
 * mock, el estado de su credencial y cuántos turnos del agente hay en cola en
 * sus conversaciones: lo que el self-test necesita para afirmar que el
 * historial no despertó al agente.
 */
export const dynamic = "force-dynamic";

const postSchema = z.object({
  field: z.enum(["history", "smb_app_state_sync", "account_update"]),
  value: z.record(z.unknown()),
  /** entry.id (WABA). Sin él, la WABA de la credencial del número del value. */
  entryId: z.string().optional(),
});

export async function POST(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;
  const body = await parseBody(req, postSchema);
  if (!body.ok) return body.response;

  let entryId = body.data.entryId;
  if (!entryId) {
    const pn = (body.data.value.metadata as { phone_number_id?: string } | undefined)
      ?.phone_number_id;
    entryId = pn ? (await getCredentialsByPhoneNumberId(pn))?.wabaId : undefined;
  }
  const payload = {
    object: "whatsapp_business_account",
    entry: [
      {
        id: entryId ?? "WABA-MOCK",
        time: Math.floor(Date.now() / 1000),
        changes: [{ field: body.data.field, value: body.data.value }],
      },
    ],
  };
  const res = await deliverToWebhook(payload);
  if (!res.ok) {
    return apiError(502, "webhook_error", `El webhook respondió ${res.status}`);
  }
  return Response.json({ delivered: true });
}

export async function GET(req: Request) {
  const guard = mockGuard();
  if (guard) return guard;
  const phoneNumberId = new URL(req.url).searchParams.get("phoneNumberId") ?? "";
  const calls = smbAppDataCalls().filter((c) => c.phoneNumberId === phoneNumberId);
  const creds = phoneNumberId ? await getCredentialsByPhoneNumberId(phoneNumberId) : null;
  if (!creds) return Response.json({ calls, credential: null, queuedAgentJobs: 0 });

  const db = getDb();
  const convs = await db
    .select({ id: schema.conversation.id })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        creds.organizationId,
        eq(schema.conversation.brandId, creds.brandId)
      )
    );
  const ids = convs.map((c) => c.id);
  const jobs = ids.length
    ? await db
        .select({ id: schema.agentJob.id })
        .from(schema.agentJob)
        .where(
          scoped(
            schema.agentJob.organizationId,
            creds.organizationId,
            and(inArray(schema.agentJob.conversationId, ids), eq(schema.agentJob.status, "queued"))
          )
        )
    : [];
  return Response.json({
    calls,
    credential: {
      status: creds.status,
      onboardingMode: creds.onboardingMode,
      syncState: creds.syncState,
      syncedAt: creds.syncedAt?.toISOString() ?? null,
    },
    queuedAgentJobs: jobs.length,
  });
}

export async function DELETE() {
  const guard = mockGuard();
  if (guard) return guard;
  resetSmbAppDataCalls();
  return Response.json({ cleared: true });
}
