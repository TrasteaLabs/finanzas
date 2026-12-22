import { afterEach, describe, expect, it } from "vitest";
import { NNBSP } from "./format";
import {
  type CapData,
  capText,
  type GoalData,
  goalsProgress,
  goalText,
  type SharedData,
  sharedText,
} from "./goals";
import { MASKED_AMOUNT, setAmountsHidden } from "./privacy";

// Los importes llevan espacio fino antes del €: aquí se comparan con espacio normal.
const n = (s: string | null) => (s === null ? null : s.replaceAll(NNBSP, " "));

const cap = (over: Partial<CapData> = {}): CapData => ({
  on: true,
  cents: 50_000,
  suggestedCents: null,
  spentCents: 20_000,
  leftCents: 30_000,
  pct: 40,
  state: "OK",
  daysLeft: 15,
  perDayCents: 2_000,
  ...over,
});

const goal = (over: Partial<GoalData> = {}): GoalData => ({
  name: "Viaje",
  targetCents: 100_000,
  savedCents: 15_000,
  dueOn: "2027-07-15",
  pct: 15,
  done: false,
  overdue: false,
  perMonthCents: 9_445,
  leftCents: 85_000,
  ...over,
});

afterEach(() => setAmountsHidden(false));

describe("capText", () => {
  it("OK: «Vas bien», lo gastado, los días y lo que se puede gastar al día", () => {
    const t = capText(cap());
    expect(n(t.line)).toBe("Llevas 200,00 € de 500,00 € · quedan 15 días");
    const range = { from: "2026-11-01", to: "2026-11-30", late: false };
    expect(n(capText(cap({ period: range })).line)).toBe(
      "Llevas 200,00 € de 500,00 €, del 1 al 30 nov · quedan 15 días",
    );
    expect(t.state).toBe("Vas bien");
    expect(n(t.hint)).toBe("Puedes gastar 20,00 € al día");
    expect(n(t.label)).toBe(
      "Techo de gasto: Vas bien, el 40 %. Llevas 200,00 € de 500,00 € · quedan 15 días. Puedes gastar 20,00 € al día.",
    );
  });

  it("al límite (justo en el 90 y el 100 %): «Al límite»", () => {
    expect(capText(cap({ state: "NEAR", pct: 90, spentCents: 45_000 })).state).toBe("Al límite");
    expect(capText(cap({ state: "NEAR", pct: 100, spentCents: 50_000 })).state).toBe("Al límite");
  });

  it("pasado: «Te has pasado» y cuánto, sin «al día»", () => {
    const t = capText(cap({ state: "OVER", pct: 104, spentCents: 52_000, perDayCents: null }));
    expect(t.state).toBe("Te has pasado");
    expect(n(t.hint)).toBe("Te has pasado 20,00 €");
  });

  it("un día que queda va en singular y el último día se dice", () => {
    expect(capText(cap({ daysLeft: 1 })).line).toContain("queda 1 día");
    expect(capText(cap({ daysLeft: 0, perDayCents: null })).line).toContain("hoy es el último día");
  });

  it("sin nada que añadir (último día y bien), sin pista", () => {
    expect(capText(cap({ daysLeft: 0, perDayCents: null })).hint).toBeNull();
  });

  it("apagado, o encendido sin importe: la invitación y sin estado", () => {
    for (const c of [cap({ on: false }), cap({ cents: null })]) {
      const t = capText(c);
      expect(t.state).toBeNull();
      expect(t.hint).toBeNull();
      expect(t.line).toContain("Ponle un techo");
      expect(t.label).toContain("apagado");
    }
  });

  it("con el modo privado, ni la línea ni la etiqueta llevan importes", () => {
    setAmountsHidden(true);
    const t = capText(cap());
    expect(t.line).toContain(MASKED_AMOUNT);
    expect(t.label).not.toMatch(/\d+,\d\d/);
    expect(t.label).toContain("importe oculto");
  });
});

describe("goalText", () => {
  it("con fecha: «Te faltan N € al mes hasta julio 2027»", () => {
    const t = goalText(goal());
    expect(n(t.amounts)).toBe("150,00 € de 1.000,00 €");
    expect(n(t.rate)).toBe("Te faltan 94,45 € al mes hasta julio 2027");
    expect(n(t.label)).toBe(
      "Viaje: 150,00 € de 1.000,00 €, el 15 %. Te faltan 94,45 € al mes hasta julio 2027.",
    );
  });

  it("sin fecha: no dice nada del ritmo", () => {
    const t = goalText(goal({ dueOn: null, perMonthCents: null }));
    expect(t.rate).toBeNull();
    expect(n(t.label)).toBe("Viaje: 150,00 € de 1.000,00 €, el 15 %.");
  });

  it("conseguido: la palabra «Conseguido»", () => {
    const t = goalText(goal({ done: true, pct: 100, savedCents: 100_000, leftCents: 0 }));
    expect(t.rate).toBe("Conseguido");
  });

  it("fecha pasada: «Fecha pasada, te faltan N €»", () => {
    const t = goalText(goal({ overdue: true, perMonthCents: null }));
    expect(n(t.rate)).toBe("Fecha pasada, te faltan 850,00 €");
  });

  it("con el modo privado, la etiqueta no lleva importes", () => {
    setAmountsHidden(true);
    expect(goalText(goal()).label).not.toMatch(/\d+,\d\d/);
  });
});

describe("sharedText", () => {
  const shared = (over: Partial<SharedData> = {}): SharedData => ({
    name: "Común",
    balanceCents: 100_000,
    savedCents: 60_000,
    freeCents: 40_000,
    usedCents: 0,
    ...over,
  });

  it("«Saldo X € · Apartado Y € · Libre Z €»", () => {
    const t = sharedText(shared());
    expect(n(t.line)).toBe("Saldo 1.000,00 € · Apartado 600,00 € · Libre 400,00 €");
    expect(t.used).toBeNull();
    expect(t.title).toBe("Cuenta común · Común");
  });

  it("libre negativo: «Has usado N € de lo apartado», con el menos tipográfico", () => {
    const t = sharedText(shared({ balanceCents: 40_000, freeCents: -20_000, usedCents: 20_000 }));
    expect(n(t.line)).toBe("Saldo 400,00 € · Apartado 600,00 € · Libre −200,00 €");
    expect(n(t.used)).toBe("Has usado 200,00 € de lo apartado");
    expect(n(t.label)).toContain("Has usado 200,00 € de lo apartado.");
  });
});

describe("goalsProgress", () => {
  it("«2 de 3 conseguidos» y nada sin objetivos", () => {
    expect(goalsProgress([{ done: true }, { done: false }, { done: true }])).toBe(
      "2 de 3 conseguidos",
    );
    expect(goalsProgress([])).toBeNull();
  });
});
