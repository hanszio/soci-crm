"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

type Tab = { href: string; label: string };

const TABS: Tab[] = [
  { href: "/settings/whatsapp", label: "WhatsApp" },
  { href: "/settings/branding", label: "Marca" },
  { href: "/settings/templates", label: "Plantillas" },
  { href: "/settings/team", label: "Equipo" },
  { href: "/settings/ai", label: "IA" },
];

/** 015 — "Agenda" solo existe si esta instancia encendió la bandera. */
const AGENDA_TAB: Tab = { href: "/settings/calendar", label: "Agenda" };

/** 016 — Igual con "Anuncios" y la bandera ATRIBUCION. */
const ADS_TAB: Tab = { href: "/settings/ads", label: "Anuncios" };

/** 017 — "Messenger" solo si el canal está encendido con CHANNELS. */
const MESSENGER_TAB: Tab = { href: "/settings/messenger", label: "Messenger" };

/** 027 — "Correo" solo con la bandera EMAIL y para quien administra marcas. */
const EMAIL_TAB: Tab = { href: "/settings/email", label: "Correo" };

/** Extensión de WhatsApp Web: bandera WA_WEB_EXT y quien administra marcas. */
const WAWEB_TAB: Tab = { href: "/settings/waweb", label: "Extensión de WhatsApp Web" };

/** 023 — "Marcas" es de dueño y admin: ahí se crea la segunda. */
const BRANDS_TAB: Tab = { href: "/settings/brands", label: "Marcas" };

export function SettingsNav({
  agenda = false,
  atribucion = false,
  messenger = false,
  email = false,
  waweb = false,
}: {
  agenda?: boolean;
  atribucion?: boolean;
  messenger?: boolean;
  email?: boolean;
  waweb?: boolean;
}) {
  const pathname = usePathname();
  const [managesBrands, setManagesBrands] = useState(false);
  useEffect(() => {
    // El rol propio viaja en el perfil del agente (como en el panel del contacto).
    void fetch("/api/agent/profile")
      .then((r) => (r.ok ? (r.json() as Promise<{ role?: string }>) : null))
      .then((d) => setManagesBrands(d?.role === "owner" || d?.role === "admin"))
      .catch(() => null);
  }, []);
  // Qué pestañas existen lo decide el servidor y baja por prop: este es un
  // componente de cliente y no puede leer variables de entorno.
  // Messenger va junto a WhatsApp: son las dos conexiones de mensajería.
  const tabs = [
    ...TABS.slice(0, 1),
    ...(messenger ? [MESSENGER_TAB] : []),
    ...TABS.slice(1, 2),
    ...(managesBrands ? [BRANDS_TAB] : []),
    ...TABS.slice(2),
    ...(email && managesBrands ? [EMAIL_TAB] : []),
    ...(waweb && managesBrands ? [WAWEB_TAB] : []),
    ...(agenda ? [AGENDA_TAB] : []),
    ...(atribucion ? [ADS_TAB] : []),
  ];
  return (
    <nav className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 sm:w-44 sm:flex-col sm:space-y-1 sm:overflow-visible sm:border-b-0 sm:border-r sm:p-3">
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={cn(
            "block shrink-0 whitespace-nowrap sm:whitespace-normal rounded-sm px-3 py-2 text-[13.5px] font-semibold transition-colors",
            pathname.startsWith(t.href)
              ? "bg-brand-tint text-brand-text"
              : "text-text-2 hover:bg-accent hover:text-foreground"
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
