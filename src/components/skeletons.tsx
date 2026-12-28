import { cn } from "@/lib/utils";

/**
 * Esqueletos de carga de las secciones de la app. Reproducen el encabezado y
 * la estructura reales de cada pantalla para que el layout no salte cuando
 * llegan los datos. Son Server Components (sin estado) usados por los
 * `loading.tsx` de `src/app/(app)`.
 */

export function SkeletonBlock({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("motion-safe:animate-pulse rounded bg-accent", className)}
    />
  );
}

function Busy({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div aria-busy="true" className={className}>
      <span className="sr-only">Cargando…</span>
      {children}
    </div>
  );
}

function SectionHeader({ title }: { title: string }) {
  return (
    <header className="border-b px-4 py-3 sm:px-6 sm:py-4">
      <h2 className="text-[17px] font-bold tracking-tight">{title}</h2>
    </header>
  );
}

export function InboxSkeleton() {
  return (
    <Busy className="flex h-full">
      <section className="w-full shrink-0 overflow-hidden border-r md:w-[300px] lg:w-[360px]">
        <div className="flex h-full flex-col">
          <header className="border-b px-4 pb-3 pt-4">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="text-[17px] font-bold tracking-tight">Bandeja</h2>
              <SkeletonBlock className="h-3 w-6" />
            </div>
            <SkeletonBlock className="h-9 w-full rounded-md" />
          </header>
          <ul className="flex-1 overflow-hidden">
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i} className="flex items-center gap-3 border-b px-4 py-3">
                <SkeletonBlock className="h-10 w-10 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1 space-y-2">
                  <SkeletonBlock className="h-3.5 w-1/2" />
                  <SkeletonBlock className="h-3 w-4/5" />
                </div>
                <SkeletonBlock className="h-3 w-8" />
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section className="thread-bg flex min-w-0 flex-1 flex-col max-md:hidden">
        <div className="flex items-center gap-3 border-b bg-background px-4 py-3">
          <SkeletonBlock className="h-9 w-9 rounded-full" />
          <SkeletonBlock className="h-4 w-40" />
        </div>
        <div className="flex-1 space-y-3 p-6">
          <SkeletonBlock className="h-10 w-1/2 rounded-2xl" />
          <SkeletonBlock className="ml-auto h-10 w-2/5 rounded-2xl" />
          <SkeletonBlock className="h-10 w-1/3 rounded-2xl" />
        </div>
      </section>
    </Busy>
  );
}

export function PipelineSkeleton() {
  return (
    <Busy className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-6 sm:py-4">
        <h2 className="text-[17px] font-bold tracking-tight">Pipeline</h2>
        <SkeletonBlock className="h-8 w-36 rounded-full" />
      </header>
      <div className="flex flex-wrap items-center gap-1.5 border-b px-4 py-2.5 sm:px-6">
        <SkeletonBlock className="h-7 w-20 rounded-full" />
        <SkeletonBlock className="h-7 w-24 rounded-full" />
        <SkeletonBlock className="h-7 w-16 rounded-full" />
      </div>
      <div className="flex-1 overflow-x-hidden p-3 sm:p-4">
        <div className="flex h-full gap-3">
          {Array.from({ length: 4 }, (_, c) => (
            <div key={c} className="flex w-[272px] shrink-0 flex-col rounded-lg border">
              <div className="flex items-center justify-between px-3 py-2.5">
                <SkeletonBlock className="h-4 w-24" />
                <SkeletonBlock className="h-4 w-8 rounded-full" />
              </div>
              <div className="space-y-2 p-2">
                {Array.from({ length: 3 - (c % 2) }, (_, i) => (
                  <SkeletonBlock key={i} className="h-20 w-full rounded-lg" />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Busy>
  );
}

export function TableSkeleton({ title, rows = 7 }: { title: string; rows?: number }) {
  return (
    <Busy className="flex h-full flex-col">
      <SectionHeader title={title} />
      <div className="flex flex-wrap items-center gap-1.5 border-b px-4 py-2.5 sm:px-6">
        <SkeletonBlock className="h-7 w-20 rounded-full" />
        <SkeletonBlock className="h-7 w-24 rounded-full" />
        <SkeletonBlock className="h-7 w-16 rounded-full" />
      </div>
      <div className="flex-1 overflow-hidden p-4 sm:p-6">
        <ul className="mx-auto w-full max-w-3xl divide-y rounded-lg border">
          {Array.from({ length: rows }, (_, i) => (
            <li key={i} className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1 space-y-2">
                <SkeletonBlock className="h-3.5 w-2/5" />
                <SkeletonBlock className="h-3 w-3/5" />
              </div>
              <SkeletonBlock className="h-8 w-20 rounded-full" />
            </li>
          ))}
        </ul>
      </div>
    </Busy>
  );
}

export function CalendarSkeleton({ title }: { title?: string }) {
  const grid = (
    <div aria-busy="true">
      <span className="sr-only">Cargando…</span>
      <div className="mb-3 flex items-center gap-2">
        <SkeletonBlock className="h-8 w-40 rounded-full" />
        <SkeletonBlock className="h-8 w-24 rounded-full" />
      </div>
      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border">
        {Array.from({ length: 35 }, (_, i) => (
          <div key={i} className="min-h-14 bg-background p-1.5 sm:min-h-24">
            <SkeletonBlock className="h-3 w-4" />
          </div>
        ))}
      </div>
    </div>
  );
  if (!title) return grid;
  return (
    <div className="flex h-full flex-col">
      <SectionHeader title={title} />
      <div className="min-h-0 flex-1 overflow-hidden p-4 sm:p-6">{grid}</div>
    </div>
  );
}

/**
 * Para File, Agente, Laboratorio y Ajustes. Con `title` dibuja encabezado
 * propio; sin él (Ajustes, cuyo layout ya trae el encabezado) solo el cuerpo.
 */
export function PanelSkeleton({ title }: { title?: string }) {
  const body = (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <SkeletonBlock className="h-5 w-48" />
      <SkeletonBlock className="h-24 w-full rounded-lg" />
      <SkeletonBlock className="h-5 w-40" />
      <SkeletonBlock className="h-32 w-full rounded-lg" />
      <SkeletonBlock className="h-10 w-1/2 rounded-md" />
    </div>
  );
  if (!title) {
    return (
      <Busy>
        {body}
      </Busy>
    );
  }
  return (
    <Busy className="flex h-full flex-col">
      <SectionHeader title={title} />
      <div className="min-h-0 flex-1 overflow-hidden p-4 sm:p-6">{body}</div>
    </Busy>
  );
}
