import type { FeeTier, LoanEvent, LoanTerms, ScheduleRow } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import {
  buildSchedule,
  frenchPayment,
  initialInterestCents,
  installmentDates,
  LOAN_PAYMENT_TOLERANCE_CENTS,
  matchInstallment,
  pendingOn,
  prepaymentFee,
  simulatePrepayment,
  splitPayment,
} from "./loan";
import { ROWS_A, ROWS_B, TERMS_A, TERMS_B } from "./loan.fixtures";

const prepay = (
  on: string,
  amountCents: number,
  mode: "REDUCE_PAYMENT" | "REDUCE_TERM",
): LoanEvent => ({ kind: "PREPAYMENT", on, amountCents, mode });
const sum = (rows: ScheduleRow[], key: "interestCents" | "principalCents" | "paymentCents") =>
  rows.reduce((a, r) => a + r[key], 0);

describe("installmentDates: fechas de cobro", () => {
  it("fin de mes con el día hábil anterior (cuadro A)", () => {
    const dates = installmentDates(TERMS_A);
    expect(dates).toHaveLength(24);
    expect(dates.slice(0, 5)).toEqual([
      "2026-01-30",
      "2026-02-27",
      "2026-03-31",
      "2026-04-30",
      "2026-05-29",
    ]);
    expect(dates.at(-1)).toBe("2027-12-31");
  });

  it("fin de mes en sábado (31 ene 2026) y en domingo (28 feb 2026): el viernes anterior", () => {
    const [jan, feb] = installmentDates(TERMS_A);
    expect(jan).toBe("2026-01-30");
    expect(feb).toBe("2026-02-27");
  });

  it("sin día hábil, la fecha se queda aunque sea fin de semana", () => {
    expect(installmentDates({ ...TERMS_A, businessDay: "NONE" }).slice(0, 2)).toEqual([
      "2026-01-31",
      "2026-02-28",
    ]);
  });

  it("día fijo (cuadro B) y día 31 que se recorta al último del mes", () => {
    expect(installmentDates(TERMS_B).slice(0, 3)).toEqual([
      "2026-02-05",
      "2026-03-05",
      "2026-04-05",
    ]);
    const d31 = installmentDates({
      ...TERMS_B,
      dueDay: 31,
      termMonths: 3,
      firstDueOn: "2026-01-31",
    });
    expect(d31).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
  });

  it("año nuevo: diciembre sigue en enero", () => {
    expect(installmentDates({ ...TERMS_B, firstDueOn: "2026-12-05", termMonths: 2 })).toEqual([
      "2026-12-05",
      "2027-01-05",
    ]);
  });

  it("día fijo sin día: error", () => {
    expect(() => installmentDates({ ...TERMS_B, dueDay: null })).toThrow(RangeError);
  });
});

describe("frenchPayment: la cuota", () => {
  it("24 cuotas de 12.000 € al 3 % = 515,77 €", () => {
    expect(frenchPayment(1_200_000, 30_000, 24)).toBe(51_577);
  });

  it("otros cuadros calculados aparte", () => {
    expect(frenchPayment(511_082, 30_000, 12)).toBe(43_285);
    expect(frenchPayment(908_767, 20_000, 18)).toBe(51_290);
  });

  it("al 0 %: reparto redondeado hacia arriba", () => {
    expect(frenchPayment(100_000, 0, 12)).toBe(8_334);
    expect(frenchPayment(100_008, 0, 12)).toBe(8_334);
    expect(frenchPayment(100_000, 0, 1)).toBe(100_000);
  });

  it("una sola cuota paga el capital más un mes de intereses", () => {
    expect(frenchPayment(120_000, 30_000, 1)).toBe(120_300);
  });

  it("capital 0: cuota 0", () => {
    expect(frenchPayment(0, 30_000, 12)).toBe(0);
  });

  it("importes y plazos grandes (los productos pasan de 2⁵³) siguen siendo exactos", () => {
    const p = 9_000_000_000_000;
    const cuota = frenchPayment(p, 23_500, 480);
    expect(Number.isSafeInteger(cuota)).toBe(true);
    expect(cuota * 480).toBeGreaterThan(p);
    expect(cuota).toBeLessThan(p);
  });

  it("un resultado que no cabe en un entero seguro: error", () => {
    expect(() => frenchPayment(Number.MAX_SAFE_INTEGER, 12_000_000, 1)).toThrow(RangeError);
  });

  it("entradas que no valen: error", () => {
    expect(() => frenchPayment(1.5, 30_000, 12)).toThrow(RangeError);
    expect(() => frenchPayment(100, 0.5, 12)).toThrow(RangeError);
    expect(() => frenchPayment(100, 30_000, 0)).toThrow(RangeError);
    expect(() => frenchPayment(100, 30_000, 12.5)).toThrow(RangeError);
    expect(() => frenchPayment(-1, 30_000, 12)).toThrow(RangeError);
  });
});

describe("buildSchedule: el cuadro", () => {
  it("cuadro A fila a fila (con interés y periodo de ajuste) y cierra a 0", () => {
    const rows = buildSchedule(TERMS_A);
    expect(rows).toEqual(ROWS_A);
    expect(rows.at(-1)?.pendingCents).toBe(0);
    expect(sum(rows, "principalCents")).toBe(TERMS_A.principalCents);
    expect(sum(rows, "paymentCents")).toBe(
      sum(rows, "principalCents") + sum(rows, "interestCents"),
    );
  });

  it("cuadro B fila a fila (sin interés, última ajustada) y cierra a 0", () => {
    const rows = buildSchedule(TERMS_B);
    expect(rows).toEqual(ROWS_B);
    expect(rows.at(-1)?.pendingCents).toBe(0);
    expect(sum(rows, "interestCents")).toBe(0);
  });

  it("firma después de la primera cuota: error", () => {
    expect(() => buildSchedule({ ...TERMS_A, signedOn: "2026-03-01" })).toThrow(RangeError);
  });

  it("SEPARATE: la primera cuota lleva un mes normal y los intereses iniciales salen aparte", () => {
    const terms: LoanTerms = { ...TERMS_A, adjustment: "SEPARATE" };
    const rows = buildSchedule(terms);
    expect(rows[0]).toMatchObject({
      n: 1,
      interestCents: 3000,
      principalCents: 48_577,
      pendingCents: 1_151_423,
    });
    expect(rows.at(-1)?.pendingCents).toBe(0);
    expect(initialInterestCents(terms)).toBe(5030);
  });

  it("NONE con 30/360: un mes normal en la primera cuota, sin intereses iniciales", () => {
    const terms: LoanTerms = { ...TERMS_A, adjustment: "NONE" };
    expect(buildSchedule(terms)[0]?.interestCents).toBe(3000);
    expect(initialInterestCents(terms)).toBe(0);
    expect(initialInterestCents(TERMS_A)).toBe(0);
  });

  it("base natural/365: cada periodo cuenta sus días reales", () => {
    const terms: LoanTerms = {
      ...TERMS_A,
      dayCount: "ACT_365",
      adjustment: "NONE",
      businessDay: "NONE",
      termMonths: 3,
      principalCents: 1_000_000,
    };
    const rows = buildSchedule(terms);
    // enero: 31 días desde el 31 dic → 1.000.000 × 3 % × 31 / 365 = 2.547,95 → 2.548
    expect(rows[0]?.interestCents).toBe(2548);
    // febrero: 28 días sobre lo que quede
    const p1 = rows[0]?.pendingCents ?? 0;
    expect(rows[1]?.interestCents).toBe(Math.round((p1 * 3 * 28) / 36_500));
    expect(rows.at(-1)?.pendingCents).toBe(0);
  });

  it("si la cuota no cubre los intereses (periodo de ajuste enorme), paga al menos los intereses", () => {
    const terms: LoanTerms = {
      ...TERMS_A,
      signedOn: "2021-01-01",
      termMonths: 2,
      principalCents: 100_000,
      rateE6: 900_000,
    };
    const rows = buildSchedule(terms);
    expect(rows[0]).toMatchObject({
      paymentCents: rows[0]?.interestCents,
      principalCents: 0,
      pendingCents: 100_000,
    });
    expect(rows.at(-1)?.pendingCents).toBe(0);
  });

  it("RATE_CHANGE desde la cuota 7 al 2 %: lo anterior no cambia, cuota nueva, mismo final", () => {
    const rows = buildSchedule(TERMS_A, [
      { kind: "RATE_CHANGE", fromInstallment: 7, rateE6: 20_000 },
    ]);
    expect(rows.slice(0, 6)).toEqual(ROWS_A.slice(0, 6));
    expect(rows[6]).toMatchObject({
      n: 7,
      paymentCents: 51_290,
      interestCents: 1515,
      principalCents: 49_775,
      pendingCents: 858_992,
    });
    expect(rows).toHaveLength(24);
    expect(rows.at(-1)).toMatchObject({
      n: 24,
      paymentCents: 51_295,
      interestCents: 85,
      pendingCents: 0,
    });
    expect(sum(rows.slice(6), "interestCents")).toBe(14_458);
  });

  it("PREPAYMENT con REDUCE_TERM: misma cuota, acaba antes", () => {
    const rows = buildSchedule(TERMS_A, [prepay("2026-12-31", 100_000, "REDUCE_TERM")]);
    expect(rows.slice(0, 12)).toEqual(ROWS_A.slice(0, 12));
    expect(rows[12]).toMatchObject({
      n: 13,
      paymentCents: 51_577,
      interestCents: 1278,
      principalCents: 50_299,
      pendingCents: 460_783,
    });
    expect(rows).toHaveLength(23);
    expect(rows.at(-1)).toMatchObject({
      n: 23,
      paymentCents: 2400,
      interestCents: 6,
      pendingCents: 0,
    });
    expect(sum(rows.slice(12), "interestCents")).toBe(7088);
  });

  it("PREPAYMENT con REDUCE_PAYMENT: mismo final, cuota menor", () => {
    const rows = buildSchedule(TERMS_A, [prepay("2026-12-31", 100_000, "REDUCE_PAYMENT")]);
    expect(rows[12]).toMatchObject({
      n: 13,
      paymentCents: 43_285,
      interestCents: 1278,
      principalCents: 42_007,
      pendingCents: 469_075,
    });
    expect(rows).toHaveLength(24);
    expect(rows.at(-1)).toMatchObject({
      n: 24,
      paymentCents: 43_291,
      interestCents: 108,
      pendingCents: 0,
    });
    expect(sum(rows.slice(12), "interestCents")).toBe(8344);
  });

  it("una amortización el mismo día de una cuota se aplica después de esa cuota", () => {
    const sameDay = buildSchedule(TERMS_A, [prepay("2026-12-31", 100_000, "REDUCE_TERM")]);
    const dayBefore = buildSchedule(TERMS_A, [prepay("2026-12-30", 100_000, "REDUCE_TERM")]);
    expect(sameDay[11]).toEqual(ROWS_A[11]);
    // un día antes: la amortización entra en el periodo de la cuota 12 y esos intereses bajan
    expect(dayBefore[11]?.interestCents).toBeLessThan(ROWS_A[11]?.interestCents ?? 0);
  });

  it("una amortización antes de la primera cuota rebaja el capital desde el principio", () => {
    const rows = buildSchedule(TERMS_B, [prepay("2026-01-20", 20_000, "REDUCE_PAYMENT")]);
    expect(rows[0]?.paymentCents).toBe(6667);
    expect(sum(rows, "principalCents")).toBe(80_000);
  });

  it("una amortización mayor o igual que lo pendiente deja el préstamo pagado: no hay más filas", () => {
    const rows = buildSchedule(TERMS_B, [prepay("2026-05-10", 999_999, "REDUCE_TERM")]);
    expect(rows).toHaveLength(4);
    expect(rows.at(-1)?.pendingCents).toBe(66_664);
    const exact = buildSchedule(TERMS_B, [prepay("2026-05-10", 66_664, "REDUCE_PAYMENT")]);
    expect(exact).toHaveLength(4);
  });

  it("una amortización posterior a la última cuota no cambia nada", () => {
    expect(buildSchedule(TERMS_B, [prepay("2030-01-01", 5_000, "REDUCE_TERM")])).toEqual(ROWS_B);
  });

  it("BALANCE_SET: el saldo puesto a mano, mismo final y cuota nueva", () => {
    const rows = buildSchedule(TERMS_A, [
      { kind: "BALANCE_SET", on: "2026-06-15", pendingCents: 900_000 },
    ]);
    expect(rows.slice(0, 5)).toEqual(ROWS_A.slice(0, 5));
    expect(rows[5]).toMatchObject({
      n: 6,
      paymentCents: 48_562,
      interestCents: 2250,
      principalCents: 46_312,
      pendingCents: 853_688,
    });
    expect(rows).toHaveLength(24);
    expect(rows.at(-1)).toMatchObject({
      n: 24,
      paymentCents: 48_550,
      interestCents: 121,
      pendingCents: 0,
    });
  });

  it("BALANCE_SET a 0: el préstamo se da por pagado", () => {
    const rows = buildSchedule(TERMS_B, [
      { kind: "BALANCE_SET", on: "2026-04-20", pendingCents: 0 },
    ]);
    expect(rows).toHaveLength(3);
  });

  it("varios eventos a la vez se aplican por fecha", () => {
    const rows = buildSchedule(TERMS_A, [
      prepay("2027-03-31", 50_000, "REDUCE_TERM"),
      prepay("2026-12-31", 100_000, "REDUCE_TERM"),
      { kind: "RATE_CHANGE", fromInstallment: 7, rateE6: 20_000 },
    ]);
    expect(rows.at(-1)?.pendingCents).toBe(0);
    expect(rows.length).toBeLessThan(23);
  });

  it("dos eventos con la misma fecha se aplican en el orden en que llegan", () => {
    const a = buildSchedule(TERMS_B, [
      prepay("2026-05-10", 10_000, "REDUCE_TERM"),
      { kind: "BALANCE_SET", on: "2026-05-10", pendingCents: 30_000 },
    ]);
    const b = buildSchedule(TERMS_B, [
      { kind: "BALANCE_SET", on: "2026-05-10", pendingCents: 30_000 },
      prepay("2026-05-10", 10_000, "REDUCE_TERM"),
    ]);
    // a: amortiza 100 € (acorta el plazo a 7 cuotas) y luego pone 300 € a mano: cuota ⌈30.000 / 7⌉ = 4.286
    expect(a[4]?.pendingCents).toBe(25_714);
    // b: pone 300 € a mano (cuota ⌈30.000 / 8⌉ = 3.750) y luego amortiza 100 € con la misma cuota
    expect(b[4]?.pendingCents).toBe(16_250);
  });

  it("RATE_CHANGE después de una amortización que acorta el plazo: usa el final nuevo", () => {
    const rows = buildSchedule(TERMS_A, [
      prepay("2026-12-31", 100_000, "REDUCE_TERM"),
      { kind: "RATE_CHANGE", fromInstallment: 15, rateE6: 20_000 },
    ]);
    expect(rows[13]).toMatchObject({ n: 14, pendingCents: 410_358 });
    expect(rows[14]).toMatchObject({
      n: 15,
      paymentCents: 45_976,
      interestCents: 684,
      principalCents: 45_292,
      pendingCents: 365_066,
    });
    expect(rows).toHaveLength(23);
    expect(rows.at(-1)).toMatchObject({
      n: 23,
      paymentCents: 45_977,
      interestCents: 77,
      pendingCents: 0,
    });
  });

  it("un saldo puesto después de acabar un cuadro acortado reabre el cuadro hasta el final del contrato", () => {
    const rows = buildSchedule(TERMS_B, [
      prepay("2026-02-10", 50_000, "REDUCE_TERM"),
      { kind: "BALANCE_SET", on: "2026-07-20", pendingCents: 30_000 },
    ]);
    // el cuadro acortado acaba en la cuota 6 (5 × 8.334 + 8.330); el saldo puesto lo reabre
    expect(rows[5]?.n).toBe(6);
    expect(rows.at(-1)).toMatchObject({ n: 12, pendingCents: 0 });
    expect(rows[6]?.paymentCents).toBe(Math.ceil(30_000 / 6));
  });

  it("un saldo puesto mayor que el calculado sube la cuota y mantiene el final", () => {
    const rows = buildSchedule(TERMS_B, [
      { kind: "BALANCE_SET", on: "2026-04-20", pendingCents: 90_000 },
    ]);
    expect(rows).toHaveLength(12);
    expect(rows[3]?.paymentCents).toBe(Math.ceil(90_000 / 9));
    expect(rows.at(-1)?.pendingCents).toBe(0);
  });
});

describe("pendingOn", () => {
  it("antes de la primera cuota, entre cuotas y tras el final", () => {
    expect(pendingOn(ROWS_B, "2026-01-01")).toBe(100_000);
    expect(pendingOn(ROWS_B, "2026-02-05")).toBe(91_666);
    expect(pendingOn(ROWS_B, "2026-02-04")).toBe(100_000);
    expect(pendingOn(ROWS_B, "2026-02-20")).toBe(91_666);
    expect(pendingOn(ROWS_B, "2027-01-05")).toBe(0);
    expect(pendingOn(ROWS_B, "2030-01-01")).toBe(0);
  });

  it("sin filas: 0", () => {
    expect(pendingOn([], "2026-01-01")).toBe(0);
  });
});

describe("prepaymentFee: la comisión por tramos", () => {
  const years: FeeTier[] = [
    { pctE6: 5_000, basis: "YEARS_SINCE_SIGNING", fromMonths: 0, toMonths: 60, isMax: true },
    { pctE6: 2_500, basis: "YEARS_SINCE_SIGNING", fromMonths: 60, toMonths: null, isMax: true },
  ];
  const left: FeeTier[] = [
    { pctE6: 10_000, basis: "TIME_REMAINING", fromMonths: 12, toMonths: null, isMax: true },
    { pctE6: 5_000, basis: "TIME_REMAINING", fromMonths: 0, toMonths: 12, isMax: false },
  ];
  const ctx = { signedOn: "2025-12-10", on: "2026-12-31", endsOn: "2027-12-31" };

  it("por años desde la firma: primer tramo (12 meses desde la firma)", () => {
    expect(prepaymentFee(years, 100_000, ctx)).toEqual({ feeCents: 500, isMax: true });
  });

  it("en el borde: 59 meses y 29 días cuenta como tramo 1; 60 meses justos, como tramo 2", () => {
    expect(prepaymentFee(years, 100_000, { ...ctx, on: "2030-12-09" }).feeCents).toBe(500);
    expect(prepaymentFee(years, 100_000, { ...ctx, on: "2030-12-10" }).feeCents).toBe(250);
    expect(prepaymentFee(years, 100_000, { ...ctx, on: "2040-01-01" }).feeCents).toBe(250);
  });

  it("por tiempo que queda: más de un año o menos", () => {
    expect(prepaymentFee(left, 100_000, ctx)).toEqual({ feeCents: 1000, isMax: true });
    expect(prepaymentFee(left, 100_000, { ...ctx, endsOn: "2027-06-30" })).toEqual({
      feeCents: 500,
      isMax: false,
    });
  });

  it("sin tramos o sin ningún tramo que case: 0 €", () => {
    expect(prepaymentFee([], 100_000, ctx)).toEqual({ feeCents: 0, isMax: false });
    expect(prepaymentFee(left.slice(0, 1), 100_000, { ...ctx, endsOn: "2027-01-31" })).toEqual({
      feeCents: 0,
      isMax: false,
    });
  });

  it("redondea a la mitad hacia arriba (0,25 % de 1,98 € = 0,495 → 0; de 2,00 € = 0,5 → 1)", () => {
    expect(prepaymentFee(years.slice(1), 198, { ...ctx, on: "2031-01-01" }).feeCents).toBe(0);
    expect(prepaymentFee(years.slice(1), 200, { ...ctx, on: "2031-01-01" }).feeCents).toBe(1);
  });

  it("antes de la firma cuenta 0 meses", () => {
    expect(prepaymentFee(years, 100_000, { ...ctx, on: "2025-01-01" }).feeCents).toBe(500);
  });
});

describe("simulatePrepayment: ¿y si amortizo?", () => {
  const tiers: FeeTier[] = [
    { pctE6: 5_000, basis: "YEARS_SINCE_SIGNING", fromMonths: 0, toMonths: 60, isMax: true },
  ];

  it("bajar la cuota: misma fecha de fin, cuota menor, intereses ahorrados", () => {
    const r = simulatePrepayment(
      TERMS_A,
      [],
      { amountCents: 100_000, on: "2026-12-31", mode: "REDUCE_PAYMENT" },
      tiers,
    );
    expect(r.before).toEqual({
      paymentCents: 51_577,
      endsOn: "2027-12-31",
      interestLeftCents: 10_004,
    });
    expect(r.after).toEqual({
      paymentCents: 43_285,
      endsOn: "2027-12-31",
      interestLeftCents: 8344,
    });
    expect(r.savedInterestCents).toBe(1660);
    expect(r.installmentsSaved).toBe(0);
    expect(r).toMatchObject({ feeCents: 500, feeIsMax: true, paysOff: false });
  });

  it("acortar el plazo: misma cuota, una cuota menos, fecha de fin nueva", () => {
    const r = simulatePrepayment(
      TERMS_A,
      [],
      { amountCents: 100_000, on: "2026-12-31", mode: "REDUCE_TERM" },
      tiers,
    );
    expect(r.after).toEqual({
      paymentCents: 51_577,
      endsOn: "2027-11-30",
      interestLeftCents: 7088,
    });
    expect(r.savedInterestCents).toBe(2916);
    expect(r.installmentsSaved).toBe(1);
  });

  it("importe 0: sin resultado, ni comisión", () => {
    const r = simulatePrepayment(
      TERMS_A,
      [],
      { amountCents: 0, on: "2026-12-31", mode: "REDUCE_TERM" },
      tiers,
    );
    expect(r).toMatchObject({
      after: null,
      savedInterestCents: 0,
      installmentsSaved: 0,
      feeCents: 0,
      feeIsMax: false,
      paysOff: false,
    });
    expect(r.before.paymentCents).toBe(51_577);
  });

  it("importe igual o mayor que lo pendiente: queda pagado", () => {
    for (const amountCents of [611_082, 9_999_999]) {
      const r = simulatePrepayment(
        TERMS_A,
        [],
        { amountCents, on: "2026-12-31", mode: "REDUCE_TERM" },
        tiers,
      );
      expect(r.paysOff).toBe(true);
      expect(r.after).toBeNull();
      expect(r.savedInterestCents).toBe(10_004);
      expect(r.installmentsSaved).toBe(12);
    }
  });

  it("préstamo sin interés: no ahorra intereses y la comisión es 0 con sus tramos a 0", () => {
    const r = simulatePrepayment(
      TERMS_B,
      [],
      { amountCents: 20_000, on: "2026-05-10", mode: "REDUCE_TERM" },
      [{ pctE6: 0, basis: "YEARS_SINCE_SIGNING", fromMonths: 0, toMonths: null, isMax: false }],
    );
    expect(r.savedInterestCents).toBe(0);
    expect(r.installmentsSaved).toBe(2);
    expect(r.feeCents).toBe(0);
    expect(r.after?.endsOn).toBe("2026-11-05");
  });

  it("tiene en cuenta los eventos que ya hay", () => {
    const events: LoanEvent[] = [{ kind: "RATE_CHANGE", fromInstallment: 7, rateE6: 20_000 }];
    const r = simulatePrepayment(
      TERMS_A,
      events,
      { amountCents: 100_000, on: "2026-12-31", mode: "REDUCE_PAYMENT" },
      [],
    );
    expect(r.before.paymentCents).toBe(51_290);
    expect(r.feeCents).toBe(0);
  });

  it("si los eventos ya lo pagaron todo antes de la primera cuota, no hay cuadro", () => {
    const events: LoanEvent[] = [prepay("2026-01-10", 999_999, "REDUCE_TERM")];
    const r = simulatePrepayment(
      TERMS_B,
      events,
      { amountCents: 1_000, on: "2026-02-01", mode: "REDUCE_TERM" },
      [],
    );
    expect(r.before).toEqual({ paymentCents: 0, endsOn: "2026-02-01", interestLeftCents: 0 });
    expect(r.paysOff).toBe(true);
  });

  it("después del final: no hay nada que amortizar", () => {
    const r = simulatePrepayment(
      TERMS_B,
      [],
      { amountCents: 5_000, on: "2030-01-01", mode: "REDUCE_TERM" },
      [],
    );
    expect(r.paysOff).toBe(true);
    expect(r.before).toEqual({ paymentCents: 0, endsOn: "2027-01-05", interestLeftCents: 0 });
    expect(r.installmentsSaved).toBe(0);
  });
});

describe("matchInstallment y splitPayment", () => {
  const none = new Set<number>();

  it("la cuota que toca, el día de su vencimiento", () => {
    expect(matchInstallment(ROWS_A, none, { date: "2026-01-30", amountCents: 51_577 })).toEqual({
      n: 1,
      diffCents: 0,
    });
  });

  it("tolerancia de 10 céntimos: sí con 10 de más o de menos, no con 11", () => {
    expect(LOAN_PAYMENT_TOLERANCE_CENTS).toBe(10);
    expect(matchInstallment(ROWS_A, none, { date: "2026-01-30", amountCents: 51_587 })).toEqual({
      n: 1,
      diffCents: 10,
    });
    expect(matchInstallment(ROWS_A, none, { date: "2026-01-30", amountCents: 51_567 })).toEqual({
      n: 1,
      diffCents: -10,
    });
    expect(matchInstallment(ROWS_A, none, { date: "2026-01-30", amountCents: 51_588 })).toEqual({
      n: null,
      reason: "AMOUNT",
    });
    expect(matchInstallment(ROWS_A, none, { date: "2026-01-30", amountCents: 51_566 })).toEqual({
      n: null,
      reason: "AMOUNT",
    });
  });

  it("tolerancia a medida", () => {
    expect(matchInstallment(ROWS_A, none, { date: "2026-01-30", amountCents: 51_600 }, 25)).toEqual(
      { n: 1, diffCents: 23 },
    );
  });

  it("ventana de fechas: de 5 días antes a 10 después, ambos incluidos", () => {
    expect(matchInstallment(ROWS_A, none, { date: "2026-01-25", amountCents: 51_577 }).n).toBe(1);
    expect(matchInstallment(ROWS_A, none, { date: "2026-01-24", amountCents: 51_577 })).toEqual({
      n: null,
      reason: "DATE",
    });
    expect(matchInstallment(ROWS_A, none, { date: "2026-02-09", amountCents: 51_577 }).n).toBe(1);
    expect(matchInstallment(ROWS_A, none, { date: "2026-02-10", amountCents: 51_577 })).toEqual({
      n: null,
      reason: "DATE",
    });
  });

  it("un segundo cargo de la misma cuota ya no casa", () => {
    expect(
      matchInstallment(ROWS_A, new Set([1]), { date: "2026-01-30", amountCents: 51_577 }),
    ).toEqual({ n: null, reason: "DATE" });
  });

  it("casa con la siguiente si la primera ya está pagada", () => {
    expect(
      matchInstallment(ROWS_A, new Set([1]), { date: "2026-02-27", amountCents: 51_577 }).n,
    ).toBe(2);
  });

  it("todas pagadas", () => {
    expect(
      matchInstallment(ROWS_B, new Set(ROWS_B.map((r) => r.n)), {
        date: "2026-02-05",
        amountCents: 8_334,
      }),
    ).toEqual({ n: null, reason: "ALL_PAID" });
    expect(matchInstallment([], none, { date: "2026-02-05", amountCents: 8_334 })).toEqual({
      n: null,
      reason: "ALL_PAID",
    });
  });

  it("splitPayment: los intereses salen del cuadro y el capital es el pago real menos esos intereses", () => {
    const row = ROWS_A[0] as ScheduleRow;
    expect(splitPayment(row, 51_577)).toEqual({ principalCents: 46_547, interestCents: 5030 });
    expect(splitPayment(row, 51_587)).toEqual({ principalCents: 46_557, interestCents: 5030 });
    expect(splitPayment(row, 4_000)).toEqual({ principalCents: -1030, interestCents: 5030 });
  });
});
