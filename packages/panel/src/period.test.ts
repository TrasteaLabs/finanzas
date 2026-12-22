import { describe, expect, it } from "vitest";
import {
  type PeriodData as Period,
  periodLabel,
  periodNote,
  periodRange,
  periodShort,
} from "./period";

const payday: Period = {
  month: "2026-11",
  from: "2026-10-30",
  to: "2026-11-26",
  kind: "PAYDAY",
  late: false,
  expectedOn: null,
  note: null,
};
const late: Period = { ...payday, to: "2026-12-05", late: true, expectedOn: "2026-11-27" };
const calendar: Period = {
  ...payday,
  from: "2026-11-01",
  to: "2026-11-30",
  kind: "CALENDAR",
};

describe("periodShort", () => {
  it("el rango, o «desde» si sigue abierto", () => {
    expect(periodShort(payday)).toBe("30 oct – 26 nov");
    expect(periodShort(calendar)).toBe("1 nov – 30 nov");
    expect(periodShort(late)).toBe("desde el 30 oct");
  });
});

describe("periodRange", () => {
  it("los días que cuenta la cifra: del X al Y, o desde el X si sigue abierto", () => {
    expect(periodRange(payday)).toBe("del 30 oct al 26 nov");
    expect(periodRange(calendar)).toBe("del 1 al 30 nov");
    expect(periodRange({ from: "2026-02-01", to: "2026-02-28" })).toBe("del 1 al 28 feb");
    expect(periodRange(late)).toBe("desde el 30 oct");
  });
});

describe("periodLabel", () => {
  it("de nómina: mes y rango; retrasada: lo dice; natural: solo el mes", () => {
    expect(periodLabel(payday)).toBe("Noviembre · 30 oct – 26 nov");
    expect(periodLabel(late)).toBe("Noviembre · desde el 30 oct · nómina retrasada");
    expect(periodLabel(calendar)).toBe("Noviembre");
  });
});

describe("periodNote", () => {
  it("sin nómina conocida y con nómina retrasada, su frase; si no, nada", () => {
    expect(periodNote({ ...calendar, note: "NO_PAYDAY" })).toBe(
      "Aún no sé cuál es tu nómina, así que uso el mes natural",
    );
    expect(periodNote(late)).toBe("Se esperaba el viernes 27 nov; el mes sigue abierto");
    expect(periodNote(payday)).toBeNull();
    expect(periodNote(calendar)).toBeNull();
    // Retrasada sin fecha (no debería pasar): nada que decir.
    expect(periodNote({ ...late, expectedOn: null })).toBeNull();
  });
});
