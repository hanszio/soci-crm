import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { scoped } from "@/lib/db/tenant";
import { getDefaultBrand } from "@/server/brands";

/**
 * 016 — La conexión del negocio con su dataset de Meta.
 *
 * 023: un dataset por MARCA. Sin `brandId`, la marca por defecto de la empresa.
 *
 * El token se cifra con el MISMO mecanismo que el de WhatsApp (`lib/crypto`,
 * AES-256-GCM), no con un segundo: dos formas de guardar un secreto es una de
 * más que auditar.
 */

export type CapiSettings = {
  datasetId: string;
  token: string;
  qualifiedStageId: string | null;
  status: "connected" | "error";
};

/** Lo que puede ver el cliente. El token NUNCA sale: solo sus últimos 4. */
export type CapiSettingsView = {
  datasetId: string;
  status: "connected" | "error";
  tokenLast4: string;
  qualifiedStageId: string | null;
};

async function brandOrDefault(
  organizationId: string,
  brandId: string | undefined
): Promise<string> {
  return brandId ?? (await getDefaultBrand(organizationId)).id;
}

export async function getCapiSettings(
  organizationId: string,
  brandId?: string
): Promise<CapiSettings | null> {
  const brand = await brandOrDefault(organizationId, brandId);
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.capiSettings)
    .where(
      scoped(
        schema.capiSettings.organizationId,
        organizationId,
        eq(schema.capiSettings.brandId, brand)
      )
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    datasetId: row.datasetId,
    token: decryptSecret({
      cipher: row.tokenCipher,
      iv: row.tokenIv,
      tag: row.tokenTag,
    }),
    qualifiedStageId: row.qualifiedStageId,
    status: row.status,
  };
}

export async function getCapiSettingsView(
  organizationId: string,
  brandId?: string
): Promise<CapiSettingsView | null> {
  const settings = await getCapiSettings(organizationId, brandId);
  if (!settings) return null;
  return {
    datasetId: settings.datasetId,
    status: settings.status,
    tokenLast4: settings.token.slice(-4),
    qualifiedStageId: settings.qualifiedStageId,
  };
}

export async function saveCapiSettings(input: {
  organizationId: string;
  brandId?: string;
  datasetId: string;
  token: string;
  qualifiedStageId: string | null;
}): Promise<void> {
  const db = getDb();
  const enc = encryptSecret(input.token);
  const brandId = await brandOrDefault(input.organizationId, input.brandId);
  await db
    .insert(schema.capiSettings)
    .values({
      id: newId("capiSettings"),
      organizationId: input.organizationId,
      brandId,
      datasetId: input.datasetId,
      tokenCipher: enc.cipher,
      tokenIv: enc.iv,
      tokenTag: enc.tag,
      qualifiedStageId: input.qualifiedStageId,
      status: "connected",
    })
    .onConflictDoUpdate({
      target: [schema.capiSettings.brandId],
      set: {
        datasetId: input.datasetId,
        tokenCipher: enc.cipher,
        tokenIv: enc.iv,
        tokenTag: enc.tag,
        qualifiedStageId: input.qualifiedStageId,
        status: "connected",
        updatedAt: new Date(),
      },
    });
}

export async function deleteCapiSettings(
  organizationId: string,
  brandId?: string
): Promise<void> {
  const brand = await brandOrDefault(organizationId, brandId);
  const db = getDb();
  // Los eventos ya registrados NO se borran: son la bitácora de lo que se le
  // dijo a Meta, y eso no deja de ser cierto porque el negocio desconecte.
  await db
    .delete(schema.capiSettings)
    .where(
      scoped(
        schema.capiSettings.organizationId,
        organizationId,
        eq(schema.capiSettings.brandId, brand)
      )
    );
}

/** ¿Esa etapa es de esta organización? (multi-tenancy: III). */
export async function stageBelongsToOrg(
  organizationId: string,
  stageId: string
): Promise<boolean> {
  const db = getDb();
  const rows = await db
    .select({ id: schema.pipelineStage.id })
    .from(schema.pipelineStage)
    .where(
      and(
        eq(schema.pipelineStage.organizationId, organizationId),
        eq(schema.pipelineStage.id, stageId)
      )
    )
    .limit(1);
  return rows.length > 0;
}
