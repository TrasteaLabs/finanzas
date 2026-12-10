import { afterEach, describe, expect, it } from "vitest";
import { MIN_PUNTOS_REFERENCIA, mediaALaDerecha, referenciaLinea } from "./chart";
import { NNBSP } from "./format";
import { MASKED_AMOUNT, setAmountsHidden } from "./privacy";

afterEach(() => setAmountsHidden(false));

describe("referenciaLinea (012)", () => {
  it("con 0, 1 o 2 puntos no hay referencia", () => {
    expect(MIN_PUNTOS_REFERENCIA).toBe(3);
    expect(referenciaLinea([])).toBeNull();
    expect(referenciaLinea([100])).toBeNull();
    expect(referenciaLinea([100, 200])).toBeNull();
  });

  it("media, máximo y mínimo de la serie, en euros enteros", () => {
    const r = referenciaLinea([1_640_000, 1_765_335, 1_712_050, 1_688_535]);
    // (1.640.000 + 1.765.335 + 1.712.050 + 1.688.535) / 4 = 1.701.480 céntimos.
    expect(r?.mediaCents).toBe(1_701_480);
    expect(r?.mediaTexto).toBe(`media 17.015${NNBSP}€`);
    expect(r?.max).toEqual({ index: 1, cents: 1_765_335, texto: `17.653${NNBSP}€` });
    expect(r?.min).toEqual({ index: 0, cents: 1_640_000, texto: `16.400${NNBSP}€` });
  });

  it("la media redondea la mitad hacia arriba en valor absoluto, también en negativo", () => {
    expect(referenciaLinea([1, 2, 2, 2])?.mediaCents).toBe(2); // 1,75 → 2
    expect(referenciaLinea([0, 0, 1, 1])?.mediaCents).toBe(1); // 0,5 → 1
    expect(referenciaLinea([0, 0, -1, -1])?.mediaCents).toBe(-1); // −0,5 → −1
    expect(referenciaLinea([-100, -300, -200])?.mediaCents).toBe(-200);
  });

  it("si todos valen lo mismo, solo la media", () => {
    const r = referenciaLinea([5_000, 5_000, 5_000]);
    expect(r?.mediaCents).toBe(5_000);
    expect(r?.max).toBeNull();
    expect(r?.min).toBeNull();
  });

  it("con empate en el máximo se rotula el primero", () => {
    expect(referenciaLinea([1, 9, 9, 3])?.max?.index).toBe(1);
  });

  it("con el modo privado, las cifras van tapadas", () => {
    setAmountsHidden(true);
    const r = referenciaLinea([100, 300, 200]);
    expect(r?.mediaTexto).toBe(`media ${MASKED_AMOUNT}`);
    expect(r?.max?.texto).toBe(MASKED_AMOUNT);
    expect(r?.min?.texto).toBe(MASKED_AMOUNT);
  });
});

describe("mediaALaDerecha (012)", () => {
  const marca = (index: number) => ({ max: { index, cents: 0, texto: "" } });
  it("se aparta solo si el máximo está a la izquierda y cerca de la media", () => {
    expect(mediaALaDerecha(marca(1), 12, 20, 40)).toBe(true);
    expect(mediaALaDerecha(marca(1), 12, 60, 40)).toBe(false);
    expect(mediaALaDerecha(marca(8), 12, 20, 40)).toBe(false);
    expect(mediaALaDerecha({ max: null }, 12, 0, 40)).toBe(false);
  });
});
