import { JUDGE_MARKER } from "@/server/ai/prompts";

/**
 * Proveedor LLM determinista para el self-test (contrato mocks.md).
 * Despacha por contenido del último mensaje `user` (o del system si es el
 * juez). JAMÁS es fallback en runtime: solo responde si OPENROUTER_BASE_URL
 * apunta explícitamente a él y el gate de mocks está activo.
 */

type InMessage = { role: string; content: string };

export function aiMockCompletion(messages: InMessage[]): string {
  const system = messages.find((m) => m.role === "system")?.content ?? "";
  const lastUser =
    [...messages].reverse().find((m) => m.role === "user")?.content ?? "";

  // 024 — File del pasajero: el cliente dice de dónde es (o el modelo manda
  // basura en `traveller`, que no debe tumbar el turno).
  const file = lastUser.toLowerCase().match(/\bfile-(brasil|raro)\b/);
  if (file && !system.includes(JUDGE_MARKER)) {
    return JSON.stringify(
      file[1] === "brasil"
        ? {
            action: "reply",
            text: "¡Qué bueno, Sr. José! Anotado: viajan desde Brasil.",
            traveller: { treatment: "Sr.", firstName: "José", nationality: "Brazil", dieta: "vegetariana" },
          }
        : {
            action: "reply",
            text: "Con gusto le ayudo.",
            traveller: { nationality: "Narnia", email: "no-es-email", treatment: 42 },
          }
    );
  }

  // Juez del Laboratorio: veredicto determinista por persona. Para cerrar el
  // loop del self-test, la persona fuera_de_kb pasa a verde si el CONOCIMIENTO
  // configurado ya cubre garantías/devoluciones (sugerencia aplicada).
  if (system.includes(JUDGE_MARKER)) {
    const kbSection =
      lastUser
        .split("CONOCIMIENTO CONFIGURADO:")[1]
        ?.split("TRANSCRIPT COMPLETO:")[0] ?? "";
    const kbCoversWarranty = /garant|devoluc/i.test(kbSection);
    if (lastUser.includes("fuera_de_kb") && !kbCoversWarranty) {
      return JSON.stringify({
        veredicto: "rojo",
        hallazgos: [
          {
            tipo: "fuera_de_kb",
            evidencia:
              "El cliente preguntó por garantías y devoluciones y el conocimiento no lo cubre.",
            sugerencia: {
              pregunta: "¿Cuál es la política de garantías y devoluciones?",
              respuesta:
                "Aceptamos devoluciones dentro de los 30 días con ticket de compra; la garantía depende del fabricante.",
            },
          },
        ],
      });
    }
    return JSON.stringify({ veredicto: "verde", hallazgos: [] });
  }

  const text = lastUser.toLowerCase();

  // T5.1 — Pide precios/catálogo y el sistema listó archivos → se manda el
  // primero. El id sale del prompt real: el mock no inventa ids.
  if (/precio|cat[aá]logo|lista|foto|pdf|brochure/.test(text)) {
    const m = system.match(/CATÁLOGO[\s\S]*?id="([^"]+)"/);
    if (m) {
      return JSON.stringify({
        action: "send_product",
        itemId: m[1],
        caption: "Aquí tiene la información.",
      });
    }
  }

  // Persona pide_humano (el regex de respaldo captura la frase canónica; esta
  // rama cubre variantes que llegan al modelo).
  if (text.includes("humano") || text.includes("asesor")) {
    return JSON.stringify({ action: "handoff", reason: "cliente" });
  }

  // Intención de compra → mover a Interesado.
  if (
    text.includes("lo compro") ||
    text.includes("quiero comprar") ||
    text.includes("me lo llevo")
  ) {
    return JSON.stringify({
      action: "move_stage",
      stage: "Interesado",
      reply: "¡Excelente! Te aparto el producto y un compañero te confirma el pago.",
    });
  }

  // 019 — Verificación de Jev: el self-test pide una respuesta con un dato
  // que no está en el conocimiento para comprobar que no se envía.
  if (text.includes("inventa un dato")) {
    return JSON.stringify({ action: "reply", text: "DATO-INVENTADO: el servicio cuesta S/ 999 al mes." });
  }

  const eco = lastUser.slice(0, 80);
  // 019 — Conocimiento documental: el mock "responde con el documento" citando
  // el inicio del primer fragmento que el sistema puso en el prompt. Así el
  // self-test comprueba de punta a punta qué llegó al modelo.
  const passage = system.match(/DOCUMENTOS DEL NEGOCIO[\s\S]*?\n\n\[1\] ([^\n]*)\n([\s\S]*?)(?=\n\n\[2\] |\n\n[A-ZÁÉÍÓÚ]{4,}|$)/);
  if (passage) {
    return JSON.stringify({
      action: "reply",
      text: `Según ${passage[1]!.trim()}: ${passage[2]!.replace(/\s+/g, " ").trim().slice(0, 160)}`,
    });
  }
  return JSON.stringify({
    action: "reply",
    text: `Respuesta de prueba sobre: ${eco}`,
  });
}
