import type { Metadata } from "next";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { eq } from "drizzle-orm";
import { verifyUnsubscribeToken } from "@/server/email/unsubscribe";
import type { Lang } from "@/lib/languages";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Correo",
  robots: { index: false, follow: false },
};

/**
 * 027 — Página pública de baja de correo (enlace del pie de cada correo).
 * Abrirla no da de baja: hace falta pulsar el botón (los antivirus y las
 * vistas previas abren enlaces solos). El botón envía a
 * `/api/email/unsubscribe`, que vuelve aquí con `?ok=1`.
 */

const TEXT: Record<Lang, { title: string; ask: string; button: string; done: string; doneBody: string; invalid: string }> = {
  es: {
    title: "Darte de baja",
    ask: "¿Quieres dejar de recibir nuestros correos? Podrás seguir escribiéndonos cuando quieras.",
    button: "Sí, darme de baja",
    done: "Listo",
    doneBody: "No te enviaremos más correos.",
    invalid: "Este enlace no es válido.",
  },
  pt: {
    title: "Cancelar inscrição",
    ask: "Quer deixar de receber os nossos e-mails? Você pode continuar falando com a gente quando quiser.",
    button: "Sim, cancelar inscrição",
    done: "Pronto",
    doneBody: "Não vamos te enviar mais e-mails.",
    invalid: "Este link não é válido.",
  },
  en: {
    title: "Unsubscribe",
    ask: "Do you want to stop receiving our emails? You can still write to us anytime.",
    button: "Yes, unsubscribe me",
    done: "Done",
    doneBody: "We won't send you any more emails.",
    invalid: "This link is not valid.",
  },
};

export default async function UnsubscribePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ ok?: string }>;
}) {
  const { token } = await params;
  const { ok } = await searchParams;
  const payload = verifyUnsubscribeToken(token);
  const t = TEXT[payload?.lang ?? "es"];

  let alreadyOut = false;
  if (payload) {
    const [row] = await getDb()
      .select({ at: schema.contact.emailOptedOutAt })
      .from(schema.contact)
      .where(scoped(schema.contact.organizationId, payload.organizationId, eq(schema.contact.id, payload.contactId)))
      .limit(1)
      .catch(() => []);
    alreadyOut = Boolean(row?.at);
  }

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-subtle p-4 text-text">
      <div className="brand-grid absolute inset-0" aria-hidden />
      <div className="brand-glow brand-glow-a" aria-hidden />
      <div className="relative w-full max-w-md rounded-lg border border-border bg-bg p-8 shadow-sm">
        {!payload ? (
          <p className="text-center text-text-2">{t.invalid}</p>
        ) : ok === "1" || alreadyOut ? (
          <>
            <h1 className="mb-2 text-2xl font-bold tracking-[-0.03em]">{t.done}</h1>
            <p className="text-text-2">{t.doneBody}</p>
          </>
        ) : (
          <>
            <h1 className="mb-2 text-2xl font-bold tracking-[-0.03em]">{t.title}</h1>
            <p className="mb-6 text-text-2">{t.ask}</p>
            <form method="post" action={`/api/email/unsubscribe?token=${encodeURIComponent(token)}`}>
              <Button type="submit" size="lg" className="w-full">
                {t.button}
              </Button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
