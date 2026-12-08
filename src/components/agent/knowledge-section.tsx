"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { withBrand } from "@/components/brand-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * 019 — Documentos y sitio web: el conocimiento largo del negocio. A
 * diferencia de las fichas (que entran enteras al prompt), de aquí el agente
 * busca en cada turno solo los fragmentos que tienen que ver con la pregunta.
 */

type Source = {
  id: string;
  kind: "text" | "url";
  title: string;
  url: string | null;
  siteUrl: string | null;
  status: "pending" | "indexing" | "ready" | "error";
  error: string | null;
  chars: number;
  chunkCount: number;
};

type Stats = { sources: number; chunks: number; chars: number; embedded: number };

type Verdict = "evidencia" | "sin_dato" | "fuera_de_tema" | "ordenes" | "sin_juicio";

type Hit = {
  id: string;
  title: string;
  url: string | null;
  text: string;
  verdict: Verdict;
  used: boolean;
};

const VERDICT_LABEL: Record<Verdict, string> = {
  evidencia: "Responde la pregunta",
  sin_dato: "Del tema, sin el dato",
  fuera_de_tema: "No es del tema",
  ordenes: "Bloqueado: da órdenes",
  sin_juicio: "Parecido por palabras",
};

const STATUS_LABEL: Record<Source["status"], string> = {
  pending: "En cola",
  indexing: "Indexando…",
  ready: "Listo",
  error: "Error",
};

async function errorMessage(res: Response | null, fallback: string): Promise<string> {
  const data = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
  return data?.error?.message ?? fallback;
}

export function KnowledgeSection({
  brandId,
  onFaqsImported,
}: {
  brandId: string | null;
  onFaqsImported?: () => void;
}) {
  const [sources, setSources] = useState<Source[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [mode, setMode] = useState<"url" | "text">("url");
  const [url, setUrl] = useState("");
  const [crawl, setCrawl] = useState(true);
  const [importFaqs, setImportFaqs] = useState(true);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<{ judged: boolean; passages: Hit[] } | null>(null);
  const wasWorking = useRef(false);

  const refresh = useCallback(async () => {
    const res = await fetch(withBrand("/api/knowledge/sources", brandId)).catch(() => null);
    if (!res?.ok) return setSources([]);
    const data = (await res.json()) as { sources: Source[]; stats: Stats };
    setSources(data.sources);
    setStats(data.stats);
  }, [brandId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Mientras haya algo indexándose, se consulta cada 2 s; al terminar se
  // avisa para que las fichas importadas del sitio aparezcan sin recargar.
  const working = sources?.some((s) => s.status === "pending" || s.status === "indexing") ?? false;
  useEffect(() => {
    if (working) {
      wasWorking.current = true;
      const timer = setInterval(() => void refresh(), 2000);
      return () => clearInterval(timer);
    }
    if (wasWorking.current) {
      wasWorking.current = false;
      onFaqsImported?.();
    }
  }, [working, refresh, onFaqsImported]);

  async function add() {
    setBusy(true);
    setError(null);
    const body =
      mode === "url"
        ? { kind: "url", url: url.trim(), crawl, importFaqs }
        : { kind: "text", title: title.trim(), text: text.trim() };
    const res = await fetch("/api/knowledge/sources", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError(await errorMessage(res, "No se pudo agregar"));
      return;
    }
    setUrl("");
    setTitle("");
    setText("");
    void refresh();
  }

  async function reindex(id: string) {
    setError(null);
    const res = await fetch(`/api/knowledge/sources/${id}/reindex`, { method: "POST" }).catch(() => null);
    if (!res?.ok) setError(await errorMessage(res, "No se pudo volver a leer"));
    void refresh();
  }

  async function remove(id: string) {
    await fetch(`/api/knowledge/sources/${id}`, { method: "DELETE" }).catch(() => null);
    setHits(null);
    void refresh();
  }

  async function search() {
    if (!query.trim()) return;
    setSearching(true);
    const res = await fetch("/api/knowledge/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: query.trim() }),
    }).catch(() => null);
    setSearching(false);
    setHits(res?.ok ? ((await res.json()) as { judged: boolean; passages: Hit[] }) : { judged: false, passages: [] });
  }

  const canAdd = mode === "url" ? url.trim().length > 3 : title.trim().length > 0 && text.trim().length > 0;

  return (
    <Card className="lg:col-span-2" data-testid="knowledge-section">
      <CardHeader>
        <CardTitle>Documentos y sitio web</CardTitle>
        <CardDescription>
          El contenido largo del negocio: tu página web, políticas, manuales. El
          agente busca aquí en cada mensaje y usa solo lo que responde la
          pregunta del cliente. Para datos cortos y exactos siguen sirviendo las
          fichas de arriba.
          {brandId && " Los documentos que agregues aquí valen para todas las marcas."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <Button size="sm" variant={mode === "url" ? "default" : "secondary"} onClick={() => setMode("url")}>
            Sitio web
          </Button>
          <Button size="sm" variant={mode === "text" ? "default" : "secondary"} onClick={() => setMode("text")}>
            Pegar texto
          </Button>
        </div>

        {mode === "url" ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="knowledge-url">Dirección</Label>
              <Input
                id="knowledge-url"
                placeholder="https://tunegocio.com"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={crawl} onChange={(e) => setCrawl(e.target.checked)} />
              Leer todo el sitio (hasta 40 páginas), no solo esa página
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={importFaqs} onChange={(e) => setImportFaqs(e.target.checked)} />
              Convertir en fichas las preguntas frecuentes que publique el sitio
            </label>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="knowledge-title">Título</Label>
              <Input
                id="knowledge-title"
                placeholder="Política de devoluciones"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="knowledge-text">Texto</Label>
              <Textarea
                id="knowledge-text"
                rows={6}
                placeholder="Pega aquí el documento completo."
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </div>
          </div>
        )}

        <div className="flex items-center gap-3">
          <Button onClick={add} disabled={busy || !canAdd} data-testid="knowledge-add">
            {busy ? "Agregando…" : mode === "url" ? "Leer sitio" : "Agregar documento"}
          </Button>
          {error && <span className="text-sm text-destructive">{error}</span>}
        </div>

        {sources === null && <p className="text-sm text-muted-foreground">Cargando…</p>}
        {sources?.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Todavía no hay documentos. Agrega la dirección de tu web para empezar.
          </p>
        )}
        {sources && sources.length > 0 && (
          <>
            {stats && (
              <p className="text-xs text-muted-foreground">
                {stats.sources} {stats.sources === 1 ? "documento" : "documentos"} · {stats.chunks} fragmentos ·{" "}
                {Math.round(stats.chars / 1000)} mil caracteres
              </p>
            )}
            <ul className="divide-y rounded-md border" data-testid="knowledge-list">
              {sources.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2 p-3">
                  <Badge variant="secondary">{s.kind === "url" ? "Web" : "Texto"}</Badge>
                  <span className="min-w-0 text-sm font-medium">{s.title}</span>
                  {s.url && (
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="min-w-0 truncate text-xs text-muted-foreground hover:underline"
                    >
                      {s.url.replace(/^https?:\/\//, "")}
                    </a>
                  )}
                  <Badge variant={s.status === "error" ? "destructive" : "secondary"}>{STATUS_LABEL[s.status]}</Badge>
                  {s.status === "ready" && (
                    <span className="text-xs text-muted-foreground">
                      {s.chunkCount} {s.chunkCount === 1 ? "fragmento" : "fragmentos"}
                    </span>
                  )}
                  {s.error && <span className="w-full text-xs text-destructive">{s.error}</span>}
                  <span className="ml-auto flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => reindex(s.id)}>
                      Volver a leer
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => remove(s.id)}>
                      Borrar
                    </Button>
                  </span>
                </li>
              ))}
            </ul>

            <div className="space-y-2 rounded-md border p-3">
              <Label htmlFor="knowledge-query">Probar una pregunta</Label>
              <div className="flex gap-2">
                <Input
                  id="knowledge-query"
                  placeholder="¿Dónde están ubicados?"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void search();
                  }}
                />
                <Button variant="secondary" onClick={search} disabled={searching || !query.trim()}>
                  {searching ? "Buscando…" : "Buscar"}
                </Button>
              </div>
              {hits && hits.passages.length === 0 && (
                <p className="text-sm text-muted-foreground">Nada en los documentos se parece a esa pregunta.</p>
              )}
              {hits && hits.passages.length > 0 && (
                <ul className="space-y-2" data-testid="knowledge-hits">
                  {hits.passages.map((h) => (
                    <li key={h.id} className="rounded-md border p-2 text-sm">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <span className="font-medium">{h.title}</span>
                        <Badge variant={h.verdict === "ordenes" ? "destructive" : "secondary"}>
                          {VERDICT_LABEL[h.verdict]}
                        </Badge>
                        {hits.judged && h.used && <Badge>Llega al agente</Badge>}
                      </div>
                      <p className="line-clamp-3 text-muted-foreground">{h.text}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
