/**
 * El cálculo de la vivienda estimada (encargo 021): trimestres límite y redondeo al céntimo.
 * Índices inventados.
 */
import { describe, expect, it } from "vitest";
import {
  estimateHomeValue,
  indexE3,
  previousQuarter,
  quarterEnd,
  quarterOf,
  scaleCents,
} from "./ipv";

const index = (...points: Array<[string, number]>) =>
  points.map(([quarter, valueE3]) => ({ quarter, valueE3 }));

describe("trimestres", () => {
  it("el trimestre de una fecha, en los bordes", () => {
    expect(quarterOf("2025-01-01")).toBe("2025T1");
    expect(quarterOf("2025-03-31")).toBe("2025T1");
    expect(quarterOf("2025-04-01")).toBe("2025T2");
    expect(quarterOf("2025-09-30")).toBe("2025T3");
    expect(quarterOf("2025-10-01")).toBe("2025T4");
    expect(quarterOf("2025-12-31")).toBe("2025T4");
  });

  it("el último día y el trimestre anterior", () => {
    expect(quarterEnd("2025T1")).toBe("2025-03-31");
    expect(quarterEnd("2025T2")).toBe("2025-06-30");
    expect(quarterEnd("2025T3")).toBe("2025-09-30");
    expect(quarterEnd("2025T4")).toBe("2025-12-31");
    expect(previousQuarter("2026T1")).toBe("2025T4");
    expect(previousQuarter("2026T3")).toBe("2026T2");
  });
});

describe("scaleCents", () => {
  it("redondea al céntimo más cercano y la mitad hacia arriba", () => {
    expect(scaleCents(100, 1_005, 1_000)).toBe(101); // 100,5 → 101
    expect(scaleCents(100, 1_004, 1_000)).toBe(100); // 100,4 → 100
    expect(scaleCents(3, 1, 2)).toBe(2); // 1,5 → 2
    expect(scaleCents(1, 1, 3)).toBe(0); // 0,33 → 0
  });

  it("no pierde precisión con valores grandes", () => {
    // 900 000 000,00 € × 209 084 / 100 001: con decimales de coma flotante saldría desviado.
    expect(scaleCents(90_000_000_000, 209_084, 100_001)).toBe(188_173_718_263);
  });
});

describe("estimateHomeValue", () => {
  const base = { baseValueCents: 20_000_000, baseDate: "2024-05-15" };

  it("un trimestre posterior: valor de partida por el cociente de índices", () => {
    const r = estimateHomeValue({
      ...base,
      index: index(["2024T1", 150_000], ["2024T2", 160_000], ["2025T3", 176_000]),
    });
    expect(r).toEqual({
      kind: "ESTIMATE",
      quarter: "2025T3",
      asOf: "2025-09-30",
      valueCents: 22_000_000,
      baseIndexE3: 160_000,
      latestIndexE3: 176_000,
    });
  });

  it("sin trimestre posterior al de partida: vale lo de partida", () => {
    const r = estimateHomeValue({
      ...base,
      index: index(["2024T1", 150_000], ["2024T2", 160_000]),
    });
    expect(r).toEqual({ kind: "BASE", waitingBase: false, latestQuarter: "2024T2" });
  });

  it("el trimestre de partida aún sin publicar: se usa el último que hay (vale lo de partida)", () => {
    const r = estimateHomeValue({
      ...base,
      index: index(["2023T4", 140_000], ["2024T1", 150_000]),
    });
    expect(r).toEqual({ kind: "BASE", waitingBase: true, latestQuarter: "2024T1" });
  });

  it("cuando sale el de partida y uno más, se corrige con el suyo", () => {
    const before = estimateHomeValue({ ...base, index: index(["2024T1", 150_000]) });
    expect(before.kind).toBe("BASE");
    const after = estimateHomeValue({
      ...base,
      index: index(["2024T1", 150_000], ["2024T2", 160_000], ["2024T3", 168_000]),
    });
    expect(after).toMatchObject({ kind: "ESTIMATE", quarter: "2024T3", valueCents: 21_000_000 });
  });

  it("con trimestres posteriores pero sin el de partida, no estima (nada a medias)", () => {
    const r = estimateHomeValue({
      ...base,
      index: index(["2024T1", 150_000], ["2024T3", 168_000]),
    });
    expect(r).toEqual({ kind: "NO_DATA" });
  });

  it("sin índice, con datos que no valen o sin valor de partida, no estima", () => {
    expect(estimateHomeValue({ ...base, index: [] })).toEqual({ kind: "NO_DATA" });
    expect(
      estimateHomeValue({ ...base, index: index(["2024T2", 0], ["2025T1", -5], ["2025X1", 1]) }),
    ).toEqual({ kind: "NO_DATA" });
    expect(
      estimateHomeValue({ ...base, baseValueCents: 0, index: index(["2024T2", 1], ["2025T1", 2]) }),
    ).toEqual({ kind: "NO_DATA" });
  });

  it("un índice no entero se descarta", () => {
    const r = estimateHomeValue({
      ...base,
      index: index(["2024T2", 160_000], ["2025T1", 170_000.5], ["2024T4", 168_000]),
    });
    expect(r).toMatchObject({ kind: "ESTIMATE", quarter: "2024T4", valueCents: 21_000_000 });
  });
});

describe("indexE3", () => {
  it("pasa el índice del INE a milésimas", () => {
    expect(indexE3(183.389)).toBe(183_389);
    expect(indexE3(100)).toBe(100_000);
    expect(indexE3(0)).toBeNull();
    expect(indexE3(-1)).toBeNull();
    expect(indexE3("183.389")).toBeNull();
    expect(indexE3(Number.NaN)).toBeNull();
    expect(indexE3(0.0001)).toBeNull();
  });
});
