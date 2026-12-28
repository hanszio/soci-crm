import Link from "next/link";
import { formatLegalDate, LEGAL, LEGAL_PAGES } from "@/lib/legal";

/** Marco común de las páginas públicas legales (sin sesión, sin datos de tenant). */
export function LegalShell({
  title,
  intro,
  children,
}: Readonly<{ title: string; intro?: string; children: React.ReactNode }>) {
  return (
    <div className="min-h-screen bg-subtle text-text">
      <header className="border-b border-border bg-bg">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-5 py-4">
          <Link href="/" className="text-lg font-bold tracking-[-0.02em]">
            {LEGAL.brandName}
          </Link>
          <Link href="/" className="text-sm text-text-2 underline-offset-4 hover:underline">
            Volver al inicio
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-10">
        <article className="rounded-lg border border-border bg-bg p-6 sm:p-10">
          <h1 className="text-3xl font-bold leading-tight tracking-[-0.03em]">{title}</h1>
          <p className="mt-2 text-sm text-text-3">
            Última actualización:{" "}
            <time dateTime={LEGAL.lastUpdated}>{formatLegalDate(LEGAL.lastUpdated)}</time>
          </p>
          {intro ? <p className="mt-6 text-text-2">{intro}</p> : null}
          <div className="legal-body mt-8 space-y-4 leading-relaxed text-text-2">{children}</div>
        </article>
      </main>

      <footer className="mx-auto max-w-3xl px-5 pb-10 text-sm text-text-3">
        <nav aria-label="Documentos legales">
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            {LEGAL_PAGES.map((p) => (
              <li key={p.href}>
                <Link href={p.href} className="underline-offset-4 hover:text-text hover:underline">
                  {p.label}
                </Link>
              </li>
            ))}
            <li>
              <Link href="/" className="underline-offset-4 hover:text-text hover:underline">
                Inicio
              </Link>
            </li>
          </ul>
        </nav>
        <p className="mt-3">
          {LEGAL.brandName} es un servicio de {LEGAL.providerName}, {LEGAL.city}.
        </p>
      </footer>
    </div>
  );
}

export function H2({ children }: Readonly<{ children: React.ReactNode }>) {
  return <h2 className="pt-4 text-xl font-semibold tracking-[-0.02em] text-text">{children}</h2>;
}

export function UL({ children }: Readonly<{ children: React.ReactNode }>) {
  return <ul className="list-disc space-y-1.5 pl-6">{children}</ul>;
}

/** Aviso visible: la plantilla legal debe revisarla un profesional. */
export function ReviewNote() {
  return (
    <p className="rounded-md border border-warning-soft bg-warning-tint p-3 text-sm text-warning-text">
      Este documento es una plantilla específica del producto y no constituye asesoría legal.
      Recomendamos su revisión por un profesional calificado antes de su uso comercial.
    </p>
  );
}

export function IdentityBlock() {
  return (
    <UL>
      <li>Razón social: {LEGAL.legalName}</li>
      <li>RUC: {LEGAL.ruc}</li>
      <li>Domicilio: {LEGAL.address}, {LEGAL.city}</li>
      <li>Nombre comercial del servicio: {LEGAL.brandName} (de {LEGAL.providerName})</li>
    </UL>
  );
}

export function ContactEmail() {
  const email = LEGAL.contactEmail;
  return email.includes("@") ? (
    <a className="text-accent-text underline underline-offset-4" href={`mailto:${email}`}>
      {email}
    </a>
  ) : (
    <strong>{email}</strong>
  );
}
