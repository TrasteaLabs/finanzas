import { describe, expect, it } from "vitest";
import { capState, type GoalRow, goalsSummary, suggestCap } from "./goals";

const goal = (over: Partial<GoalRow> = {}): GoalRow => ({
  id: "g1",
  name: "Viaje",
  targetCents: 100_000,
  savedCents: 0,
  dueOn: null,
  ...over,
});

describe("goalsSummary: libre", () => {
  it("libre positivo: saldo menos lo apartado", () => {
    const s = goalsSummary(500_000, [goal({ savedCents: 100_000 })], "2026-11-12");
    expect(s).toMatchObject({ savedCents: 100_000, freeCents: 400_000, usedCents: 0 });
  });

  it("libre cero: usedCents 0", () => {
    const s = goalsSummary(100_000, [goal({ savedCents: 100_000 })], "2026-11-12");
    expect(s).toMatchObject({ freeCents: 0, usedCents: 0 });
  });

  it("libre negativo: usedCents positivo", () => {
    const s = goalsSummary(40_000, [goal({ savedCents: 100_000 })], "2026-11-12");
    expect(s).toMatchObject({ freeCents: -60_000, usedCents: 60_000 });
  });

  it("suma lo apartado de todos los objetivos y sin objetivos es 0", () => {
    const s = goalsSummary(
      1_000_000,
      [goal({ savedCents: 10_000 }), goal({ id: "g2", savedCents: 5_000 })],
      "2026-11-12",
    );
    expect(s.savedCents).toBe(15_000);
    expect(goalsSummary(5, [], "2026-11-12")).toMatchObject({ savedCents: 0, freeCents: 5 });
  });
});

describe("goalsSummary: porcentaje y conseguido", () => {
  const at = (savedCents: number, over: Partial<GoalRow> = {}) =>
    goalsSummary(9_000_000_000, [goal({ savedCents, ...over })], "2026-11-12").goals[0];

  it("pct entero a la baja, con tope de 99 mientras falte algo", () => {
    expect(at(0)?.pct).toBe(0);
    expect(at(33_333)?.pct).toBe(33);
    expect(at(99_999)?.pct).toBe(99);
    expect(at(99_999)?.done).toBe(false);
  });

  it("«Conseguido» al llegar a la meta (o pasarla): pct 100, nada que ritmar", () => {
    expect(at(100_000, { dueOn: "2027-07-01" })).toMatchObject({
      pct: 100,
      done: true,
      leftCents: 0,
      perMonthCents: null,
    });
    expect(at(120_000, { dueOn: "2026-01-01" })).toMatchObject({
      pct: 100,
      done: true,
      leftCents: 0,
      overdue: false,
    });
  });

  it("el tope de 99 aguanta aunque falte un céntimo de una meta enorme", () => {
    expect(at(999_999, { targetCents: 1_000_000 })?.pct).toBe(99);
  });
});

describe("goalsSummary: ritmo", () => {
  const at = (today: string, dueOn: string | null, savedCents = 40_000) =>
    goalsSummary(9_000_000_000, [goal({ dueOn, savedCents })], today).goals[0];

  it("con fecha: lo que falta entre los meses que quedan, contando el de la fecha, hacia arriba", () => {
    // De nov 2026 a jul 2027, ambos incluidos: 9 meses; faltan 60.000 → 6.666,67 → 6.667
    expect(at("2026-11-12", "2027-07-15")).toMatchObject({
      perMonthCents: 6_667,
      overdue: false,
      leftCents: 60_000,
    });
  });

  it("la fecha en el mes de hoy: un solo mes, todo lo que falta", () => {
    expect(at("2026-11-12", "2026-11-30")?.perMonthCents).toBe(60_000);
    expect(at("2026-11-12", "2026-11-12")).toMatchObject({ perMonthCents: 60_000, overdue: false });
  });

  it("sin fecha: null", () => {
    expect(at("2026-11-12", null)).toMatchObject({ perMonthCents: null, overdue: false });
  });

  it("con la fecha pasada y faltando dinero: overdue y sin ritmo", () => {
    expect(at("2026-11-12", "2026-11-11")).toMatchObject({ overdue: true, perMonthCents: null });
  });
});

describe("suggestCap", () => {
  it("la media de 3 redondeada a 50 €, la mitad hacia arriba", () => {
    expect(suggestCap([100_000, 100_000, 100_000])).toBe(100_000);
    expect(suggestCap([101_250, 101_250, 101_250])).toBe(100_000);
    expect(suggestCap([102_500, 102_500, 102_500])).toBe(105_000);
  });

  it("menos de 3 periodos: null", () => {
    expect(suggestCap([])).toBeNull();
    expect(suggestCap([100_000, 100_000])).toBeNull();
  });

  it("una media que redondea a 0 no es un techo: null", () => {
    expect(suggestCap([1_000, 1_000, 1_000])).toBeNull();
  });
});

describe("capState", () => {
  const at = (pct: number) => capState(pct * 1_000, 100_000);

  it("OK por debajo del 90 %, NEAR de 90 a 100, OVER por encima", () => {
    expect(at(89)).toEqual({ pct: 89, state: "OK" });
    expect(at(90)).toEqual({ pct: 90, state: "NEAR" });
    expect(at(100)).toEqual({ pct: 100, state: "NEAR" });
    expect(at(101)).toEqual({ pct: 101, state: "OVER" });
  });

  it("pct entero a la baja", () => {
    expect(capState(89_999, 100_000)).toEqual({ pct: 89, state: "OK" });
  });
});
