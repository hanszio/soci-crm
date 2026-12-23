"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandChip } from "@/components/brand-chip";
import { useBrands } from "@/components/brand-picker";
import { API, PageFrame, StatusBadge, type CampaignDto } from "@/components/campaigns/shared";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useCachedJson } from "@/lib/client-cache";

export function CampaignList() {
  const router = useRouter();
  const { brands } = useBrands();
  const { data, error, refresh } = useCachedJson<{ campaigns: CampaignDto[] }>(API);
  const campaigns = data?.campaigns;
  const active = campaigns?.some((c) => c.status === "activa") ?? false;

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(timer);
  }, [active, refresh]);

  return (
    <PageFrame title="Campañas" actions={<Button size="sm" onClick={() => router.push("/campaigns/new")}>Nueva campaña</Button>}>
      {!campaigns ? (
        <p className="text-sm text-muted-foreground" role={error ? "alert" : undefined}>
          {error ? "No se pudieron cargar las campañas." : "Cargando…"}
        </p>
      ) : campaigns.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">
          Todavía no hay campañas. Crea una para enviar mensajes uno por uno desde tu WhatsApp Web con la extensión.
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="kicker text-left">
              <tr>
                {["Nombre", "Marca", "Estado", "Enviados", "Fallidos", "Omitidos"].map((h) => (
                  <th key={h} className="px-4 py-2.5 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => {
                const brand = brands?.find((b) => b.id === c.brandId);
                return (
                  <tr key={c.id} className="border-t hover:bg-accent">
                    <td className="px-4 py-2.5 font-semibold">
                      <Link href={`/campaigns/${c.id}`} className="hover:underline">
                        {c.name}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">{brand && <BrandChip brand={brand} showName />}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">
                      {c.sent} / {c.total}
                      <span className="mt-1 block h-1 w-24 overflow-hidden rounded-full bg-accent">
                        <span
                          className="block h-full bg-brand"
                          style={{ width: `${c.total ? (c.sent / c.total) * 100 : 0}%` }}
                        />
                      </span>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{c.failed}</td>
                    <td className="px-4 py-2.5 tabular-nums">{c.skipped}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </PageFrame>
  );
}
