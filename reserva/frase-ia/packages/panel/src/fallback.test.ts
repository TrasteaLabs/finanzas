import { describe, expect, it } from "vitest";
import { type FactsInput, type MonthFacts, monthFacts } from "./facts";
import { fallbackSentence, SENTENCE_MAX_CHARS } from "./fallback";

const base: FactsInput = {
  today: "2026-11-07",
  incomeCents: 0,
  expenseCents: 0,
  groups: [],
  totalCents: 0,
  previousCloseCents: null,
  previousMonths: [],
};

/** Las cifras de un texto en español: «1.018», «37», «12,5». */
function numbersIn(text: string): number[] {
  return [...text.matchAll(/\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?/g)].map((m) =>
    Number(m[0].replaceAll(".", "").replace(",", ".")),
  );
}

/** Lo que tiene que cumplir siempre (H2). */
function check(f: MonthFacts): string {
  const text = fallbackSentence(f);
  expect(text.length).toBeGreaterThanOrEqual(1);
  expect(text.length).toBeLessThanOrEqual(SENTENCE_MAX_CHARS);
  for (const n of numbersIn(text)) expect(f.numbers, `«${text}»`).toContain(n);
  return text;
}

const previous = [{ month: "2026-10", incomeCents: 200000, expenseCents: 174000 }];
const normal = [{ name: "Casa", totalCents: 0, averagePrevious3Cents: 174000 }];

describe("fallbackSentence", () => {
  it("día 1 sin gastos", () => {
    expect(check(monthFacts({ ...base, today: "2026-11-01" }))).toBe(
      "Empieza noviembre: aún no hay movimientos este mes.",
    );
  });

  it("pasados unos días sin nada asentado", () => {
    expect(check(monthFacts(base))).toBe(
      "Llevas 7 días de noviembre sin gastos ni ingresos asentados.",
    );
  });

  it("sin gastos pero con ingresos", () => {
    expect(check(monthFacts({ ...base, incomeCents: 210000 }))).toBe(
      "En noviembre han entrado 2.100 € y aún no has gastado nada.",
    );
  });

  it("gasto negativo (más devoluciones que gasto): lo dice, sin «aún no has gastado» ni un gasto en negativo (010, H10)", () => {
    for (const incomeCents of [0, 210000]) {
      const text = check(monthFacts({ ...base, incomeCents, expenseCents: -4500 }));
      expect(text).toBe("Este mes te han devuelto más de lo que has gastado.");
      expect(text).not.toContain("aún no has gastado");
      expect(text).not.toContain("−");
    }
  });

  it("sin ingresos: no habla de lo que entra", () => {
    const text = check(
      monthFacts({ ...base, today: "2026-11-30", expenseCents: 101800, groups: normal }),
    );
    expect(text).toContain(
      "En noviembre llevas 1.018 € gastados, y lo normal en un mes entero son 1.740 €.",
    );
  });

  it("gasto mayor que ingreso", () => {
    const text = check(monthFacts({ ...base, expenseCents: 176840, incomeCents: 100000 }));
    expect(text).toContain("Sale 768 € más de lo que entra.");
  });

  it("ingreso mayor que gasto", () => {
    const text = check(monthFacts({ ...base, expenseCents: 100000, incomeCents: 176840 }));
    expect(text).toContain("Entra 768 € más de lo que sale.");
  });

  it("empate: no dice nada de lo que entra y sale", () => {
    const text = check(monthFacts({ ...base, expenseCents: 5000, incomeCents: 5000 }));
    expect(text).not.toMatch(/Entra|Sale/);
  });

  it("sin media (todo es nuevo): no habla de lo normal", () => {
    const text = check(
      monthFacts({
        ...base,
        expenseCents: 50000,
        groups: [{ name: "Boda de Marta", totalCents: 50000, averagePrevious3Cents: null }],
      }),
    );
    expect(text).toBe("En noviembre llevas 500 € gastados.");
  });

  it("una subida y ninguna bajada: nombra el grupo con su porcentaje", () => {
    const text = check(
      monthFacts({
        ...base,
        today: "2026-11-15",
        expenseCents: 50000,
        groups: [{ name: "Comida", totalCents: 50000, averagePrevious3Cents: 40000 }],
      }),
    );
    expect(text).toContain("Comida ya lleva 100 € más que en un mes normal (125 %).");
  });

  it("una bajada", () => {
    const text = check(
      monthFacts({
        ...base,
        today: "2026-11-15",
        expenseCents: 5000,
        groups: [{ name: "Ocio", totalCents: 5000, averagePrevious3Cents: 30000 }],
      }),
    );
    expect(text).toContain("Ocio va 100 € por debajo de lo normal a estas alturas.");
  });

  it("saldo negativo y bajando", () => {
    const text = check(
      monthFacts({
        ...base,
        expenseCents: 41240,
        totalCents: -31240,
        previousCloseCents: 10000,
      }),
    );
    expect(text).toContain("El saldo ha bajado 412 € desde el cierre de octubre.");
  });

  it("saldo que sube", () => {
    const text = check(
      monthFacts({ ...base, incomeCents: 20000, totalCents: 30000, previousCloseCents: 10000 }),
    );
    expect(text).toContain("El saldo ha subido 200 € desde el cierre de octubre.");
  });

  it("enero habla del cierre de diciembre", () => {
    const text = check(
      monthFacts({
        ...base,
        today: "2027-01-10",
        incomeCents: 20000,
        totalCents: 30000,
        previousCloseCents: 10000,
      }),
    );
    expect(text).toContain("cierre de diciembre");
  });

  it("más de 7 grupos y todo a la vez: nunca pasa de 180 caracteres", () => {
    const groups = Array.from({ length: 9 }, (_, i) => ({
      name: `Grupo con un nombre bastante largo ${"ABCDEFGHI"[i]}`,
      totalCents: (i + 1) * 10000,
      averagePrevious3Cents: 30000,
    }));
    const text = check(
      monthFacts({
        ...base,
        today: "2026-11-15",
        expenseCents: 450000,
        incomeCents: 1234500,
        totalCents: 12845072,
        previousCloseCents: 100000,
        groups,
        previousMonths: previous,
      }),
    );
    expect(text.startsWith("En noviembre llevas 4.500")).toBe(true);
  });

  it("un nombre de grupo que no cabe hace caer su pieza, no la frase", () => {
    const text = check(
      monthFacts({
        ...base,
        today: "2026-11-15",
        expenseCents: 30000,
        groups: [{ name: "x".repeat(200), totalCents: 30000, averagePrevious3Cents: 40000 }],
      }),
    );
    expect(text).toBe(
      "En noviembre llevas 300 € gastados, y lo normal en un mes entero son 400 €.",
    );
  });
});
