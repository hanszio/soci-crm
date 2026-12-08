import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { BrandError } from "@/server/brands";
import {
  createTemplate,
  resolveTemplateBrand,
  serializeTemplate,
  TemplateError,
  templateErrorStatus,
} from "@/server/whatsapp/templates";

export const dynamic = "force-dynamic";

/** 023: `?brandId=` elige la marca; sin él, la marca por defecto. */
export const GET = withAuth(async (session, req: Request) => {
  let brandId: string;
  try {
    brandId = await resolveTemplateBrand(
      session.organizationId,
      new URL(req.url).searchParams.get("brandId")
    );
  } catch (err) {
    if (err instanceof BrandError) {
      return apiError(404, "brand_not_found", err.message);
    }
    throw err;
  }
  const db = getDb();
  const templates = await db
    .select()
    .from(schema.template)
    .where(
      scoped(
        schema.template.organizationId,
        session.organizationId,
        eq(schema.template.brandId, brandId)
      )
    )
    .orderBy(desc(schema.template.createdAt));
  return Response.json({ templates: templates.map(serializeTemplate) });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
  language: z.string().trim().min(2).max(10),
  category: z.enum(["UTILITY", "MARKETING"]),
  body: z.string().trim().min(1).max(1024),
  /** 023: marca dueña de la plantilla; sin ella, la marca por defecto. */
  brandId: z.string().trim().min(1).optional(),
});

export const POST = withAuth(async (session, req: Request) => {
  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  try {
    const { brandId, ...input } = body.data;
    const template = await createTemplate(
      session.organizationId,
      await resolveTemplateBrand(session.organizationId, brandId),
      input
    );
    return Response.json(
      { template: serializeTemplate(template) },
      { status: 201 }
    );
  } catch (err) {
    if (err instanceof TemplateError) {
      return apiError(templateErrorStatus(err), err.code, err.message);
    }
    if (err instanceof BrandError) {
      return apiError(404, "brand_not_found", err.message);
    }
    throw err;
  }
});
