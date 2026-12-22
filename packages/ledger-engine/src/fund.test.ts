import type { FundPrice } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import {
  computePosition,
  valueOf as fundValue,
  gainBasisPoints,
  matchPlannedBuys,
  priceOn,
  roundHalfUp,
  unitsForAmount,
} from "./fund";

const price = (date: string, navE4: number, source: FundPrice["source"] = "YAHOO"): FundPrice => ({
  date,
  navE4,
  source,
});

describe("roundHalfUp", () => {
  it("redondea al más cercano en positivo", () => {
    expect(roundHalfUp(7n, 3n)).toBe(2n); // 2,33
    expect(roundHalfUp(8n, 3n)).toBe(3n); // 2,67
  });

  it("el empate sube (se aleja de cero)", () => {
    expect(roundHalfUp(5n, 2n)).toBe(3n);
    expect(roundHalfUp(1n, 2n)).toBe(1n);
  });

  it("en negativo es simétrico", () => {
    expect(roundHalfUp(-7n, 3n)).toBe(-2n);
    expect(roundHalfUp(-8n, 3n)).toBe(-3n);
    expect(roundHalfUp(-5n, 2n)).toBe(-3n);
  });

  it("exacto no cambia, y cero es cero", () => {
    expect(roundHalfUp(6n, 3n)).toBe(2n);
    expect(roundHalfUp(-6n, 3n)).toBe(-2n);
    expect(roundHalfUp(0n, 7n)).toBe(0n);
  });

  it("rechaza un divisor que no sea positivo", () => {
    expect(() => roundHalfUp(1n, 0n)).toThrow(RangeError);
    expect(() => roundHalfUp(1n, -2n)).toThrow(RangeError);
  });
});

describe("unitsForAmount", () => {
  it("compra de 1.000 € a 14,3854 € → 69,5149… participaciones", () => {
    // 100000 × 10⁸ / 143854 = 69 514 924,85 → 69 514 925 millonésimas
    expect(unitsForAmount(100_000, 143_854)).toBe(69_514_925);
  });

  it("un precio redondo da un resultado exacto", () => {
    expect(unitsForAmount(1_000, 100_000)).toBe(1_000_000); // 10 € a 10 € = 1 participación
  });

  it("importes y precios grandes: el producto pasa de 2⁵³ y no pierde nada", () => {
    // 90.000.000.000 céntimos × 10⁸ = 9·10¹⁸ > 2⁵³ (≈ 9·10¹⁵)
    expect(unitsForAmount(90_000_000_000, 100_000)).toBe(90_000_000_000_000);
    expect(unitsForAmount(90_000_000_001, 100_000)).toBe(90_000_000_001_000);
  });

  it("importe cero → cero participaciones", () => {
    expect(unitsForAmount(0, 143_854)).toBe(0);
  });

  it("rechaza un precio que no sea positivo", () => {
    expect(() => unitsForAmount(100, 0)).toThrow(RangeError);
  });

  it("rechaza un resultado que no cabe en un entero seguro", () => {
    expect(() => unitsForAmount(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError);
  });
});

describe("valueOf", () => {
  it("vuelve a céntimos las participaciones de una compra", () => {
    expect(fundValue(69_514_925, 143_854)).toBe(100_000);
  });

  it("al cambiar el precio cambia el valor", () => {
    // 69,514925 × 14,62 € = 1016,31 €
    expect(fundValue(69_514_925, 146_200)).toBe(101_631);
  });

  it("productos mayores que 2⁵³ salen bien", () => {
    expect(fundValue(90_000_000_000_000, 100_000)).toBe(90_000_000_000);
  });

  it("sin participaciones vale cero", () => {
    expect(fundValue(0, 143_854)).toBe(0);
  });

  it("rechaza un resultado que no cabe en un entero seguro", () => {
    expect(() => fundValue(Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
  });

  it("un resultado muy negativo tampoco cabe", () => {
    expect(() => fundValue(-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
  });
});

describe("priceOn", () => {
  const prices = [
    price("2026-11-06", 141_157),
    price("2026-11-10", 143_854),
    price("2026-11-09", 143_692, "FT"),
  ];

  it("el precio de ese día, en cualquier orden", () => {
    expect(priceOn(prices, "2026-11-09")).toEqual(price("2026-11-09", 143_692, "FT"));
    expect(priceOn(prices, "2026-11-10")?.navE4).toBe(143_854);
  });

  it("festivo o fin de semana: el del siguiente día con precio", () => {
    expect(priceOn(prices, "2026-11-07")?.date).toBe("2026-11-09");
    expect(priceOn(prices, "2026-11-08")?.date).toBe("2026-11-09");
  });

  it("sin ningún precio desde esa fecha → undefined", () => {
    expect(priceOn(prices, "2026-11-11")).toBeUndefined();
    expect(priceOn([], "2026-11-10")).toBeUndefined();
  });
});

describe("gainBasisPoints", () => {
  it("ganancia: 1.081 € sobre 1.000 € → +8,1 % (810)", () => {
    expect(gainBasisPoints(108_100, 100_000)).toBe(810);
  });

  it("pérdida, en negativo", () => {
    expect(gainBasisPoints(91_900, 100_000)).toBe(-810);
  });

  it("redondea a la mitad", () => {
    expect(gainBasisPoints(100_001, 30_000)).toBe(23_334); // 23 333,67 → 23 334
    expect(gainBasisPoints(100_005, 200_000)).toBe(-5_000); // −4 999,75 → −5 000
  });

  it("ni gana ni pierde → 0", () => {
    expect(gainBasisPoints(50_000, 50_000)).toBe(0);
  });

  it("aportado 0 (o negativo) → null", () => {
    expect(gainBasisPoints(1_000, 0)).toBeNull();
    expect(gainBasisPoints(1_000, -5)).toBeNull();
  });

  it("importes grandes no pierden precisión", () => {
    expect(gainBasisPoints(2_000_000_000_000_000, 1_000_000_000_000_000)).toBe(10_000);
  });

  it("rechaza un resultado que no cabe en un entero seguro", () => {
    expect(() => gainBasisPoints(Number.MAX_SAFE_INTEGER, 1)).toThrow(RangeError);
  });
});

describe("computePosition", () => {
  const prices = [price("2026-11-02", 100_000), price("2026-11-03", 200_000)];

  it("suma las participaciones de cada compra a su precio", () => {
    // 100 € a 10 € = 10 participaciones; 100 € a 20 € = 5.
    const out = computePosition(
      [
        { valueDate: "2026-11-02", amountCents: 10_000 },
        { valueDate: "2026-11-03", amountCents: 10_000 },
      ],
      prices,
    );
    expect(out).toEqual({ unitsE6: 15_000_000, pendingPriceCount: 0 });
  });

  it("festivo: la compra usa el precio del siguiente día con precio", () => {
    const out = computePosition([{ valueDate: "2026-11-01", amountCents: 10_000 }], prices);
    expect(out.unitsE6).toBe(10_000_000);
  });

  it("compra sin precio: no suma y se cuenta como pendiente", () => {
    const out = computePosition(
      [
        { valueDate: "2026-11-02", amountCents: 10_000 },
        { valueDate: "2026-11-04", amountCents: 10_000 },
      ],
      prices,
    );
    expect(out).toEqual({ unitsE6: 10_000_000, pendingPriceCount: 1 });
  });

  it("sin compras: cero", () => {
    expect(computePosition([], prices)).toEqual({ unitsE6: 0, pendingPriceCount: 0 });
  });

  it("con ajuste: parte de lo escrito y suma solo las compras posteriores a su fecha", () => {
    const out = computePosition(
      [
        { valueDate: "2026-11-02", amountCents: 10_000 }, // antes: ya está en el ajuste
        { valueDate: "2026-11-03", amountCents: 10_000 }, // el mismo día: también
        { valueDate: "2026-11-05", amountCents: 10_000 }, // después, sin precio: pendiente
      ],
      prices,
      { asOf: "2026-11-03", unitsE6: 12_345_678 },
    );
    expect(out).toEqual({ unitsE6: 12_345_678, pendingPriceCount: 1 });
    const later = computePosition([{ valueDate: "2026-11-03", amountCents: 10_000 }], prices, {
      asOf: "2026-11-02",
      unitsE6: 1_000_000,
    });
    expect(later.unitsE6).toBe(6_000_000); // 1 + 5
  });

  it("muchos decimales: sin perder nada por el camino", () => {
    const out = computePosition(
      [{ valueDate: "2026-11-02", amountCents: 12_345 }],
      [price("2026-11-02", 143_854)],
    );
    expect(out.unitsE6).toBe(unitsForAmount(12_345, 143_854));
  });
});

describe("matchPlannedBuys", () => {
  const planned = (id: string, dueDate: string, amountCents = 10_000) => ({
    id,
    dueDate,
    amountCents,
  });
  const real = (entryId: string, valueDate: string, amountCents = 10_000) => ({
    entryId,
    valueDate,
    amountCents,
  });

  it("casa con el mismo día e importe igual", () => {
    expect(matchPlannedBuys([planned("p", "2026-11-02")], [real("r", "2026-11-02")])).toEqual([
      { id: "p", entryId: "r" },
    ]);
  });

  it("ventana de ±3 días hábiles: dentro en los dos bordes, fuera a los 4", () => {
    // Lunes 2 nov: −3 hábiles = miércoles 28 oct; +3 = jueves 5 nov.
    const p = [planned("p", "2026-11-02")];
    expect(matchPlannedBuys(p, [real("a", "2026-10-28")])).toHaveLength(1);
    expect(matchPlannedBuys(p, [real("b", "2026-11-05")])).toHaveLength(1);
    expect(matchPlannedBuys(p, [real("c", "2026-10-27")])).toHaveLength(0);
    expect(matchPlannedBuys(p, [real("d", "2026-11-06")])).toHaveLength(0);
  });

  it("importe: 99 céntimos menos casa; 100 menos o 1 más, no", () => {
    const p = [planned("p", "2026-11-02")];
    expect(matchPlannedBuys(p, [real("a", "2026-11-02", 9_901)])).toHaveLength(1);
    expect(matchPlannedBuys(p, [real("b", "2026-11-02", 9_900)])).toHaveLength(0);
    expect(matchPlannedBuys(p, [real("c", "2026-11-02", 10_001)])).toHaveLength(0);
  });

  it("gana la compra real más cercana, y cada real se usa una sola vez", () => {
    const out = matchPlannedBuys(
      [planned("p1", "2026-11-02")],
      [real("lejos", "2026-11-04"), real("cerca", "2026-11-03")],
    );
    expect(out).toEqual([{ id: "p1", entryId: "cerca" }]);
    // El orden en que llegan no cambia nada.
    expect(
      matchPlannedBuys(
        [planned("p1", "2026-11-02")],
        [real("cerca", "2026-11-03"), real("lejos", "2026-11-04"), real("medio", "2026-11-03")],
      ),
    ).toEqual(out);
  });

  it("dos previstas y una real: solo una se confirma, la más cercana", () => {
    const out = matchPlannedBuys(
      [planned("p1", "2026-11-02"), planned("p2", "2026-11-03")],
      [real("r", "2026-11-03")],
    );
    expect(out).toEqual([{ id: "p2", entryId: "r" }]);
  });

  it("ninguna compra real, o ninguna prevista: nada que confirmar", () => {
    expect(matchPlannedBuys([planned("p", "2026-11-02")], [])).toEqual([]);
    expect(matchPlannedBuys([], [real("r", "2026-11-02")])).toEqual([]);
  });

  it("empates: manda la fecha prevista más baja y luego los ids", () => {
    const out = matchPlannedBuys(
      [planned("b", "2026-11-04"), planned("a", "2026-11-02")],
      [real("y", "2026-11-03"), real("x", "2026-11-03")],
    );
    expect(out).toEqual([
      { id: "a", entryId: "x" },
      { id: "b", entryId: "y" },
    ]);
  });

  it("misma fecha prevista: manda el id de la prevista y luego el de la compra", () => {
    const out = matchPlannedBuys(
      [planned("q", "2026-11-02"), planned("p", "2026-11-02")],
      [real("r2", "2026-11-02"), real("r1", "2026-11-02")],
    );
    expect(out).toEqual([
      { id: "p", entryId: "r1" },
      { id: "q", entryId: "r2" },
    ]);
  });

  it("las opciones cambian la ventana y la tolerancia", () => {
    const p = [planned("p", "2026-11-02")];
    expect(matchPlannedBuys(p, [real("a", "2026-11-04")], { businessDays: 1 })).toHaveLength(0);
    expect(
      matchPlannedBuys(p, [real("b", "2026-11-02", 9_500)], { toleranceCents: 500 }),
    ).toHaveLength(1);
  });
});
