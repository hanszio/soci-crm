import { describe, expect, it } from "vitest";
import { LicenseError, licenseProblem, tokenLicenseProblem } from "@/server/waweb/license";

const now = new Date("2026-12-22T12:00:00Z");

describe("licenseProblem", () => {
  it("sin licencia", () => {
    expect(licenseProblem(null, now)).toBe("no_license");
  });

  it("sin fecha de vencimiento vale siempre", () => {
    expect(licenseProblem({ validUntil: null }, now)).toBeNull();
  });

  it("vale hasta antes del vencimiento", () => {
    expect(licenseProblem({ validUntil: new Date(now.getTime() + 1) }, now)).toBeNull();
    expect(licenseProblem({ validUntil: now }, now)).toBe("expired");
    expect(licenseProblem({ validUntil: new Date(now.getTime() - 1) }, now)).toBe("expired");
  });

  it("el error trae su código y un mensaje para mostrar", () => {
    const error = new LicenseError("no_seats");
    expect(error.code).toBe("no_seats");
    expect(error.message).toContain("puestos");
  });
});

describe("tokenLicenseProblem", () => {
  const license = { validUntil: null, seats: 2 };

  it("valen solo los primeros `seats` tokens", () => {
    expect(tokenLicenseProblem(license, 0, now)).toBeNull();
    expect(tokenLicenseProblem(license, 1, now)).toBeNull();
    expect(tokenLicenseProblem(license, 2, now)).toBe("seat_exceeded");
    expect(tokenLicenseProblem({ ...license, seats: 1 }, 1, now)).toBe("seat_exceeded");
  });

  it("la falta de licencia y el vencimiento mandan sobre los puestos", () => {
    expect(tokenLicenseProblem(null, 0, now)).toBe("no_license");
    expect(tokenLicenseProblem({ ...license, validUntil: now }, 5, now)).toBe("expired");
  });
});
