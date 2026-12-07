import type { BrandRefDto, ContactHouseDto, HouseDto, StageKind } from "@/lib/types";
import { formatMoneyCents } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * 023 — Distintivo de marca: punto de color + logo (o inicial). El color de la
 * marca es el único valor dinámico; el resto usa los tokens, y el borde del
 * punto garantiza que se distinga en tema claro y oscuro.
 */
export function BrandChip({
  brand,
  showName = false,
  className,
}: {
  brand: BrandRefDto;
  showName?: boolean;
  className?: string;
}) {
  return (
    <span
      data-testid="brand-chip"
      data-brand-id={brand.id}
      title={brand.name}
      className={cn("inline-flex min-w-0 items-center gap-1", className)}
    >
      <span
        aria-hidden
        className="h-2.5 w-2.5 shrink-0 rounded-full border border-border-strong"
        style={{ background: brand.color ?? "var(--accent)" }}
      />
      {brand.logo ? (
        // eslint-disable-next-line @next/next/no-img-element -- URL externa que escribe el negocio
        <img src={brand.logo} alt="" className="h-4 w-4 shrink-0 rounded-sm object-contain" />
      ) : (
        <span
          aria-hidden
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-sm bg-secondary text-[10px] font-bold text-text-2"
        >
          {brand.name.trim().charAt(0).toUpperCase()}
        </span>
      )}
      <span className={showName ? "truncate" : "sr-only"}>{brand.name}</span>
    </span>
  );
}

/** 10c — Estado de un trato en palabras, sin depender del nombre de la etapa. */
export const STAGE_KIND_LABEL: Record<StageKind, string> = {
  open: "Cotizando",
  won: "Vendido",
  lost: "Perdido",
  operation: "En servicio",
  closed: "Servicio finalizado",
};

/**
 * 10c — Distintivo «Cliente de la casa»: el contacto tiene trato en otra marca
 * de la empresa. El título nombra esas marcas y su estado (nunca montos).
 */
export function HouseBadge({
  house,
  className,
}: {
  house: HouseDto | null | undefined;
  className?: string;
}) {
  if (!house?.isReturning) return null;
  const detail = house.otherBrands
    .map((b) => `${b.name}: ${STAGE_KIND_LABEL[b.stageKind]}`)
    .join(" · ");
  return (
    <span
      data-testid="house-badge"
      title={`Cliente de la casa — ${detail}`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-semibold",
        house.inService
          ? "border-warning-soft bg-warning-tint text-warning-text"
          : "border-info-soft bg-info-tint text-info-text",
        className
      )}
    >
      {house.inService ? "Cliente de la casa · en servicio" : "Cliente de la casa"}
    </span>
  );
}

/**
 * 10c — Los tratos del contacto en todas las marcas (panel del contacto y
 * cajón del trato). De las marcas que el usuario no ve llegan solo nombre y
 * estado: sin monto ni enlace a la conversación.
 */
export function HouseDeals({
  house,
  currentBrandId,
}: {
  house: ContactHouseDto | null | undefined;
  /** Marca de la conversación o del trato abierto: se marca como «este». */
  currentBrandId?: string;
}) {
  if (!house || house.deals.length < 2) return null;
  return (
    <ul data-testid="house-deals" className="space-y-1.5">
      {house.deals.map((d) => {
        const current = d.brand.id === currentBrandId;
        return (
          <li
            key={d.brand.id}
            className={cn(
              "flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border px-2.5 py-1.5 text-xs",
              current ? "border-brand bg-brand-tint" : "border-border"
            )}
          >
            <BrandChip brand={d.brand} showName className="min-w-0 max-w-[60%] font-medium" />
            <span className="text-text-2">
              {d.stage.name}
              {d.stage.kind !== "open" && d.stage.name !== STAGE_KIND_LABEL[d.stage.kind]
                ? ` · ${STAGE_KIND_LABEL[d.stage.kind]}`
                : ""}
            </span>
            {d.inServiceToday && (
              <span className="text-warning-text">
                En servicio{d.serviceEndDate ? ` hasta el ${d.serviceEndDate}` : ""}
              </span>
            )}
            {typeof d.amountCents === "number" && (
              <span className="ml-auto tabular-nums text-text-2">
                {formatMoneyCents(d.amountCents, d.currency ?? "MXN")}
              </span>
            )}
            {current && <span className="sr-only">(este trato)</span>}
          </li>
        );
      })}
    </ul>
  );
}
