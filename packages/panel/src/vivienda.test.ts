import { describe, expect, it } from "vitest";
import { subTengo, textoEstimacionVivienda, trimestreEnPalabras } from "./vivienda";

describe("trimestreEnPalabras", () => {
  it("dice cada trimestre con su ordinal", () => {
    expect(trimestreEnPalabras("2025T1")).toBe("1.er trimestre de 2025");
    expect(trimestreEnPalabras("2025T2")).toBe("2.º trimestre de 2025");
    expect(trimestreEnPalabras("2025T3")).toBe("3.er trimestre de 2025");
    expect(trimestreEnPalabras("2025T4")).toBe("4.º trimestre de 2025");
  });

  it("deja tal cual lo que no es un trimestre", () => {
    expect(trimestreEnPalabras("2025T5")).toBe("2025T5");
    expect(trimestreEnPalabras("")).toBe("");
  });
});

describe("textoEstimacionVivienda", () => {
  it("dice de dónde sale la cifra", () => {
    expect(textoEstimacionVivienda("2026T3")).toBe(
      "Estimado con el índice de precios de vivienda del INE, 3.er trimestre de 2026",
    );
  });
});

describe("subTengo", () => {
  const fila = { kind: "HOME", valueCents: 1, asOf: "2026-11-03", stale: false, note: null };

  it("sin valor, lo pide", () => {
    expect(subTengo({ ...fila, valueCents: null })).toBe("Aún no me has dicho cuánto vale");
  });

  it("la vivienda estimada dice de dónde sale, aunque traiga fecha", () => {
    expect(subTengo({ ...fila, estimatedQuarter: "2026T3" })).toBe(
      "Estimado con el índice de precios de vivienda del INE, 3.er trimestre de 2026",
    );
    // Si la serie se para y la estimación se queda vieja, también lo dice.
    expect(subTengo({ ...fila, stale: true, estimatedQuarter: "2025T3" })).toBe(
      "Estimado con el índice de precios de vivienda del INE, 3.er trimestre de 2025 · ya es viejo",
    );
  });

  it("con fecha, de cuándo es y si ya es viejo", () => {
    expect(subTengo(fila)).toBe("valor del 3 nov");
    expect(subTengo({ ...fila, stale: true, estimatedQuarter: null })).toBe(
      "valor del 3 nov · ya es viejo",
    );
  });

  it("sin fecha, su nota o lo de siempre", () => {
    expect(subTengo({ ...fila, asOf: null, note: "nota" })).toBe("nota");
    expect(subTengo({ ...fila, asOf: null, kind: "ACCOUNTS" })).toBe("saldo de hoy");
    expect(subTengo({ ...fila, asOf: null, kind: "FUND" })).toBe("precio del día");
  });
});
