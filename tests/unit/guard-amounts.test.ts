import { describe, expect, it } from "vitest";
import { extractAmounts, unbackedAmounts } from "@/server/guard/amounts";

describe("extractAmounts: formatos de moneda", () => {
  it.each([
    ["S/ 150", [150]],
    ["S/150", [150]],
    ["S/. 150", [150]],
    ["s/ 150", [150]],
    ["La consulta cuesta $200", [200]],
    ["$ 200", [200]],
    ["US$ 99", [99]],
    ["USD 99", [99]],
    ["99 USD", [99]],
    ["€ 45", [45]],
    ["45€", [45]],
    ["150 soles", [150]],
    ["150 sol", []],
    ["300 dólares", [300]],
    ["300 dolares", [300]],
    ["500 pesos", [500]],
    ["80 euros", [80]],
    ["Son S/ 150 y S/ 200", [150, 200]],
  ])("%s", (texto, esperado) => {
    expect(extractAmounts(texto)).toEqual(esperado);
  });
});

describe("extractAmounts: miles y decimales", () => {
  it.each([
    ["S/ 1,500.00", 1500],
    ["S/ 1.500", 1500],
    ["S/1.500", 1500],
    ["1500 soles", 1500],
    ["S/ 1500", 1500],
    ["S/ 1.500,50", 1500.5],
    ["S/ 1,500.5", 1500.5],
    ["S/ 2.500.000", 2500000],
    ["S/ 12,345,678.90", 12345678.9],
    ["S/ 99.90", 99.9],
    ["S/ 99,90", 99.9],
    ["$ 0.50", 0.5],
    ["$ 0.500", 0.5],
    ["12,5 dólares", 12.5],
    ["1 200 soles", 200],
  ])("%s → %d", (texto, esperado) => {
    expect(extractAmounts(texto)).toEqual([esperado]);
  });

  it("el mismo monto en tres formatos es el mismo número", () => {
    const a = extractAmounts("S/ 1,500.00")[0];
    expect(extractAmounts("1500 soles")[0]).toBe(a);
    expect(extractAmounts("S/1.500")[0]).toBe(a);
  });
});

describe("extractAmounts: porcentajes", () => {
  it.each([
    ["20 %", 20],
    ["20%", 20],
    ["Descuento del 15%", 15],
    ["12,5 %", 12.5],
    ["10 por ciento", 10],
    ["7.5%", 7.5],
  ])("%s", (texto, esperado) => {
    expect(extractAmounts(texto)).toEqual([esperado]);
  });
});

describe("extractAmounts: lo que NO es un monto", () => {
  it.each([
    "El martes 12/05/2026 a las 10:30",
    "12 de mayo de 2026",
    "2026-05-12",
    "Llámenos al +51 987 654 321",
    "987654321",
    "Atendemos de 9 a 18 horas",
    "Tenemos 3 sesiones disponibles",
    "Somos 25 personas en el equipo",
    "Código 12345",
    "Piso 8, oficina 302",
    "a las 10.30 h",
    "Hola, ¿cómo está?",
    "",
    "ms/ 5",
  ])("%s", (texto) => {
    expect(extractAmounts(texto)).toEqual([]);
  });
});

describe("unbackedAmounts", () => {
  const ficha = "Consulta inicial: S/ 150. Plan anual S/ 1,500.00. Descuento por pago anual: 20 %.";

  it("un monto presente en otro formato está respaldado", () => {
    expect(unbackedAmounts("La consulta cuesta 150 soles", [ficha])).toEqual([]);
    expect(unbackedAmounts("El plan anual es S/1.500", [ficha])).toEqual([]);
    expect(unbackedAmounts("Hay 20% de descuento", [ficha])).toEqual([]);
  });

  it("un monto ausente se devuelve", () => {
    expect(unbackedAmounts("La consulta cuesta S/ 180", [ficha])).toEqual([180]);
  });

  it("devuelve cada monto ausente una sola vez", () => {
    expect(unbackedAmounts("S/ 180, otra vez S/ 180 y $ 90", [ficha])).toEqual([180, 90]);
  });

  it("acepta respaldo en cualquiera de las fuentes", () => {
    expect(unbackedAmounts("Son S/ 300", [ficha, "El cliente dijo: mi presupuesto es S/ 300"])).toEqual([]);
  });

  it("un número sin marca en la ficha también respalda", () => {
    expect(unbackedAmounts("Cuesta S/ 1500", ["Plan básico: 1500"])).toEqual([]);
  });

  it("sin montos en la respuesta no hay nada que respaldar", () => {
    expect(unbackedAmounts("Con gusto le ayudo", [])).toEqual([]);
  });

  it("sin fuentes, todo monto queda sin respaldo", () => {
    expect(unbackedAmounts("S/ 50", [])).toEqual([50]);
  });
});
