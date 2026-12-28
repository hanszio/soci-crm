"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { BrandScope, withBrand } from "@/components/brand-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CatalogSection } from "@/components/agent/catalog-section";
import { GuardSection } from "@/components/agent/guard-section";
import { KnowledgeSection } from "@/components/agent/knowledge-section";
import { RepliesSection } from "@/components/agent/replies-section";
import { LANGUAGES, LANGUAGE_LABEL, type Lang } from "@/lib/languages";

type Profile = {
  enabled: boolean;
  name: string;
  tone: string | null;
  instructions: string | null;
  escalationRules: string | null;
  greeting: string | null;
  escalationMode: "cita" | "humano";
  delayMinSec: number;
  delayMaxSec: number;
  jevMode: "off" | "shadow" | "on";
  formality: "usted" | "tu";
  playbook: "general" | "turismo";
  warmth: "sobria" | "equilibrada" | "calida";
  /** 030: el agente es una persona del equipo y habla en primera persona. */
  humanPersona: boolean;
  guardMode: "off" | "shadow" | "on";
  allowedDomains: string[];
  maxReplyChars: number;
  /** 021: el primero es el idioma principal. */
  languages: Lang[];
};

type KbEntry = {
  id: string;
  /** 023: null = compartida por todas las marcas. */
  brandId: string | null;
  kind: "qa" | "block";
  question: string | null;
  answer: string | null;
  content: string | null;
};

export function AgentClient() {
  return <BrandScope fill>{(brandId) => <AgentScreen brandId={brandId} />}</BrandScope>;
}

function AgentScreen({ brandId }: { brandId: string | null }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [aiConfigured, setAiConfigured] = useState(true);
  const [jevAvailable, setJevAvailable] = useState(false);
  const [entries, setEntries] = useState<KbEntry[]>([]);
  const [kbSize, setKbSize] = useState<{ chars: number; warnAt: number; warning: boolean } | null>(null);
  const [saved, setSaved] = useState(false);

  const refetch = useCallback(async () => {
    const [p, kb, size] = await Promise.all([
      fetch(withBrand("/api/agent/profile", brandId)).then((r) => (r.ok ? r.json() : null)),
      fetch(withBrand("/api/kb", brandId)).then((r) => (r.ok ? r.json() : null)),
      fetch(withBrand("/api/kb/size", brandId)).then((r) => (r.ok ? r.json() : null)),
    ]).catch(() => [null, null, null]);
    if (p) {
      setProfile(p.profile);
      setAiConfigured(p.aiConfigured);
      setJevAvailable(Boolean(p.jevAvailable));
    }
    if (kb) setEntries(kb.entries);
    if (size) setKbSize(size);
  }, [brandId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  if (!profile) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        Cargando…
      </div>
    );
  }

  async function saveProfile(patch: Partial<Profile>) {
    await fetch(withBrand("/api/agent/profile", brandId), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => null);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
    void refetch();
  }

  return (
    <div className="h-full overflow-y-auto">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-6 sm:py-4">
        <h2 className="text-[17px] font-bold tracking-tight">Agente de IA</h2>
        <div className="flex items-center gap-3">
          {saved && <span className="text-xs text-primary">Guardado ✓</span>}
          <span className="text-sm text-muted-foreground">
            {profile.enabled ? "Encendido" : "Apagado"}
          </span>
          <button
            role="switch"
            aria-checked={profile.enabled}
            aria-label="Agente encendido"
            disabled={!aiConfigured}
            onClick={() => void saveProfile({ enabled: !profile.enabled })}
            className={`relative h-6 w-11 rounded-full transition-colors disabled:opacity-40 ${
              profile.enabled ? "bg-primary" : "bg-secondary"
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-knob transition-transform ${
                profile.enabled ? "translate-x-5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>
      </header>

      {!aiConfigured && (
        <div className="mx-4 mt-4 rounded-lg border border-brand-soft bg-brand-tint p-5 text-center sm:mx-6 sm:mt-6 sm:p-6">
          <Sparkles className="mx-auto mb-2 h-8 w-8 text-primary" />
          <p className="font-medium">Configura tu proveedor de IA para activar el agente</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Agrega <code className="rounded bg-secondary px-1">OPENROUTER_API_TOKEN</code> y{" "}
            <code className="rounded bg-secondary px-1">OPENROUTER_MODEL</code> a las variables
            de entorno de la instancia y reiníciala. Mientras tanto puedes dejar listo el
            comportamiento y el conocimiento aquí abajo.
          </p>
        </div>
      )}

      <div className="grid gap-4 p-4 sm:gap-6 sm:p-6 lg:grid-cols-2">
        <ProfileSection profile={profile} jevAvailable={jevAvailable} onSave={saveProfile} />
        <GuardSection
          brandId={brandId}
          settings={{
            guardMode: profile.guardMode,
            allowedDomains: profile.allowedDomains,
            maxReplyChars: profile.maxReplyChars,
          }}
          onSaved={() => void refetch()}
        />
        <KbSection brandId={brandId} entries={entries} kbSize={kbSize} onChanged={() => void refetch()} />
        <KnowledgeSection brandId={brandId} onFaqsImported={refetch} />
        <CatalogSection brandId={brandId} />
        <RepliesSection brandId={brandId} />
      </div>
    </div>
  );
}

function ProfileSection({
  profile,
  jevAvailable,
  onSave,
}: {
  profile: Profile;
  jevAvailable: boolean;
  onSave: (patch: Partial<Profile>) => Promise<void>;
}) {
  const [form, setForm] = useState(profile);
  useEffect(() => setForm(profile), [profile]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Comportamiento</CardTitle>
        <CardDescription>
          Cómo se presenta y actúa el agente al responder a tus clientes.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="agent-name">Nombre del agente</Label>
          <Input
            id="agent-name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={form.humanPersona}
            onChange={(e) => setForm({ ...form, humanPersona: e.target.checked })}
          />
          <span>
            Es una persona del equipo
            <span className="block text-xs text-muted-foreground">
              Habla siempre en primera persona, como {form.name || "esa persona"}, y nunca de «un asesor». Cuando deja algo
              pendiente (cotización, formulario, pago), pasa la conversación con un reporte para que sigas tú.
            </span>
          </span>
        </label>
        <div className="space-y-1.5">
          <Label htmlFor="agent-tone">Tono</Label>
          <Input
            id="agent-tone"
            placeholder="p. ej. cercano y directo, con usted"
            value={form.tone ?? ""}
            onChange={(e) => setForm({ ...form, tone: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-instructions">Instrucciones</Label>
          <Textarea
            id="agent-instructions"
            rows={5}
            placeholder="Qué debe y no debe hacer el agente…"
            value={form.instructions ?? ""}
            onChange={(e) => setForm({ ...form, instructions: e.target.value })}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="agent-delay-min">Tarda en responder (mín. seg)</Label>
            <Input
              id="agent-delay-min"
              type="number"
              min={0}
              max={900}
              value={form.delayMinSec}
              onChange={(e) => setForm({ ...form, delayMinSec: Number(e.target.value) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="agent-delay-max">Tarda en responder (máx. seg)</Label>
            <Input
              id="agent-delay-max"
              type="number"
              min={0}
              max={1800}
              value={form.delayMaxSec}
              onChange={(e) => setForm({ ...form, delayMaxSec: Number(e.target.value) })}
            />
          </div>
          <p className="col-span-2 text-xs text-muted-foreground">
            Un &quot;ok&quot; se contesta rápido; una pregunta de agenda tarda
            más, como una persona mirando el calendario. Antes de responder
            aparece &quot;escribiendo…&quot;.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-formality">Trato al cliente</Label>
          <select
            id="agent-formality"
            className="h-9 w-full rounded-sm border border-border bg-background px-2 text-sm"
            value={form.formality}
            onChange={(e) => setForm({ ...form, formality: e.target.value as Profile["formality"] })}
          >
            <option value="usted">De usted</option>
            <option value="tu">De tú</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-warmth">Calidez</Label>
          <select
            id="agent-warmth"
            className="h-9 w-full rounded-sm border border-border bg-background px-2 text-sm"
            value={form.warmth}
            onChange={(e) => setForm({ ...form, warmth: e.target.value as Profile["warmth"] })}
          >
            <option value="sobria">Sobria: cortés y al grano</option>
            <option value="equilibrada">Equilibrada: cordial sin exagerar</option>
            <option value="calida">Cálida: cercana y entusiasta</option>
          </select>
          <p className="text-xs text-muted-foreground">
            Es la base de esta marca. El agente la sube o la baja un poco según
            cómo escribe el cliente y de dónde es, sin perder la cortesía.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-playbook">Oficio del rubro</Label>
          <select
            id="agent-playbook"
            className="h-9 w-full rounded-sm border border-border bg-background px-2 text-sm"
            value={form.playbook}
            onChange={(e) => setForm({ ...form, playbook: e.target.value as Profile["playbook"] })}
          >
            <option value="turismo">Agencia de turismo</option>
            <option value="general">Ninguno (general)</option>
          </select>
          <p className="text-xs text-muted-foreground">
            Buenas prácticas aprendidas de conversaciones reales de agencias:
            qué preguntar, qué aclarar antes del pago, errores a evitar. No
            cambia el tono ni inventa datos: esos salen de esta pantalla.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-language-primary">Idioma principal</Label>
          <select
            id="agent-language-primary"
            className="h-9 w-full rounded-sm border border-border bg-background px-2 text-sm"
            value={form.languages[0] ?? "es"}
            onChange={(e) => {
              const primary = e.target.value as Lang;
              setForm({ ...form, languages: [primary, ...form.languages.filter((l) => l !== primary)] });
            }}
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_LABEL[l]}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
            {LANGUAGES.filter((l) => l !== (form.languages[0] ?? "es")).map((l) => (
              <label key={l} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  data-testid={`agent-language-${l}`}
                  checked={form.languages.includes(l)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      languages: e.target.checked
                        ? [...form.languages, l]
                        : form.languages.filter((x) => x !== l),
                    })
                  }
                />
                También atiende en {LANGUAGE_LABEL[l].toLowerCase()}
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Escribe las instrucciones, el saludo y el conocimiento en el idioma
            principal. Si el cliente escribe en otro de los marcados, el agente
            le responde en ese idioma.
          </p>
        </div>
        {jevAvailable && (
          <div className="space-y-1.5">
            <Label htmlFor="agent-jev-mode">Respuestas rápidas (Jev)</Label>
            <select
              id="agent-jev-mode"
              className="h-9 w-full rounded-sm border border-border bg-background px-2 text-sm"
              value={form.jevMode}
              onChange={(e) =>
                setForm({ ...form, jevMode: e.target.value as Profile["jevMode"] })
              }
            >
              <option value="off">Apagado: todo lo responde el modelo de IA</option>
              <option value="shadow">Observar: decide y registra, pero no responde</option>
              <option value="on">Encendido: responde directo lo simple, el resto va al modelo</option>
            </select>
            <p className="text-xs text-muted-foreground">
              Saludos, acuses, preguntas frecuentes, horarios y archivos salen
              al instante de tus respuestas con variantes y tus fichas. Lo
              complejo sigue yendo al modelo de IA.
            </p>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="agent-escalation-mode">Cuando piden un humano</Label>
          <select
            id="agent-escalation-mode"
            className="h-9 w-full rounded-sm border border-border bg-background px-2 text-sm"
            value={form.escalationMode}
            onChange={(e) =>
              setForm({
                ...form,
                escalationMode: e.target.value as Profile["escalationMode"],
              })
            }
          >
            <option value="cita">Agendar una llamada con un asesor (el agente sigue hasta cerrar la cita)</option>
            <option value="humano">Pausar la IA de inmediato y avisar en la bandeja</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-escalation">Reglas de escalado</Label>
          <Textarea
            id="agent-escalation"
            rows={3}
            placeholder="Cuándo pasar la conversación a un humano…"
            value={form.escalationRules ?? ""}
            onChange={(e) => setForm({ ...form, escalationRules: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agent-greeting">Saludos iniciales</Label>
          <Textarea
            id="agent-greeting"
            rows={3}
            placeholder={"Uno por línea; en cada conversación nueva se usa uno al azar.\nHola, buen día, le habla David de Spark\nBuenas, habla David de Spark, ¿cómo le va?"}
            value={form.greeting ?? ""}
            onChange={(e) => setForm({ ...form, greeting: e.target.value })}
          />
        </div>
        <Button onClick={() => void onSave(form)}>Guardar comportamiento</Button>
      </CardContent>
    </Card>
  );
}

function KbSection({
  brandId,
  entries,
  kbSize,
  onChanged,
}: {
  brandId: string | null;
  entries: KbEntry[];
  kbSize: { chars: number; warnAt: number; warning: boolean } | null;
  onChanged: () => void;
}) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [block, setBlock] = useState("");
  const [shared, setShared] = useState(false);
  const target = brandId && shared ? "shared" : brandId;

  async function addQa() {
    if (!question.trim() || !answer.trim()) return;
    await fetch(withBrand("/api/kb", target), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "qa", question, answer }),
    }).catch(() => null);
    setQuestion("");
    setAnswer("");
    onChanged();
  }

  async function addBlock() {
    if (!block.trim()) return;
    await fetch(withBrand("/api/kb", target), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "block", content: block }),
    }).catch(() => null);
    setBlock("");
    onChanged();
  }

  async function remove(id: string) {
    await fetch(`/api/kb/${id}`, { method: "DELETE" }).catch(() => null);
    onChanged();
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle>Knowledge base</CardTitle>
            <CardDescription>
              La única fuente de verdad del agente: lo que no está aquí, no lo
              afirma.
            </CardDescription>
          </div>
          {kbSize && (
            <Badge variant={kbSize.warning ? "warning" : "secondary"}>
              {kbSize.chars.toLocaleString("es-MX")} caracteres
            </Badge>
          )}
        </div>
        {kbSize?.warning && (
          <p className="text-xs text-warning-text">
            El conocimiento se acerca al límite del contexto del modelo (v1 lo
            inyecta completo en cada turno). Considera depurar entradas.
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {brandId && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Lo que agregue vale para todas las marcas
          </label>
        )}
        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">Nueva pregunta / respuesta</p>
          <Input
            placeholder="Pregunta (p. ej. ¿Hacen envíos?)"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <Textarea
            placeholder="Respuesta"
            rows={2}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
          />
          <Button
            size="sm"
            onClick={() => void addQa()}
            disabled={!question.trim() || !answer.trim()}
          >
            <Plus className="h-4 w-4" /> Agregar P/R
          </Button>
        </div>

        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">Nuevo bloque de texto libre</p>
          <Textarea
            placeholder="Horarios, direcciones, políticas…"
            rows={3}
            value={block}
            onChange={(e) => setBlock(e.target.value)}
          />
          <Button size="sm" onClick={() => void addBlock()} disabled={!block.trim()}>
            <Plus className="h-4 w-4" /> Agregar bloque
          </Button>
        </div>

        <ul className="space-y-2">
          {entries.map((e) => (
            <li key={e.id} className="flex items-start gap-2 rounded-md border p-3">
              <div className="min-w-0 flex-1 text-sm">
                {brandId && e.brandId === null && (
                  <Badge variant="secondary" className="mb-1">Todas las marcas</Badge>
                )}
                {e.kind === "qa" ? (
                  <>
                    <p className="font-medium">{e.question}</p>
                    <p className="mt-0.5 text-muted-foreground">{e.answer}</p>
                  </>
                ) : (
                  <p className="whitespace-pre-wrap text-muted-foreground">{e.content}</p>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Eliminar entrada"
                onClick={() => void remove(e.id)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
          {entries.length === 0 && (
            <p className="py-2 text-center text-xs text-muted-foreground">
              Sin entradas todavía: agrega lo que el agente debe saber.
            </p>
          )}
        </ul>
      </CardContent>
    </Card>
  );
}
