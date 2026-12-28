"use client";

import { useCallback, useEffect, useState } from "react";
import { BrandScope } from "@/components/brand-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * 027 — Ajustes → Correo (conector opcional `EMAIL`): el SMTP de cada marca
 * y los textos del primer correo por idioma. La contraseña guardada nunca
 * vuelve a la pantalla: solo se sabe si hay una.
 */

type EmailView = {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  hasPassword: boolean;
  fromName: string;
  fromEmail: string;
  replyTo: string | null;
  enabled: boolean;
};

type Template = {
  key: "lead_bienvenida";
  language: "es" | "en" | "pt";
  subject: string;
  body: string;
  isDefault: boolean;
};

export function EmailSettingsClient() {
  return (
    <BrandScope>
      {(brandId) => (
        <div className="max-w-3xl space-y-6">
          <SmtpCard brandId={brandId} />
          <TemplatesCard brandId={brandId} />
        </div>
      )}
    </BrandScope>
  );
}

function qs(brandId: string | null): string {
  return brandId ? `?brandId=${encodeURIComponent(brandId)}` : "";
}

async function apiMessage(res: Response | null, fallback: string): Promise<string> {
  if (!res) return "Sin conexión. Inténtalo de nuevo.";
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? fallback;
}

/* ------------------------------ SMTP ------------------------------ */

function SmtpCard({ brandId }: { brandId: string | null }) {
  const [loaded, setLoaded] = useState(false);
  const [hasPassword, setHasPassword] = useState(false);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("587");
  const [secure, setSecure] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fromName, setFromName] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch(`/api/settings/email${qs(brandId)}`).catch(() => null);
      if (res?.ok) {
        const data = (await res.json()) as { email: EmailView | null };
        const e = data.email;
        if (e) {
          setHost(e.host);
          setPort(String(e.port));
          setSecure(e.secure);
          setUsername(e.username);
          setHasPassword(e.hasPassword);
          setFromName(e.fromName);
          setFromEmail(e.fromEmail);
          setReplyTo(e.replyTo ?? "");
          setEnabled(e.enabled);
        }
      }
      setLoaded(true);
    })();
  }, [brandId]);

  const complete =
    host.trim() && Number(port) > 0 && username.trim() && fromName.trim() && fromEmail.trim() && (hasPassword || password);

  async function save() {
    setSaving(true);
    setError(null);
    setSaved(false);
    const res = await fetch(`/api/settings/email${qs(brandId)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        host: host.trim(),
        port: Number(port),
        secure,
        username: username.trim(),
        // Vacío = conservar la guardada: se omite en vez de mandar "".
        ...(password ? { password } : {}),
        fromName: fromName.trim(),
        fromEmail: fromEmail.trim(),
        replyTo: replyTo.trim() || null,
        enabled,
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) return setError(await apiMessage(res, "No se pudo guardar"));
    setPassword("");
    setHasPassword(true);
    setSaved(true);
  }

  async function sendTest() {
    setTesting(true);
    setTestResult(null);
    const res = await fetch("/api/settings/email", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...(brandId ? { brandId } : {}), to: testTo.trim() }),
    }).catch(() => null);
    setTesting(false);
    if (res?.ok) setTestResult({ ok: true, text: `Listo: revisa la bandeja de ${testTo.trim()} (y el spam).` });
    else setTestResult({ ok: false, text: await apiMessage(res, "No se pudo enviar la prueba") });
  }

  if (!loaded) return <p className="text-sm text-muted-foreground">Cargando…</p>;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Correo de la agencia</CardTitle>
        <CardDescription>
          Los correos salen desde el correo corporativo de la agencia (no Gmail personal) por SMTP. Pide estos datos a
          quien administra tu dominio o a tu proveedor de correo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
          <Field id="smtp-host" label="Servidor SMTP">
            <Input id="smtp-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="smtp.tudominio.com" autoComplete="off" />
          </Field>
          <Field id="smtp-port" label="Puerto">
            <Input
              id="smtp-port"
              type="number"
              min={1}
              max={65535}
              value={port}
              onChange={(e) => {
                setPort(e.target.value);
                if (e.target.value === "465") setSecure(true);
                if (e.target.value === "587") setSecure(false);
              }}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={secure} onChange={(e) => setSecure(e.target.checked)} className="accent-primary" />
          Conexión segura desde el inicio (SSL; normalmente puerto 465)
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="smtp-user" label="Usuario">
            <Input id="smtp-user" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ventas@tudominio.com" autoComplete="off" />
          </Field>
          <Field
            id="smtp-pass"
            label="Contraseña"
            hint={hasPassword ? "Ya hay una guardada. Déjalo vacío para conservarla." : "Se guarda cifrada y no se vuelve a mostrar."}
          >
            <Input
              id="smtp-pass"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={hasPassword ? "Dejar vacío para conservar" : ""}
              autoComplete="new-password"
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="smtp-from-name" label="Nombre del remitente" hint="Lo que ve el cliente, ej. «Maria · Explore Peru Treks».">
            <Input id="smtp-from-name" value={fromName} onChange={(e) => setFromName(e.target.value)} />
          </Field>
          <Field id="smtp-from-email" label="Correo del remitente">
            <Input id="smtp-from-email" type="email" value={fromEmail} onChange={(e) => setFromEmail(e.target.value)} placeholder="ventas@tudominio.com" />
          </Field>
        </div>
        <Field id="smtp-reply" label="Responder a (opcional)" hint="Si lo dejas vacío, las respuestas llegan al correo del remitente.">
          <Input id="smtp-reply" type="email" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} className="max-w-sm" />
        </Field>
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-primary" />
          Correo activo para esta marca
        </label>

        <div className="rounded-md border border-warning-soft bg-warning-tint p-3 text-sm text-warning-text">
          <p className="font-semibold">Para que no caigan en spam</p>
          <p className="mt-0.5">
            El dominio del remitente necesita <b>SPF</b>, <b>DKIM</b> y <b>DMARC</b> configurados en su DNS. Sin eso,
            Gmail y Outlook mandan los correos a spam o los rechazan. Se lo configura quien administra el dominio.
          </p>
        </div>

        {error && (
          <p className="text-sm text-danger-text" role="alert">
            {error}
          </p>
        )}
        {saved && <p className="text-sm text-success-text">Guardado.</p>}
        <Button onClick={() => void save()} disabled={saving || !complete}>
          {saving ? "Guardando…" : "Guardar"}
        </Button>

        <div className="space-y-2 border-t pt-4">
          <Label htmlFor="smtp-test">Enviar prueba</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="smtp-test"
              type="email"
              value={testTo}
              onChange={(e) => setTestTo(e.target.value)}
              placeholder="tucorreo@ejemplo.com"
              className="max-w-xs"
            />
            <Button variant="outline" onClick={() => void sendTest()} disabled={testing || !testTo.trim() || !hasPassword}>
              {testing ? "Enviando…" : "Enviar prueba"}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Guarda los datos primero; la prueba usa lo que está guardado.</p>
          {testResult && (
            <p className={testResult.ok ? "text-sm text-success-text" : "text-sm text-danger-text"} role="status">
              {testResult.text}
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/* ---------------------------- Plantillas ---------------------------- */

const LANGS: { id: Template["language"]; label: string }[] = [
  { id: "es", label: "Español" },
  { id: "en", label: "Inglés" },
  { id: "pt", label: "Portugués" },
];

const VARIABLES: Record<Template["language"], string> = {
  es: "{{nombre}}  {{agente}}  {{agencia}}  {{viaje}}  {{empresa}}",
  en: "{{name}}  {{agent}}  {{agency}}  {{trip}}  {{company}}",
  pt: "{{nome}}  {{agente}}  {{agência}}  {{viagem}}  {{empresa}}",
};

function TemplatesCard({ brandId }: { brandId: string | null }) {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [lang, setLang] = useState<Template["language"]>("es");

  const load = useCallback(async () => {
    const res = await fetch(`/api/settings/email/templates${qs(brandId)}`).catch(() => null);
    if (res?.ok) setTemplates(((await res.json()) as { templates: Template[] }).templates);
    else setTemplates([]);
  }, [brandId]);

  useEffect(() => {
    void load();
  }, [load]);

  const current = templates?.find((t) => t.language === lang);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Texto del primer correo</CardTitle>
        <CardDescription>
          Se envía en el idioma de cada persona. Al final, el sistema agrega solo el pie con el enlace para darse de
          baja.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Idioma del correo">
          {LANGS.map((l) => {
            const t = templates?.find((x) => x.language === l.id);
            return (
              <button
                key={l.id}
                type="button"
                role="tab"
                aria-selected={lang === l.id}
                onClick={() => setLang(l.id)}
                className={
                  "flex items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] font-semibold transition-colors " +
                  (lang === l.id
                    ? "border-brand bg-brand-tint text-brand-text"
                    : "border-border-strong bg-background text-text-2 hover:border-text-3")
                }
              >
                {l.label}
                {t && !t.isDefault && <Badge variant="secondary">Propio</Badge>}
              </button>
            );
          })}
        </div>
        {!current ? (
          <p className="text-sm text-muted-foreground">Cargando…</p>
        ) : (
          <TemplateEditor key={`${brandId}-${lang}-${current.isDefault}`} brandId={brandId} template={current} onChanged={load} />
        )}
      </CardContent>
    </Card>
  );
}

function TemplateEditor({
  brandId,
  template,
  onChanged,
}: {
  brandId: string | null;
  template: Template;
  onChanged: () => Promise<void>;
}) {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = subject !== template.subject || body !== template.body;

  async function save() {
    setBusy(true);
    setMessage(null);
    const res = await fetch("/api/settings/email/templates", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...(brandId ? { brandId } : {}),
        key: template.key,
        language: template.language,
        subject,
        body,
      }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setMessage({ ok: false, text: await apiMessage(res, "No se pudo guardar el texto") });
    await onChanged();
  }

  async function restore() {
    setBusy(true);
    setMessage(null);
    const params = new URLSearchParams({ key: template.key, language: template.language });
    if (brandId) params.set("brandId", brandId);
    const res = await fetch(`/api/settings/email/templates?${params}`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return setMessage({ ok: false, text: await apiMessage(res, "No se pudo restaurar") });
    await onChanged();
  }

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="tpl-subject">Asunto</Label>
        <Input id="tpl-subject" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="tpl-body">Mensaje</Label>
        <Textarea id="tpl-body" rows={16} value={body} onChange={(e) => setBody(e.target.value)} className="font-mono text-[13px]" />
        <p className="text-xs text-muted-foreground">
          Variables disponibles: <code>{VARIABLES[template.language]}</code>. Una línea sola entre corchetes, como{" "}
          <code>[ Escríbeme por WhatsApp ]</code>, se convierte en el botón al WhatsApp de la marca.
        </p>
      </div>
      {message && (
        <p className={message.ok ? "text-sm text-success-text" : "text-sm text-danger-text"} role="alert">
          {message.text}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void save()} disabled={busy || !dirty || !subject.trim() || !body.trim()}>
          Guardar texto
        </Button>
        <Button variant="outline" onClick={() => void restore()} disabled={busy || template.isDefault}>
          Restaurar texto por defecto
        </Button>
        <span className="text-xs text-muted-foreground">
          {template.isDefault ? "Estás usando el texto por defecto." : "Esta marca usa un texto propio."}
        </span>
      </div>
    </div>
  );
}
