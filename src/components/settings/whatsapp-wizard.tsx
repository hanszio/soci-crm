"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Info,
  ShieldCheck,
} from "lucide-react";
import { BrandScope } from "@/components/brand-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Connection = {
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  status: "connected" | "reconnect_required";
  tokenLast4: string;
  /** 026: coexistencia con la app WhatsApp Business. */
  coexistence?: {
    onboardingMode: "manual" | "coexistence" | "embedded";
    disconnection: { event: string; reason: string | null } | null;
  };
};

type WebhookInfo = {
  url: string;
  verifyToken: string;
  isHttps: boolean;
  signatureLayer: boolean;
};

export function WhatsappWizard() {
  return <BrandScope>{(brandId) => <BrandNumber brandId={brandId} />}</BrandScope>;
}

function BrandNumber({ brandId }: { brandId: string | null }) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [webhook, setWebhook] = useState<WebhookInfo | null>(null);
  const [loaded, setLoaded] = useState(false);

  const refetch = useCallback(async () => {
    const [c, w] = await Promise.all([
      fetch("/api/settings/whatsapp").then((r) => (r.ok ? r.json() : null)),
      fetch("/api/settings/webhook").then((r) => (r.ok ? r.json() : null)),
    ]).catch(() => [null, null]);
    if (c) {
      // 023: el número de la marca elegida; sin marca, el de siempre.
      const own = brandId
        ? (c.connections as { brandId: string; connection: Connection | null }[])
            .find((x) => x.brandId === brandId)?.connection ?? null
        : c.connection;
      setConnection(own);
    }
    if (w) setWebhook(w);
    setLoaded(true);
  }, [brandId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  if (!loaded) {
    return <p className="text-sm text-muted-foreground">Cargando…</p>;
  }

  return (
    <div className="max-w-3xl space-y-6">
      {connection?.status === "reconnect_required" && (
        <div className="flex items-start gap-2 rounded-lg border border-danger-soft bg-danger-tint p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          {connection.coexistence?.disconnection ? (
            <div>
              <p className="font-medium text-danger-text">
                El número se desconectó de la app WhatsApp Business.
              </p>
              <p className="text-danger-text opacity-80">
                Meta avisó que la conexión se cortó
                {connection.coexistence.disconnection.reason
                  ? ` (${connection.coexistence.disconnection.reason})`
                  : ""}
                . Los envíos están pausados hasta que el número se vuelva a
                conectar desde la app.
              </p>
            </div>
          ) : (
            <div>
              <p className="font-medium text-danger-text">
                El token de WhatsApp expiró o fue revocado.
              </p>
              <p className="text-danger-text opacity-80">
                Los envíos están pausados. Pega un token nuevo abajo y prueba la
                conexión para reconectar.
              </p>
            </div>
          )}
        </div>
      )}

      {connection && connection.status === "connected" && (
        <div className="flex items-center gap-3 rounded-lg border border-success-soft bg-success-tint p-4">
          <CheckCircle2 className="h-5 w-5 text-success" />
          <div className="flex-1 text-sm">
            <p className="font-medium text-success-text">
              Número conectado: {connection.displayPhoneNumber ?? connection.phoneNumberId}
            </p>
            <p className="text-success-text opacity-80">
              {connection.verifiedName ? `${connection.verifiedName} · ` : ""}
              token …{connection.tokenLast4}
            </p>
          </div>
          <Badge variant="success">Conectado</Badge>
        </div>
      )}

      <EmbeddedSignupCard brandId={brandId} onSaved={() => void refetch()} />

      <ConnectForm brandId={brandId} existing={connection} onSaved={() => void refetch()} />

      {webhook && <WebhookCard webhook={webhook} />}
    </div>
  );
}

type SignupConfig = { appId: string; configId: string; graphVersion: string };

type FacebookSdk = {
  init: (options: Record<string, unknown>) => void;
  login: (
    callback: (response: { authResponse?: { code?: string } | null }) => void,
    options: Record<string, unknown>
  ) => void;
};

declare global {
  interface Window {
    FB?: FacebookSdk;
  }
}

const SDK_URL = "https://connect.facebook.net/en_US/sdk.js";

/**
 * 026 — Alta de un número que ya usa la app WhatsApp Business (Embedded
 * Signup). Con `WA_EMBEDDED_SIGNUP` apagada la ruta da 404 y no se pinta nada.
 * Meta entrega el código (callback de FB.login) y los identificadores (evento
 * `message`) por separado y sin orden fijo: se envía cuando están los dos.
 */
function EmbeddedSignupCard({
  brandId,
  onSaved,
}: {
  brandId: string | null;
  onSaved: () => void;
}) {
  const [config, setConfig] = useState<SignupConfig | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 027: qué alta está en curso (número de la app o número nuevo). */
  const [mode, setMode] = useState<"coexistence" | "new">("coexistence");
  const modeRef = useRef<"coexistence" | "new">("coexistence");
  const pending = useRef<{
    code?: string;
    wabaId?: string;
    phoneNumberId?: string;
  }>({});

  useEffect(() => {
    void fetch("/api/settings/whatsapp/embedded")
      .then((r) => (r.ok ? r.json() : null))
      .then((c: SignupConfig | null) => setConfig(c))
      .catch(() => null);
  }, []);

  const submit = useCallback(async () => {
    const { code, wabaId, phoneNumberId } = pending.current;
    if (!code || !wabaId) return;
    pending.current = {};
    const res = await fetch("/api/settings/whatsapp/embedded", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        code,
        wabaId,
        ...(phoneNumberId ? { phoneNumberId } : {}),
        ...(brandId ? { brandId } : {}),
        mode: modeRef.current,
      }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setError(data?.error?.message ?? "No se pudo conectar el número");
      return;
    }
    onSaved();
  }, [brandId, onSaved]);

  useEffect(() => {
    if (!config) return;
    function onMessage(event: MessageEvent) {
      if (!/^https:\/\/([a-z0-9-]+\.)*facebook\.com$/i.test(event.origin)) return;
      let msg: {
        type?: string;
        event?: string;
        data?: {
          waba_id?: string;
          messaging_account_ids?: string[];
          phone_number_id?: string;
          error_message?: string;
        };
      };
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (msg?.type !== "WA_EMBEDDED_SIGNUP") return;
      if (msg.event === "FINISH_ONLY_WABA") {
        // Creó la cuenta pero no agregó número: no hay qué conectar.
        pending.current = {};
        setBusy(false);
        setError("Meta creó la cuenta de WhatsApp, pero no se agregó ningún número. Vuelve a intentarlo y agrega el número.");
      } else if (
        msg.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" ||
        // 027: alta de un número nuevo.
        msg.event === "FINISH"
      ) {
        // v5 manda `messaging_account_ids`; versiones previas, `waba_id`.
        pending.current.wabaId =
          msg.data?.waba_id ?? msg.data?.messaging_account_ids?.[0];
        pending.current.phoneNumberId = msg.data?.phone_number_id;
        void submit();
      } else if (msg.event === "CANCEL" || msg.event === "ERROR") {
        pending.current = {};
        setBusy(false);
        setError(msg.data?.error_message ?? "El alta se canceló antes de terminar");
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [config, submit]);

  // El SDK se carga antes del clic: cargarlo dentro haría bloquear la ventana.
  useEffect(() => {
    if (!config) return;
    const { appId, graphVersion } = config;
    function init() {
      window.FB?.init({ appId, autoLogAppEvents: true, xfbml: false, version: graphVersion });
      setReady(Boolean(window.FB));
    }
    if (window.FB) {
      init();
      return;
    }
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.onload = init;
    script.onerror = () =>
      setError("No se pudo cargar el inicio de sesión de Meta (¿bloqueador?)");
    document.body.appendChild(script);
  }, [config]);

  if (!config) return null;

  function start(next: "coexistence" | "new") {
    if (!window.FB || !config) return;
    modeRef.current = next;
    setMode(next);
    pending.current = {};
    setError(null);
    setBusy(true);
    window.FB.login(
      (response) => {
        const code = response.authResponse?.code;
        if (!code) {
          setBusy(false);
          return;
        }
        pending.current.code = code;
        void submit();
      },
      {
        config_id: config.configId,
        response_type: "code",
        override_default_response_type: true,
        extras: {
          version: "v5",
          setup: {},
          // Sin featureType Meta abre el alta estándar (número nuevo).
          ...(next === "coexistence" ? { featureType: "whatsapp_business_app_onboarding" } : {}),
        },
      }
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Conectar con Meta</CardTitle>
        <CardDescription>
          Con tu propia cuenta de Meta Business. Si el número ya está en la app
          WhatsApp Business, sigue funcionando en el teléfono y además aquí: ten
          el teléfono a mano para confirmar. Un número nuevo queda solo en Soci
          (no debe estar en ninguna app de WhatsApp) y recibirás un código por SMS
          o llamada para verificarlo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button disabled={!ready || busy} onClick={() => start("coexistence")}>
            {busy && mode === "coexistence" ? "Esperando a Meta…" : "Conectar un número que ya uso en WhatsApp Business"}
          </Button>
          <Button variant="outline" disabled={!ready || busy} onClick={() => start("new")}>
            {busy && mode === "new" ? "Esperando a Meta…" : "Conectar un número nuevo"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function ConnectForm({
  brandId,
  existing,
  onSaved,
}: {
  brandId: string | null;
  existing: Connection | null;
  onSaved: () => void;
}) {
  const [wabaId, setWabaId] = useState(existing?.wabaId ?? "");
  const [phoneNumberId, setPhoneNumberId] = useState(
    existing?.phoneNumberId ?? ""
  );
  const [token, setToken] = useState("");
  const [testResult, setTestResult] = useState<
    | { ok: true; display: string }
    | { ok: false; message: string }
    | null
  >(null);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const canTest = wabaId.trim() && phoneNumberId.trim() && token.trim();

  async function test() {
    setTesting(true);
    setTestResult(null);
    const res = await fetch("/api/settings/whatsapp/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ phoneNumberId, token, ...(brandId ? { brandId } : {}) }),
    }).catch(() => null);
    setTesting(false);
    if (!res) {
      setTestResult({ ok: false, message: "Sin conexión con el servidor" });
      return;
    }
    const data = (await res.json().catch(() => null)) as {
      displayPhoneNumber?: string;
      error?: { message?: string };
    } | null;
    if (res.ok && data?.displayPhoneNumber) {
      setTestResult({ ok: true, display: data.displayPhoneNumber });
    } else {
      setTestResult({
        ok: false,
        message: data?.error?.message ?? "La validación falló",
      });
    }
  }

  async function save() {
    setSaving(true);
    setSaveError(null);
    const res = await fetch("/api/settings/whatsapp", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        wabaId,
        phoneNumberId,
        token,
        ...(brandId ? { brandId } : {}),
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setSaveError(data?.error?.message ?? "No se pudo guardar la conexión");
      return;
    }
    setToken("");
    setTestResult(null);
    onSaved();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {existing ? "Reconectar / actualizar el número" : "Conectar tu número de WhatsApp"}
        </CardTitle>
        <CardDescription>
          Pega las credenciales de WhatsApp Cloud API. El token se valida
          contra Meta ANTES de guardarse y se almacena cifrado.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 rounded-md border bg-background p-4 text-sm">
          <p className="font-medium">¿De dónde sale el token?</p>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-md border p-3">
              <p className="mb-1 font-medium text-primary">Modo directo</p>
              <p className="text-muted-foreground">
                El negocio tiene su propia app en{" "}
                <span className="text-foreground">developers.facebook.com</span>:
                usa un token de <span className="text-foreground">usuario del sistema</span>{" "}
                (no expira) con permisos de WhatsApp. En este modo conviene
                configurar también el App Secret para la firma del webhook.
              </p>
            </div>
            <div className="rounded-md border p-3">
              <p className="mb-1 font-medium text-primary">Modo agencia (Tech Provider)</p>
              <p className="text-muted-foreground">
                Tu agencia hace el Embedded Signup en SU plataforma y su
                backend obtiene el token del cliente; te lo entrega para
                pegarlo aquí. El webhook se conecta con el{" "}
                <span className="text-foreground">override por WABA</span>{" "}
                (checklist de 5 pasos en el README).
              </p>
            </div>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="waba-id">WABA ID</Label>
            <Input
              id="waba-id"
              placeholder="ID de la cuenta de WhatsApp Business"
              value={wabaId}
              onChange={(e) => setWabaId(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="phone-number-id">Phone Number ID</Label>
            <Input
              id="phone-number-id"
              placeholder="ID del número de teléfono"
              value={phoneNumberId}
              onChange={(e) => setPhoneNumberId(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="token">Token de acceso</Label>
          <Input
            id="token"
            type="password"
            placeholder={existing ? `Guardado (…${existing.tokenLast4}) — pega uno nuevo para cambiarlo` : "EAAG…"}
            value={token}
            onChange={(e) => {
              setToken(e.target.value);
              setTestResult(null);
            }}
          />
        </div>

        {testResult && (
          <p
            className={`text-sm ${testResult.ok ? "text-success" : "text-destructive"}`}
          >
            {testResult.ok
              ? `✓ Token válido para ${testResult.display}. Ya puedes guardar.`
              : testResult.message}
          </p>
        )}
        {saveError && <p className="text-sm text-destructive">{saveError}</p>}

        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={!canTest || testing}
            onClick={() => void test()}
          >
            {testing ? "Probando…" : "Probar conexión"}
          </Button>
          <Button
            disabled={!testResult?.ok || saving}
            onClick={() => void save()}
          >
            {saving ? "Guardando…" : "Guardar conexión"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function WebhookCard({ webhook }: { webhook: WebhookInfo }) {
  const [copied, setCopied] = useState<string | null>(null);

  function copy(text: string, which: string) {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(which);
      setTimeout(() => setCopied(null), 1500);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Webhook de WhatsApp</CardTitle>
        <CardDescription>
          Pega estos valores en el panel de Meta (modo directo) o úsalos en el
          override de tu backend de agencia (a nivel WABA).{" "}
          <strong className="text-foreground">
            Guarda la conexión ANTES de configurar el webhook:
          </strong>{" "}
          la verificación (handshake) funciona sin guardar, pero los mensajes
          solo se reciben si la conexión está guardada — se enrutan por tu
          Phone Number ID.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!webhook.isHttps && (
          <p className="flex items-start gap-2 rounded-md border border-warning-soft bg-warning-tint p-3 text-xs text-warning-text">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            La URL configurada no es https: Meta exige https para los webhooks.
            Ajusta APP_BASE_URL con tu dominio público.
          </p>
        )}
        <div className="space-y-1.5">
          <Label>URL del webhook (callback URL)</Label>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border bg-background px-3 py-2 text-xs">
              {webhook.url}
            </code>
            <Button
              variant="outline"
              size="icon"
              aria-label="Copiar URL"
              onClick={() => copy(webhook.url, "url")}
            >
              <Copy className="h-4 w-4" />
            </Button>
            {copied === "url" && (
              <span className="text-xs text-primary">Copiada ✓</span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            La URL contiene el token secreto en la ruta: trátala como una
            contraseña.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label>Verify token</Label>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-md border bg-background px-3 py-2 text-xs">
              {webhook.verifyToken}
            </code>
            <Button
              variant="outline"
              size="icon"
              aria-label="Copiar verify token"
              onClick={() => copy(webhook.verifyToken, "vt")}
            >
              <Copy className="h-4 w-4" />
            </Button>
            {copied === "vt" && (
              <span className="text-xs text-primary">Copiado ✓</span>
            )}
          </div>
        </div>
        {webhook.signatureLayer ? (
          <p className="flex items-center gap-2 text-xs text-success">
            <ShieldCheck className="h-4 w-4" /> Verificación de firma activa
            (META_APP_SECRET configurado): cada evento se valida con
            x-hub-signature-256.
          </p>
        ) : (
          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0" /> Sin App Secret
            configurado: el webhook queda protegido por la URL secreta (normal
            en modo agencia). Para la capa extra de firma, agrega
            META_APP_SECRET a la instancia.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
