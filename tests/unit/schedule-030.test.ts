import { describe, expect, it } from "vitest";
import { extractTimes, focusFicha, foreignTimes } from "@/server/guard/schedule";
import { headcounts, unbackedAmounts } from "@/server/guard/amounts";
import { checkOutbound } from "@/server/ai/output-guard";

const MORAY = {
  question: "Cuatrimotos a Moray y Salineras de Maras Full Day: precio e itinerario",
  answer:
    "Encuentro en la Plaza de Armas de Cusco entre las 6:40 y 7:00 a.m.; llegada de vuelta a Cusco entre la 1:00 y la 1:30 p.m. Tarifa: USD 59 por pasajero.",
};
const PIURAY = {
  question: "Tour en cuatrimotos a la Laguna Piuray, Laguna Huaypo y Salineras de Maras: precio, horarios e itinerario",
  answer: "Turnos: mañana (encuentro 7:00 a.m., retorno hacia la 1:00 p.m.) y tarde (encuentro 1:00 p.m., retorno hacia las 6:00 p.m.).",
};
const QUELCCAYA = { question: "Glaciar Quelccaya Full Day: precio, horarios e itinerario", answer: "Recojo a las 3:10 a.m." };
const FICHAS = [PIURAY, MORAY, QUELCCAYA];

describe("030 — horarios de la ficha equivocada", () => {
  it("elige la ficha de la que se habla", () => {
    expect(focusFicha(FICHAS, ["oye y el tour en cuatrimoto a maras y moray", "cuanto cuesta?"])).toBe(MORAY);
    expect(focusFicha(FICHAS, ["y el de la laguna piuray?"])).toBe(PIURAY);
  });

  it("sin ganador claro no elige", () => {
    expect(focusFicha(FICHAS, ["hola, qué tours tienen?"])).toBeNull();
  });

  it("lee horas con y sin sufijo, no cantidades ni duraciones", () => {
    expect(extractTimes("encuentro 6:40-7:00 a.m., retorno 1:00 p.m.")).toEqual([400, 420, 60]);
    expect(extractTimes("somos 2 personas, unas 6 horas")).toEqual([]);
    expect(extractTimes("a las 18:00 h")).toEqual([360]);
  });

  it("marca el turno de tarde copiado de otro tour (caso real)", () => {
    const reply =
      "Los turnos son: mañana (encuentro 6:40-7:00 a.m., retorno 1:00-1:30 p.m.) o tarde (encuentro 1:00 p.m., retorno 6:00 p.m.). ¿Cuál te va mejor?";
    expect(foreignTimes(reply, MORAY, [])).toEqual([360]);
    expect(foreignTimes("Encuentro 6:40 a 7:00 a.m., vuelta 1:00 a 1:30 p.m.", MORAY, [])).toEqual([]);
  });

  it("el guard lo rechaza con la ficha en foco", () => {
    const ctx = {
      knowledge: `${MORAY.answer}\n${PIURAY.answer}`,
      customerTexts: ["a q hora salen?"],
      executed: { booked: false, cancelled: false, handoff: false },
      capabilities: { reminders: false },
      allowedDomains: [],
      meetingHosts: [],
      maxChars: 900,
      focusFicha: MORAY,
    };
    const result = checkOutbound("También hay turno tarde: encuentro 1:00 p.m., retorno 6:00 p.m.", ctx);
    expect(result).toMatchObject({ ok: false, rule: "foreign_schedule" });
  });
});

describe("030 — total del grupo con respaldo", () => {
  it("precio × cuántos dijo el cliente", () => {
    const counts = headcounts(["somos 2", "el 16 de febrero"]);
    expect(counts).toContain(2);
    expect(unbackedAmounts("Total USD 118 (USD 59 c/u).", ["Tarifa: USD 59 por pasajero."], counts)).toEqual([]);
    expect(unbackedAmounts("Total USD 120.", ["Tarifa: USD 59 por pasajero."], counts)).toEqual([120]);
  });
});
