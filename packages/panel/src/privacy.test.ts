import { afterEach, describe, expect, it } from "vitest";
import {
  amountsHidden,
  MASKED_AMOUNT,
  maskText,
  SPOKEN_MASK,
  setAmountsHidden,
  spoken,
} from "./privacy";

afterEach(() => setAmountsHidden(false));

describe("modo privado", () => {
  it("empieza apagado y se puede poner y quitar", () => {
    expect(amountsHidden()).toBe(false);
    setAmountsHidden(true);
    expect(amountsHidden()).toBe(true);
    setAmountsHidden(false);
    expect(amountsHidden()).toBe(false);
  });

  it("la máscara son cuatro puntos, espacio fino y «€»", () => {
    expect(MASKED_AMOUNT).toBe("•••• €");
  });

  it("maskText tapa cada importe de un texto libre", () => {
    setAmountsHidden(true);
    for (const amount of [
      "1.234,56 €",
      "−38,62 €",
      "-38,62 €",
      "+1.200,00 €",
      "1.018 €",
      "12 euros",
      "12,34 EUR",
      "12 Euros",
      "1 234,56 €",
      "1 234,56 €",
      "1 234,56 €",
    ]) {
      expect(maskText(`Llevas ${amount} este mes`)).toBe(`Llevas ${MASKED_AMOUNT} este mes`);
    }
    expect(maskText("de 10,00 € a 12,50 €")).toBe(`de ${MASKED_AMOUNT} a ${MASKED_AMOUNT}`);
  });

  it("maskText deja igual lo que no es un importe", () => {
    setAmountsHidden(true);
    for (const text of ["37 %", "30 oct", "día 15", "Sin importes aquí"]) {
      expect(maskText(text)).toBe(text);
    }
  });

  it("con el modo apagado maskText devuelve lo mismo", () => {
    expect(maskText("Llevas 1.234,56 € este mes")).toBe("Llevas 1.234,56 € este mes");
  });

  it("spoken cambia cada máscara por «importe oculto»", () => {
    expect(spoken(`de ${MASKED_AMOUNT} a ${MASKED_AMOUNT}`)).toBe(
      `de ${SPOKEN_MASK} a ${SPOKEN_MASK}`,
    );
    expect(spoken("sin máscara")).toBe("sin máscara");
  });
});
