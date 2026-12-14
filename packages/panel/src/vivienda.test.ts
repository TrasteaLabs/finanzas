import { describe, expect, it } from "vitest";
import { textoEstimacionVivienda, trimestreEnPalabras } from "./vivienda";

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
