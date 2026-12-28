import { describe, expect, it } from "vitest";
import {
  addMonths,
  dayIsoInTz,
  hourWindow,
  isIsoDate,
  minutesOfDayInTz,
  monthGrid,
  periodTitle,
  shiftPeriod,
  startOfWeek,
  visibleDays,
  wallTimeToUtc,
} from "@/components/bookings/calendar-time";

describe("calendar-time", () => {
  it("lee día y hora en la zona de la agenda, no en la del navegador", () => {
    // 03:30 UTC del 18 = 22:30 del 17 en Lima.
    expect(dayIsoInTz("2026-12-18T03:30:00Z", "America/Lima")).toBe("2026-12-17");
    expect(minutesOfDayInTz("2026-12-18T03:30:00Z", "America/Lima")).toBe(22 * 60 + 30);
  });

  it("convierte hora de pared a UTC, también con horario de verano", () => {
    expect(wallTimeToUtc("2026-12-18", 600, "America/Lima")).toBe("2026-12-18T15:00:00.000Z");
    // Madrid en julio = UTC+2; en enero = UTC+1.
    expect(wallTimeToUtc("2026-07-10", 600, "Europe/Madrid")).toBe("2026-07-10T08:00:00.000Z");
    expect(wallTimeToUtc("2026-01-10", 600, "Europe/Madrid")).toBe("2026-01-10T09:00:00.000Z");
  });

  it("la semana empieza el lunes", () => {
    expect(startOfWeek("2026-12-18")).toBe("2026-12-14"); // viernes → lunes
    expect(startOfWeek("2026-12-20")).toBe("2026-12-14"); // domingo → lunes anterior
    expect(visibleDays("semana", "2026-12-18")).toEqual([
      "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17",
      "2026-12-18", "2026-12-19", "2026-12-20",
    ]);
  });

  it("la cuadrícula del mes son semanas completas que cubren el mes", () => {
    const grid = monthGrid("2026-12-18");
    expect(grid[0]).toBe("2026-11-30");
    expect(grid.at(-1)).toBe("2027-01-03");
    expect(grid.length % 7).toBe(0);
    expect(grid).toContain("2026-12-01");
    expect(grid).toContain("2026-12-31");
  });

  it("navega por período y no se pasa de fin de mes", () => {
    expect(shiftPeriod("mes", "2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2026-12-18", -1)).toBe("2026-11-18");
    expect(shiftPeriod("semana", "2026-12-18", -1)).toBe("2026-12-11");
    expect(shiftPeriod("dia", "2026-12-31", 1)).toBe("2027-01-01");
  });

  it("títulos legibles", () => {
    expect(periodTitle("mes", "2026-12-18")).toBe("Diciembre 2026");
    expect(periodTitle("semana", "2026-12-18")).toBe("14 – 20 dic 2026");
    expect(periodTitle("semana", "2026-12-31")).toBe("28 dic – 3 ene 2027");
    expect(periodTitle("dia", "2026-12-18")).toBe("Viernes 18 de diciembre 2026");
  });

  it("ventana de horas: horario con margen, ampliada por citas fuera de él", () => {
    const hours = { fri: [{ start: "09:00", end: "18:00" }] };
    expect(hourWindow(hours, ["2026-12-18"], [])).toEqual([8 * 60, 19 * 60]);
    expect(hourWindow(hours, ["2026-12-18"], [[20 * 60, 21 * 60]])).toEqual([8 * 60, 22 * 60]);
    expect(hourWindow({}, ["2026-12-19"], [])).toEqual([7 * 60, 21 * 60]);
  });

  it("valida fechas de la URL", () => {
    expect(isIsoDate("2026-12-18")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("hoy")).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });
});
