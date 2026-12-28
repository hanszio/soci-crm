import type { NextConfig } from "next";
import { readFileSync } from "node:fs";

// La versión sale de package.json y no de una constante aparte: duplicarla es
// tenerla desactualizada en uno de los dos lados, y justo esta no puede mentir.
const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8")
) as { version: string };

const nextConfig: NextConfig = {
  // standalone es para la imagen Docker (Linux). En Windows el trazado crea
  // symlinks que requieren permisos elevados, así que ahí se omite.
  output: process.platform === "win32" ? undefined : "standalone",
  // El paquete `postgres` usa APIs de Node que no deben empaquetarse en el bundle.
  // pdf-parse (T5.1) trae pdf.js con requires dinámicos: mejor sin empaquetar.
  serverExternalPackages: ["postgres", "pdf-parse"],
  // Volver a una sección ya vista reutiliza su armazón durante 30 s en vez de
  // pedirlo otra vez al servidor. Es seguro: las páginas de (app) solo montan
  // componentes de cliente y los datos llegan por API (con su propia caché en
  // `src/lib/client-cache.ts`). `router.refresh()` al cerrar sesión la vacía.
  experimental: {
    staleTimes: { dynamic: 30 },
  },
  // Se congelan al construir: el binario lleva dentro de qué código salió, así
  // que no puede mentir en tiempo de ejecución. `SOURCE_COMMIT` lo inyecta
  // Coolify solo; con docker compose se pasa por `--build-arg` y si falta, la
  // app enseña solo la versión.
  env: {
    NEXT_PUBLIC_APP_VERSION: version,
    NEXT_PUBLIC_BUILD_COMMIT: process.env.SOURCE_COMMIT ?? "",
  },
};

export default nextConfig;
