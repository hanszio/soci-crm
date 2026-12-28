"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import {
  API,
  ErrorText,
  errorText,
  fileClass,
  request,
  type AttachmentDto,
  type CampaignDetailDto,
  type CampaignDto,
} from "@/components/campaigns/shared";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";

const KINDS: Record<AttachmentDto["kind"], string> = {
  pdf: "PDF",
  image: "Imagen",
  video: "Video",
  audio: "Audio",
  document: "Documento",
};

function size(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function AttachmentsSection({
  campaign,
  captionMode,
  onCaptionMode,
}: {
  campaign: CampaignDetailDto;
  captionMode: CampaignDto["captionMode"];
  onCaptionMode: (mode: CampaignDto["captionMode"]) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(files: File[]) {
    setBusy(true);
    setError(null);
    try {
      for (const file of files) {
        const form = new FormData();
        form.set("file", file);
        await request(`${API}/${campaign.id}/attachments`, { method: "POST", body: form });
      }
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  async function remove(id: string) {
    setError(null);
    try {
      await request(`${API}/${campaign.id}/attachments/${id}`, { method: "DELETE" });
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>4. Adjuntos (opcional)</CardTitle>
        <CardDescription>
          PDF hasta 45 MB · imagen JPG, PNG o WebP hasta 5 MB · video MP4 o 3GP hasta 16 MB · audio hasta 16 MB. Hasta
          10 archivos. Nota: el audio se envía como archivo, no como nota de voz.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="campaign-files">Subir archivos</Label>
          <input
            id="campaign-files"
            type="file"
            multiple
            disabled={busy}
            accept="application/pdf,image/jpeg,image/png,image/webp,video/mp4,video/3gpp,audio/*"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              void upload(files);
            }}
            className={fileClass}
          />
          {busy && <p className="text-xs text-muted-foreground">Subiendo…</p>}
        </div>
        <ErrorText>{error}</ErrorText>
        {campaign.attachments.length > 0 && (
          <>
            <ul className="divide-y rounded-md border">
              {campaign.attachments.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="kicker w-20 shrink-0">{KINDS[a.kind]}</span>
                  <span className="min-w-0 flex-1 truncate">{a.fileName}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{size(a.fileSize)}</span>
                  <button
                    type="button"
                    aria-label={`Quitar ${a.fileName}`}
                    onClick={() => remove(a.id)}
                    className="rounded p-1 text-text-3 hover:bg-accent hover:text-foreground"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
            <fieldset className="space-y-1.5 text-sm">
              <legend className="mb-1.5 font-medium">Cómo va el texto</legend>
              {(
                [
                  ["texto_aparte", "Texto aparte"],
                  ["comentario_del_primer_adjunto", "Texto como comentario del primer adjunto"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="caption-mode"
                    checked={captionMode === value}
                    onChange={() => onCaptionMode(value)}
                    className="accent-primary"
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          </>
        )}
      </CardContent>
    </Card>
  );
}
