import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * 019 — El CRM baja páginas que le indica un usuario: sin cuidado, eso es una
 * puerta a la red interna del servidor (metadatos de la nube, el Postgres, el
 * panel de Coolify). Solo se aceptan http/https hacia direcciones públicas.
 *
 * `KNOWLEDGE_ALLOW_PRIVATE_URLS=on` lo relaja para desarrollo (indexar un
 * sitio que corre en localhost). Nunca en producción.
 */
const ON_VALUES = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function privateUrlsAllowed(): boolean {
  return ON_VALUES.has((process.env.KNOWLEDGE_ALLOW_PRIVATE_URLS ?? "").trim().toLowerCase());
}

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    out = out * 256 + n;
  }
  return out;
}

const inRange = (ip: number, base: string, bits: number): boolean => {
  const b = ipv4ToInt(base)!;
  const size = 2 ** (32 - bits);
  return ip >= b && ip < b + size;
};

/** ¿La dirección apunta a esta máquina o a una red interna? */
export function isPrivateAddress(address: string): boolean {
  let ip = address.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const zone = ip.indexOf("%");
  if (zone >= 0) ip = ip.slice(0, zone);

  // IPv4 envuelta en IPv6 (::ffff:10.0.0.1 o ::ffff:a00:1).
  const mapped = ip.match(/^::ffff:(.+)$/);
  if (mapped) {
    const tail = mapped[1]!;
    if (tail.includes(".")) return isPrivateAddress(tail);
    const hex = tail.split(":");
    if (hex.length === 2) {
      const hi = parseInt(hex[0]!, 16);
      const lo = parseInt(hex[1]!, 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
      }
    }
    return true;
  }

  const v4 = ipv4ToInt(ip);
  if (v4 !== null) {
    return (
      inRange(v4, "0.0.0.0", 8) ||
      inRange(v4, "10.0.0.0", 8) ||
      inRange(v4, "100.64.0.0", 10) ||
      inRange(v4, "127.0.0.0", 8) ||
      inRange(v4, "169.254.0.0", 16) ||
      inRange(v4, "172.16.0.0", 12) ||
      inRange(v4, "192.0.0.0", 24) ||
      inRange(v4, "192.168.0.0", 16) ||
      inRange(v4, "198.18.0.0", 15) ||
      inRange(v4, "224.0.0.0", 3)
    );
  }
  if (isIP(ip) === 6) {
    if (ip === "::" || ip === "::1") return true;
    const first = parseInt(ip.split(":")[0] || "0", 16);
    // fc00::/7 (locales únicas), fe80::/10 (enlace local), ff00::/8 (multidifusión).
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00;
  }
  // Lo que no es una IP reconocible no se da por pública.
  return true;
}

/**
 * Valida la URL y a dónde resuelve. Lanza `UnsafeUrlError` con un mensaje que
 * se le puede mostrar al dueño. Se llama antes de CADA salto de redirección.
 */
export async function assertSafeUrl(input: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeUrlError("La dirección no es válida. Escríbela completa, con https://");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Solo se aceptan direcciones http:// o https://");
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("La dirección no puede llevar usuario ni contraseña");
  }
  if (privateUrlsAllowed()) return url;

  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new UnsafeUrlError("Esa dirección es de una red interna; solo se pueden cargar sitios públicos");
  }
  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      throw new UnsafeUrlError(`No se encontró el sitio ${host}`);
    }
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new UnsafeUrlError("Esa dirección es de una red interna; solo se pueden cargar sitios públicos");
  }
  return url;
}
