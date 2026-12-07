"use client";

import { useCallback, useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { useBrands, type BrandDto } from "@/components/brand-picker";
import { BrandChip } from "@/components/brand-chip";
import { ContactAvatar } from "@/components/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Member = {
  id: string;
  role: string;
  name: string;
  email: string;
  /** 023: vacío = todas las marcas. */
  brandIds: string[];
  createdAt: string;
};

const ROLE_LABEL: Record<string, string> = {
  admin: "Administrador",
  member: "Miembro",
  operaciones: "Operaciones",
};

export function TeamClient() {
  const [members, setMembers] = useState<Member[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [tempPassword, setTempPassword] = useState("");
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { brands, multi } = useBrands();
  const [role, setRole] = useState("member");
  const [brandIds, setBrandIds] = useState<string[]>([]);
  const [memberError, setMemberError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    const res = await fetch("/api/settings/team").catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { members: Member[] };
    setMembers(data.members);
  }, []);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  function generatePassword() {
    const alphabet =
      "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = new Uint32Array(14);
    crypto.getRandomValues(bytes);
    setTempPassword(
      Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("")
    );
  }

  async function create() {
    setSaving(true);
    setError(null);
    setCreated(null);
    const res = await fetch("/api/settings/team", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        email,
        password: tempPassword,
        ...(multi ? { role, brandIds: role === "admin" ? [] : brandIds } : {}),
      }),
    }).catch(() => null);
    setSaving(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setError(data?.error?.message ?? "No se pudo crear la cuenta");
      return;
    }
    setCreated({ email, password: tempPassword });
    setName("");
    setEmail("");
    setTempPassword("");
    setRole("member");
    setBrandIds([]);
    void refetch();
  }

  async function update(id: string, patch: { role?: string; brandIds?: string[] }) {
    setMemberError(null);
    const res = await fetch(`/api/settings/team/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => null);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setMemberError(data?.error?.message ?? "No se pudo actualizar");
    }
    void refetch();
  }

  return (
    <div className="max-w-2xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Crear cuenta de equipo</CardTitle>
          <CardDescription>
            Sin correos ni invitaciones: comparte tú mismo la contraseña
            temporal con tu compañero (se muestra UNA sola vez).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="team-name">Nombre</Label>
              <Input
                id="team-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="team-email">Correo</Label>
              <Input
                id="team-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="team-password">Contraseña temporal</Label>
            <div className="flex gap-2">
              <Input
                id="team-password"
                value={tempPassword}
                onChange={(e) => setTempPassword(e.target.value)}
                placeholder="mínimo 8 caracteres"
              />
              <Button variant="outline" onClick={generatePassword}>
                Generar
              </Button>
            </div>
          </div>
          {multi && brands && (
            <Access
              idPrefix="team-new"
              brands={brands}
              role={role}
              brandIds={brandIds}
              onRole={setRole}
              onBrands={setBrandIds}
            />
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {created && (
            <div className="rounded-md border border-success-soft bg-success-tint p-3 text-sm">
              <p className="font-medium text-success-text">Cuenta creada ✓</p>
              <p className="mt-1 text-success-text opacity-90">
                Comparte estos datos ahora (no se volverán a mostrar):
                <br />
                <code>{created.email}</code> · contraseña{" "}
                <code>{created.password}</code>
              </p>
            </div>
          )}
          <Button
            disabled={
              saving || !name.trim() || !email.trim() || tempPassword.length < 8
            }
            onClick={() => void create()}
          >
            <UserPlus className="h-4 w-4" />
            {saving ? "Creando…" : "Crear cuenta"}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Miembros
        </p>
        {memberError && <p className="text-sm text-destructive">{memberError}</p>}
        {members.map((m) => (
          <div
            key={m.id}
            className="flex flex-wrap items-center gap-3 rounded-lg border bg-card px-4 py-3"
          >
            <ContactAvatar name={m.name} seed={m.id} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{m.name}</p>
              <p className="text-xs text-muted-foreground">{m.email}</p>
            </div>
            <Badge variant={m.role === "owner" ? "default" : "secondary"}>
              {m.role === "owner"
                ? "Propietario"
                : multi
                  ? (ROLE_LABEL[m.role] ?? m.role)
                  : "Miembro"}
            </Badge>
            {multi && brands && m.role !== "owner" && (
              <div className="w-full">
                <Access
                  idPrefix={m.id}
                  brands={brands}
                  role={m.role}
                  brandIds={m.brandIds}
                  onRole={(next) => void update(m.id, { role: next })}
                  onBrands={(next) => void update(m.id, { brandIds: next })}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 023 — Rol y marcas de una cuenta. Sin marcas marcadas = atiende todas. */
function Access({
  idPrefix,
  brands,
  role,
  brandIds,
  onRole,
  onBrands,
}: {
  idPrefix: string;
  brands: BrandDto[];
  role: string;
  brandIds: string[];
  onRole: (role: string) => void;
  onBrands: (brandIds: string[]) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <label htmlFor={`${idPrefix}-role`} className="flex items-center gap-2">
        Rol
        <select
          id={`${idPrefix}-role`}
          value={role}
          onChange={(e) => onRole(e.target.value)}
          className="h-9 rounded-sm border border-border bg-background px-2 text-sm"
        >
          {Object.entries(ROLE_LABEL).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {role === "admin" ? (
        <span className="text-xs text-muted-foreground">Ve todas las marcas</span>
      ) : (
        <>
          {brands.map((b) => (
            <label key={b.id} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={brandIds.includes(b.id)}
                onChange={(e) =>
                  onBrands(
                    e.target.checked
                      ? [...brandIds, b.id]
                      : brandIds.filter((id) => id !== b.id)
                  )
                }
              />
              <BrandChip brand={b} showName />
            </label>
          ))}
          {brandIds.length === 0 && (
            <span className="text-xs text-muted-foreground">
              Sin marcar ninguna, atiende todas
            </span>
          )}
        </>
      )}
    </div>
  );
}
