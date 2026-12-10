import { describe, expect, it } from "vitest";
import { merchantSimilarity, merchantTokens } from "./similarity";

describe("merchantTokens", () => {
  it("normaliza acentos y mayúsculas y quita ruido, números y letras sueltas", () => {
    expect(merchantTokens("Compra tarj. 4B 1234 Mercadona, S.A. Málaga 12/01")).toEqual([
      "4B",
      "MERCADONA",
      "MALAGA",
    ]);
    expect(merchantTokens("  ")).toEqual([]);
  });
});

describe("merchantSimilarity", () => {
  it("es 1 cuando un comercio contiene al otro", () => {
    expect(merchantSimilarity("Mercadona", "COMPRA TARJ 4B 1234 MERCADONA S.A. MALAGA")).toBe(1);
  });

  it("es 0 cuando alguno no tiene texto útil", () => {
    expect(merchantSimilarity("", "MERCADONA")).toBe(0);
    expect(merchantSimilarity("MERCADONA", "pago 1234")).toBe(0);
  });

  it("tolera nombres truncados o pegados con bigramas", () => {
    const s = merchantSimilarity("CARREFOUR EXPRESS", "CARREFOUREXPRES");
    expect(s).toBeGreaterThan(0.8);
    expect(s).toBeLessThan(1);
  });

  it("es baja entre comercios distintos", () => {
    expect(merchantSimilarity("BAR PEPE", "BAR MANOLO")).toBe(0.5);
    expect(merchantSimilarity("AMAZON", "ZARA")).toBeLessThan(0.5);
    // Una palabra corta no basta para dar el comercio por igual.
    expect(merchantSimilarity("BAR", "BAR LUIS")).toBe(0.5);
    expect(merchantSimilarity("BAR LUIS", "BAR")).toBe(0.5);
  });

  it("es simétrica", () => {
    const a = "Repsol E.S. 0098";
    const b = "REPSOL ESTACION";
    expect(merchantSimilarity(a, b)).toBe(merchantSimilarity(b, a));
  });
});
