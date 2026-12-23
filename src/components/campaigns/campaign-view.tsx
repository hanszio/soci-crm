"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useBrands } from "@/components/brand-picker";
import { CampaignDetail } from "@/components/campaigns/campaign-detail";
import { CampaignEditor } from "@/components/campaigns/campaign-editor";
import {
  API,
  ErrorText,
  errorText,
  jsonInit,
  PageFrame,
  request,
  selectClass,
  type CampaignDetailDto,
  type CampaignDto,
} from "@/components/campaigns/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCachedJson } from "@/lib/client-cache";

export function CampaignView({ id }: { id: string }) {
  return id === "new" ? <NewCampaign /> : <ExistingCampaign id={id} />;
}

/** Los destinatarios y adjuntos necesitan una campaña: primero se crea el borrador. */
function NewCampaign() {
  const router = useRouter();
  const { brands, multi } = useBrands();
  const [name, setName] = useState("");
  const [brandId, setBrandId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const brand = brandId ?? brands?.find((b) => b.isDefault)?.id ?? brands?.[0]?.id;

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { campaign } = await request<{ campaign: CampaignDto }>(
        API,
        jsonInit("POST", { name, ...(multi ? { brandId: brand } : {}) })
      );
      router.replace(`/campaigns/${campaign.id}`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <PageFrame title="Nueva campaña" back>
      <Card>
        <CardHeader>
          <CardTitle>1. Nombre y marca</CardTitle>
          <CardDescription>Se guarda como borrador; no se envía nada hasta que pulses Iniciar.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={create} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="campaign-name">Nombre</Label>
              <Input
                id="campaign-name"
                value={name}
                maxLength={80}
                required
                onChange={(e) => setName(e.target.value)}
                className="max-w-md"
              />
            </div>
            {multi && brands && (
              <div className="space-y-1.5">
                <Label htmlFor="campaign-brand">Marca</Label>
                <select
                  id="campaign-brand"
                  value={brand}
                  onChange={(e) => setBrandId(e.target.value)}
                  className={`${selectClass} block w-full max-w-md`}
                >
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">La marca no se puede cambiar después.</p>
              </div>
            )}
            <ErrorText>{error}</ErrorText>
            <Button type="submit" disabled={busy || !name.trim() || !brands}>
              Continuar
            </Button>
          </form>
        </CardContent>
      </Card>
    </PageFrame>
  );
}

function ExistingCampaign({ id }: { id: string }) {
  const { data, error, refresh } = useCachedJson<{ campaign: CampaignDetailDto }>(`${API}/${id}`);
  const campaign = data?.campaign;
  const active = campaign?.status === "activa";

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(timer);
  }, [active, refresh]);

  if (!campaign) {
    return (
      <PageFrame title="Campaña" back>
        <p className="text-sm text-muted-foreground" role={error ? "alert" : undefined}>
          {error ? "No se pudo cargar la campaña. Puede que ya no exista." : "Cargando…"}
        </p>
      </PageFrame>
    );
  }
  return campaign.status === "borrador" ? (
    <CampaignEditor key={campaign.id} campaign={campaign} />
  ) : (
    <CampaignDetail campaign={campaign} />
  );
}
