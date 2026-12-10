import { afterEach, describe, expect, it } from "vitest";
import {
  dayName,
  daysInMonth,
  formatCents,
  formatEuros,
  formatPercent,
  formatSignedCents,
  formatSignedPercent,
  lastDayOfMonth,
  localDate,
  localParts,
  MINUS,
  monthName,
  monthTitle,
  NNBSP,
  previousDay,
  roundEuros,
  shiftMonth,
  shortDate,
} from "./format";
import { MASKED_AMOUNT, setAmountsHidden } from "./privacy";

describe("cifras", () => {
  it("saldos con céntimos, miles con punto y espacio fino antes de «€»", () => {
    expect(formatCents(321460)).toBe(`3.214,60${NNBSP}€`);
    expect(formatCents(12845072)).toBe(`128.450,72${NNBSP}€`);
    expect(formatCents(5)).toBe(`0,05${NNBSP}€`);
    expect(formatCents(0)).toBe(`0,00${NNBSP}€`);
  });

  it("signo menos tipográfico, nunca el guion", () => {
    expect(formatCents(-3862)).toBe(`${MINUS}38,62${NNBSP}€`);
    expect(formatCents(-3862)).not.toContain("-");
    expect(formatSignedCents(-3862)).toBe(`${MINUS}38,62${NNBSP}€`);
    expect(formatSignedCents(120000)).toBe(`+1.200,00${NNBSP}€`);
    expect(formatSignedCents(0)).toBe(`0,00${NNBSP}€`);
  });

  it("agregados en euros enteros", () => {
    expect(formatEuros(101800)).toBe(`1.018${NNBSP}€`);
    expect(formatEuros(-31240)).toBe(`${MINUS}312${NNBSP}€`);
    expect(formatEuros(0)).toBe(`0${NNBSP}€`);
  });

  it("redondeo a la mitad hacia arriba en valor absoluto", () => {
    expect(roundEuros(1250)).toBe(13);
    expect(roundEuros(1249)).toBe(12);
    expect(roundEuros(-1250)).toBe(-13);
    expect(roundEuros(-1249)).toBe(-12);
    expect(roundEuros(-49)).toBe(0);
    expect(Object.is(roundEuros(-49), -0)).toBe(false);
    expect(formatEuros(-49)).toBe(`0${NNBSP}€`);
  });

  it("porcentajes con espacio fino antes de «%»", () => {
    expect(formatPercent(37)).toBe(`37${NNBSP}%`);
  });
});

describe("porcentaje con signo desde puntos básicos", () => {
  it("un decimal, con «+» o «−» tipográfico", () => {
    expect(formatSignedPercent(812)).toBe(`+8,1${NNBSP}%`);
    expect(formatSignedPercent(-812)).toBe(`${MINUS}8,1${NNBSP}%`);
    expect(formatSignedPercent(12345)).toBe(`+123,5${NNBSP}%`);
  });

  it("redondea a la mitad hacia arriba en valor absoluto", () => {
    expect(formatSignedPercent(85)).toBe(`+0,9${NNBSP}%`);
    expect(formatSignedPercent(-85)).toBe(`${MINUS}0,9${NNBSP}%`);
    expect(formatSignedPercent(84)).toBe(`+0,8${NNBSP}%`);
  });

  it("cero, o lo que redondea a cero, sin signo", () => {
    expect(formatSignedPercent(0)).toBe(`0,0${NNBSP}%`);
    expect(formatSignedPercent(4)).toBe(`0,0${NNBSP}%`);
    expect(formatSignedPercent(-4)).toBe(`0,0${NNBSP}%`);
  });
});

describe("fechas en Madrid", () => {
  it("las 23:30 UTC del 31 oct ya son el 1 nov en Madrid", () => {
    expect(localDate(new Date("2026-10-31T23:30:00Z"))).toBe("2026-11-01");
    expect(localParts(new Date("2026-10-31T23:30:00Z"))).toEqual({
      date: "2026-11-01",
      time: "00:30",
    });
  });

  it("en verano Madrid va dos horas por delante", () => {
    expect(localParts(new Date("2026-07-01T05:02:00Z")).time).toBe("07:02");
    expect(localParts(new Date("2026-11-07T06:02:00Z")).time).toBe("07:02");
  });

  it("meses", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-11", 2)).toBe("2027-01");
    expect(daysInMonth("2026-02")).toBe(28);
    expect(daysInMonth("2028-02")).toBe(29);
    expect(lastDayOfMonth("2026-10")).toBe("2026-10-31");
    expect(monthName("2026-11")).toBe("noviembre");
    expect(monthTitle("2026-11-07")).toBe("Noviembre");
  });

  it("días", () => {
    expect(shortDate("2026-10-31")).toBe("31 oct");
    expect(dayName("2026-11-07")).toBe("sábado 7 nov");
    expect(dayName("2026-11-05")).toBe("jueves 5 nov");
    expect(previousDay("2026-11-01")).toBe("2026-10-31");
  });
});

describe("modo privado", () => {
  afterEach(() => setAmountsHidden(false));

  it("tapa los tres formateadores de importes, también el signo", () => {
    setAmountsHidden(true);
    expect(formatCents(321460)).toBe(MASKED_AMOUNT);
    expect(formatCents(-3862)).toBe(MASKED_AMOUNT);
    expect(formatSignedCents(120000)).toBe(MASKED_AMOUNT);
    expect(formatSignedCents(-5)).toBe(MASKED_AMOUNT);
    expect(formatEuros(101800)).toBe(MASKED_AMOUNT);
    expect(formatEuros(-31200)).toBe(MASKED_AMOUNT);
  });

  it("no tapa porcentajes ni fechas", () => {
    setAmountsHidden(true);
    expect(formatPercent(37)).toBe(`37${NNBSP}%`);
    expect(formatSignedPercent(812)).toBe(`+8,1${NNBSP}%`);
    expect(shortDate("2026-10-30")).toBe("30 oct");
    expect(dayName("2026-11-07")).toBe("sábado 7 nov");
  });
});
