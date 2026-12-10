import { describe, expect, it } from "vitest";
import { fingerprint, normalizeText, parseAmountEs } from "./index";

describe("parseAmountEs", () => {
  it("convierte formatos españoles a céntimos", () => {
    expect(parseAmountEs("1.234,56")).toBe(123456);
    expect(parseAmountEs("-12,30 €")).toBe(-1230);
    expect(parseAmountEs("55,00")).toBe(5500);
    expect(parseAmountEs("7")).toBe(700);
    expect(parseAmountEs("0,5")).toBe(50);
  });
  it("rechaza basura", () => {
    expect(() => parseAmountEs("abc")).toThrow();
    expect(() => parseAmountEs("12,345")).toThrow();
  });
});

describe("normalizeText / fingerprint", () => {
  it("normaliza acentos, mayúsculas y espacios", () => {
    expect(normalizeText("  Compra  en Málaga ")).toBe("COMPRA EN MALAGA");
  });
  it("da la misma huella al mismo movimiento y distinta si cambia el importe", () => {
    const m = { date: "2026-01-10", amountCents: -8420, description: "Mercadona" };
    expect(fingerprint("acc", m)).toBe(fingerprint("acc", { ...m, description: "MERCADONA " }));
    expect(fingerprint("acc", m)).not.toBe(fingerprint("acc", { ...m, amountCents: -8421 }));
  });
});
