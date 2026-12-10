/**
 * Encargo 001, H3: lo único que sale de casa hacia la IA. Conceptos inventados.
 */
import { describe, expect, it } from "vitest";
import { isPersonMovement, sanitizeForAi, toAiMovement } from "./ai-input";

const LEAKS = [/[A-Z]{2}\d{2}\s?\d{4}/, /\d{8,}/];
const leaks = (text: string) => LEAKS.some((re) => re.test(text));

describe("isPersonMovement", () => {
  it.each([
    "BIZUM ENVIADO A JUAN",
    "Bizum recibido",
    "TRANSFERENCIA EMITIDA A MARIA",
    "TRANSF. RECIBIDA NOMINA",
    "Transferencia inmediata",
    "TRASPASO A CUENTA AHORRO",
    "TRASP. INTERNO",
    "TRF A PEPE",
    "Transfer to savings",
  ])("«%s» es de persona o traspaso", (description) => {
    expect(isPersonMovement(description)).toBe(true);
  });

  it.each([
    "COMPRA TARJ. MERCADONA S.A.",
    "TALLERES INVENTADOS SL",
    "RECIBO GAS NATURAL",
    "TRANSPORTES RUIZ",
  ])("«%s» no es de persona", (description) => {
    expect(isPersonMovement(description)).toBe(false);
  });
});

describe("toAiMovement", () => {
  it("gasto: concepto normalizado, importe en valor absoluto y dirección", () => {
    expect(
      toAiMovement({
        description: "COMPRA TARJ. 4B 1234 MERCADONA S.A. CUENCA 12/01",
        amountCents: -2345,
      }),
    ).toEqual({ description: "MERCADONA", amountCents: 2345, direction: "EXPENSE" });
  });

  it("ingreso", () => {
    expect(toAiMovement({ description: "Devolución Tienda Inventada", amountCents: 1500 })).toEqual(
      {
        description: "DEVOLUCION TIENDA INVENTADA",
        amountCents: 1500,
        direction: "INCOME",
      },
    );
  });

  it("importe cero cuenta como gasto", () => {
    expect(toAiMovement({ description: "TIENDA", amountCents: 0 })?.direction).toBe("EXPENSE");
  });

  it.each([
    "PAGO ES00 2100 0418 4502 0005 1332 TALLERES INVENTADOS",
    "TALLERES INVENTADOS ES0021000418450200051332",
    "TALLERES INVENTADOS es00-2100-0418-4502-0005-1332",
  ])("quita el IBAN: «%s»", (description) => {
    const m = toAiMovement({ description, amountCents: -100 });
    expect(m?.description).toBe("TALLERES INVENTADOS");
    expect(leaks(m?.description ?? "")).toBe(false);
  });

  it.each([
    ["REF123456789 TALLERES INVENTADOS", "TALLERES INVENTADOS"],
    ["TALLERES INVENTADOS AB12345678CD", "TALLERES INVENTADOS"],
    ["TALLERES 12345678901 INVENTADOS", "TALLERES INVENTADOS"],
    ["TALLERES INVENTADOS 1234 5678", "TALLERES INVENTADOS"],
  ])("quita las series de 8 o más dígitos: «%s»", (description, expected) => {
    const m = toAiMovement({ description, amountCents: -100 });
    expect(m?.description).toBe(expected);
    expect(leaks(m?.description ?? "")).toBe(false);
  });

  it.each([
    "",
    "   ",
    "123456",
    "12/01 4567",
    "COMPRA TARJ. 1234",
    "ES00 2100 0418 4502 0005 1332",
    "...--",
  ])("concepto vacío o solo números → null: «%s»", (description) => {
    expect(toAiMovement({ description, amountCents: -100 })).toBeNull();
  });
});

describe("sanitizeForAi", () => {
  it("quita IBAN y series largas, sin acentos y en mayúsculas", () => {
    expect(sanitizeForAi("Pago Cafetería ES00 2100 0418 4502 0005 1332 ref 123456789")).toBe(
      "PAGO CAFETERIA REF",
    );
  });

  it("corta a `max` y queda vacío si no hay letras", () => {
    expect(sanitizeForAi("abcdef ghij", 6)).toBe("ABCDEF");
    expect(sanitizeForAi("12/01 000")).toBe("");
  });
});
