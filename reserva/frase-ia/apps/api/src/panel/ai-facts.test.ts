/** `toAiFacts` (encargo 002, P5, H3): lo único de los hechos que puede salir de casa. */
import { type FactsInput, type MonthFacts, monthFacts } from "@finanzas/panel";
import { describe, expect, it } from "vitest";
import { DEFAULT_CATEGORIES } from "../db/migrations";
import { OTHER_GROUP, toAiFacts } from "./ai-facts";

const input: FactsInput = {
  today: "2026-11-20",
  incomeCents: 200000,
  expenseCents: 101800,
  groups: [
    { name: "Casa", totalCents: 40000, averagePrevious3Cents: 30000 },
    { name: "Boda de Marta", totalCents: 61800, averagePrevious3Cents: 20000 },
  ],
  totalCents: 500000,
  previousCloseCents: 480000,
  previousMonths: [{ month: "2026-10", incomeCents: 200000, expenseCents: 174000 }],
};

describe("toAiFacts", () => {
  it("un grupo que no es de los de por defecto sale como «otro grupo»", () => {
    const facts = monthFacts(input);
    expect(facts.topRise?.group).toBe("Boda de Marta");
    const ai = toAiFacts(facts);
    expect(ai.topRise?.group).toBe(OTHER_GROUP);
    expect(OTHER_GROUP).toBe("otro grupo");
    expect(JSON.stringify(ai)).not.toContain("Boda");
    expect(JSON.stringify(ai)).not.toContain("Marta");
  });

  it("un grupo de por defecto conserva su nombre, también el que baja", () => {
    const rise = monthFacts({
      ...input,
      groups: [{ name: "Casa", totalCents: 40000, averagePrevious3Cents: 30000 }],
    });
    expect(toAiFacts(rise).topRise?.group).toBe("Casa");
    const fall = monthFacts({
      ...input,
      expenseCents: 1000,
      groups: [{ name: "Comida", totalCents: 1000, averagePrevious3Cents: 90000 }],
    });
    expect(fall.topFall?.group).toBe("Comida");
    expect(toAiFacts(fall).topFall?.group).toBe("Comida");
  });

  it("todos los nombres de DEFAULT_CATEGORIES valen; cambiar una letra, no", () => {
    const move = (group: string): MonthFacts => ({
      ...monthFacts(input),
      topRise: { group, deltaCents: 1000, percent: 110 },
    });
    for (const c of DEFAULT_CATEGORIES) {
      expect(toAiFacts(move(c.name)).topRise?.group).toBe(c.name);
      expect(toAiFacts(move(`${c.name} `)).topRise?.group).toBe(OTHER_GROUP);
      expect(toAiFacts(move(`${c.name} 2`)).topRise?.group).toBe(OTHER_GROUP);
    }
  });

  it("sin grupo que suba ni baje, no hay nombre que proteger", () => {
    const ai = toAiFacts(monthFacts({ ...input, groups: [], expenseCents: 0 }));
    expect(ai.topRise).toBeNull();
    expect(ai.topFall).toBeNull();
  });

  it("solo lleva cifras y nombres permitidos: los mismos campos que los hechos, nada más", () => {
    const facts = monthFacts(input);
    const ai = toAiFacts(facts);
    expect(Object.keys(ai).sort()).toEqual(
      [
        "balanceChangeCents",
        "day",
        "daysInMonth",
        "expenseAverage3Cents",
        "expenseCents",
        "incomeCents",
        "month",
        "netCents",
        "numbers",
        "previousMonths",
        "topFall",
        "topRise",
      ].sort(),
    );
    // Todo lo demás es el mismo número que en los hechos.
    expect({ ...ai, topRise: null, topFall: null }).toEqual({
      ...facts,
      topRise: null,
      topFall: null,
    });
    expect(ai.topRise).toEqual({
      group: OTHER_GROUP,
      deltaCents: facts.topRise?.deltaCents,
      percent: facts.topRise?.percent,
    });
  });

  it("no comparte objetos con los hechos: cambiar uno no cambia el otro", () => {
    const facts = monthFacts(input);
    const ai = toAiFacts(facts);
    ai.numbers.push(999);
    ai.previousMonths.pop();
    expect(facts.numbers).not.toContain(999);
    expect(facts.previousMonths).toHaveLength(1);
  });

  it("no hay ni IBAN, ni concepto, ni cuenta en lo que se serializa", () => {
    const text = JSON.stringify(toAiFacts(monthFacts(input)));
    expect(text).not.toMatch(/[A-Z]{2}\d{2}\s?\d{4}/);
    expect(text).not.toMatch(/\d{8,}/);
  });
});
