import { describe, expect, it } from "vitest";
import {
  Adjustment,
  BalanceSetRequest,
  BusinessDay,
  DayCount,
  DueRule,
  FeeTier,
  LoanCompensation,
  LoanDetail,
  LoanEvent,
  LoanInput,
  LoanPreview,
  LoanSummary,
  LoanTerms,
  NetWorthItem,
  PutTransferRule,
  RateChangeRequest,
  RateChangeResult,
  RateE6,
  ResolveLoanItem,
  ScheduleRow,
  SetSecuresHome,
  SimulateRequest,
  SimulateResult,
  TransferRule,
  TransferRulesResponse,
  Valuation,
  ValuationInfo,
  ValuationTarget,
} from "./loan";

const TERMS = {
  principalCents: 1_200_000,
  signedOn: "2025-12-10",
  firstDueOn: "2026-01-31",
  termMonths: 24,
  rateE6: 30_000,
  dueRule: "EOM",
  dueDay: null,
  businessDay: "PREVIOUS",
  dayCount: "30_360",
  adjustment: "WITH_FIRST",
} as const;

describe("loan: tipos de los préstamos", () => {
  it("RateE6: entero no negativo (0 % vale)", () => {
    expect(RateE6.parse(0)).toBe(0);
    expect(RateE6.parse(23_500)).toBe(23_500);
    expect(RateE6.safeParse(-1).success).toBe(false);
    expect(RateE6.safeParse(2.35).success).toBe(false);
  });

  it("los enums de la spec", () => {
    expect(DueRule.options).toEqual(["EOM", "DAY"]);
    expect(BusinessDay.options).toEqual(["PREVIOUS", "NONE"]);
    expect(DayCount.options).toEqual(["30_360", "ACT_365"]);
    expect(Adjustment.options).toEqual(["NONE", "WITH_FIRST", "SEPARATE"]);
  });

  it("FeeTier: porcentaje entero, base y tramo con o sin tope", () => {
    const ok = {
      pctE6: 5_000,
      basis: "YEARS_SINCE_SIGNING",
      fromMonths: 0,
      toMonths: 60,
      isMax: true,
    };
    expect(FeeTier.parse(ok)).toEqual(ok);
    expect(FeeTier.parse({ ...ok, toMonths: null }).toMonths).toBeNull();
    expect(FeeTier.safeParse({ ...ok, basis: "OTRA" }).success).toBe(false);
    expect(FeeTier.safeParse({ ...ok, pctE6: 0.5 }).success).toBe(false);
  });

  it("FeeTier: el tramo acaba después de empezar", () => {
    const tier = { pctE6: 1, basis: "TIME_REMAINING", fromMonths: 12, isMax: false };
    expect(FeeTier.safeParse({ ...tier, toMonths: 12 }).success).toBe(false);
    expect(FeeTier.safeParse({ ...tier, toMonths: 6 }).success).toBe(false);
    expect(FeeTier.safeParse({ ...tier, toMonths: 13 }).success).toBe(true);
  });

  it("LoanTerms: plazo entre 1 y 480 y capital positivo", () => {
    expect(LoanTerms.parse(TERMS)).toEqual(TERMS);
    expect(LoanTerms.safeParse({ ...TERMS, termMonths: 0 }).success).toBe(false);
    expect(LoanTerms.safeParse({ ...TERMS, termMonths: 481 }).success).toBe(false);
    expect(LoanTerms.safeParse({ ...TERMS, principalCents: 0 }).success).toBe(false);
    expect(LoanTerms.safeParse({ ...TERMS, signedOn: "10/12/2025" }).success).toBe(false);
  });

  it("LoanTerms: con cobro en un día fijo hay que decir el día", () => {
    expect(LoanTerms.safeParse({ ...TERMS, dueRule: "DAY", dueDay: null }).success).toBe(false);
    expect(LoanTerms.safeParse({ ...TERMS, dueRule: "DAY", dueDay: 5 }).success).toBe(true);
    expect(LoanTerms.safeParse({ ...TERMS, dueRule: "DAY", dueDay: 32 }).success).toBe(false);
  });

  it("LoanEvent: los tres tipos y nada más", () => {
    expect(LoanEvent.parse({ kind: "RATE_CHANGE", fromInstallment: 7, rateE6: 21_000 }).kind).toBe(
      "RATE_CHANGE",
    );
    expect(
      LoanEvent.parse({
        kind: "PREPAYMENT",
        on: "2026-12-31",
        amountCents: 1_000_000,
        mode: "REDUCE_TERM",
      }).kind,
    ).toBe("PREPAYMENT");
    expect(LoanEvent.parse({ kind: "BALANCE_SET", on: "2026-11-30", pendingCents: 0 }).kind).toBe(
      "BALANCE_SET",
    );
    expect(LoanEvent.safeParse({ kind: "OTRO" }).success).toBe(false);
    expect(
      LoanEvent.safeParse({
        kind: "PREPAYMENT",
        on: "2026-12-31",
        amountCents: 0,
        mode: "REDUCE_TERM",
      }).success,
    ).toBe(false);
    expect(
      LoanEvent.safeParse({ kind: "RATE_CHANGE", fromInstallment: 0, rateE6: 1 }).success,
    ).toBe(false);
  });

  it("ScheduleRow: céntimos enteros y fecha ISO", () => {
    const row = {
      n: 1,
      dueOn: "2026-01-30",
      paymentCents: 51_577,
      principalCents: 46_547,
      interestCents: 5_030,
      pendingCents: 1_153_453,
    };
    expect(ScheduleRow.parse(row)).toEqual(row);
    expect(ScheduleRow.safeParse({ ...row, interestCents: 50.3 }).success).toBe(false);
    expect(ScheduleRow.safeParse({ ...row, n: 0 }).success).toBe(false);
  });

  it("SimulateRequest y SimulateResult", () => {
    expect(
      SimulateRequest.parse({ amountCents: 0, on: "2026-12-31", mode: "REDUCE_PAYMENT" })
        .amountCents,
    ).toBe(0);
    expect(
      SimulateRequest.safeParse({ amountCents: -1, on: "2026-12-31", mode: "REDUCE_PAYMENT" })
        .success,
    ).toBe(false);
    const side = { paymentCents: 51_577, endsOn: "2027-12-31", interestLeftCents: 1_000 };
    const res = {
      before: side,
      after: null,
      savedInterestCents: 0,
      installmentsSaved: 0,
      feeCents: 0,
      feeIsMax: false,
      paysOff: false,
    };
    expect(SimulateResult.parse(res)).toEqual(res);
    expect(SimulateResult.parse({ ...res, after: side }).after).toEqual(side);
  });
});

describe("loan: alta, ficha y ajustes", () => {
  const input = {
    name: "Reforma",
    lender: "Un banco",
    payAccountId: "cuenta-1",
    conceptPattern: "prestamo 001",
    terms: TERMS,
    statedPending: { on: "2026-11-30", cents: 900_000 },
  };

  it("LoanInput: mi parte 100 y sin compensación por defecto", () => {
    const parsed = LoanInput.parse(input);
    expect(parsed.sharePct).toBe(100);
    expect(parsed.compensationPattern).toBeNull();
    expect(parsed.feeTiers).toEqual([]);
  });

  it("LoanInput: la compensación pide concepto y nombre juntos", () => {
    const base = { ...input, sharePct: 50 };
    const both = { ...base, compensationPattern: "reforma", compensationName: "Marta" };
    expect(LoanInput.safeParse(both).success).toBe(true);
    expect(LoanInput.safeParse({ ...base, compensationPattern: "reforma" }).success).toBe(false);
    expect(LoanInput.safeParse({ ...base, compensationName: "Marta" }).success).toBe(false);
  });

  it("LoanInput: el saldo no supera el capital ni es anterior a la firma", () => {
    const stated = (on: string, cents: number) => ({ ...input, statedPending: { on, cents } });
    expect(LoanInput.safeParse(stated("2026-11-30", 1_200_001)).success).toBe(false);
    expect(LoanInput.safeParse(stated("2025-12-09", 10)).success).toBe(false);
    expect(LoanInput.safeParse(stated("2026-11-30", 0)).success).toBe(true);
  });

  it("LoanInput: nombre vacío, mi parte fuera de 1-100 y más de 4 tramos no valen", () => {
    expect(LoanInput.safeParse({ ...input, name: "  " }).success).toBe(false);
    expect(LoanInput.safeParse({ ...input, sharePct: 0 }).success).toBe(false);
    expect(LoanInput.safeParse({ ...input, sharePct: 101 }).success).toBe(false);
    const tier = {
      pctE6: 5_000,
      basis: "YEARS_SINCE_SIGNING",
      fromMonths: 0,
      toMonths: null,
      isMax: true,
    };
    const five = [tier, tier, tier, tier, tier];
    expect(LoanInput.safeParse({ ...input, feeTiers: five }).success).toBe(false);
  });

  it("LoanInput admite securesHome y por defecto es falso; SetSecuresHome lo exige", () => {
    expect(LoanInput.parse(input).securesHome).toBe(false);
    expect(LoanInput.parse({ ...input, securesHome: true }).securesHome).toBe(true);
    expect(SetSecuresHome.safeParse({}).success).toBe(false);
    expect(SetSecuresHome.parse({ securesHome: true })).toEqual({ securesHome: true });
  });

  it("LoanSummary y LoanDetail", () => {
    const summary = {
      id: "reforma",
      name: "Reforma",
      lender: "Un banco",
      sharePct: 50,
      pendingCents: 900_000,
      myPendingCents: 450_000,
      paidPct: 25,
      endsOn: "2027-12-31",
      installmentsLeft: 13,
      paymentCents: 51_577,
      rateE6: 30_000,
      closedOn: null,
    };
    // Sin `securesHome` (un servidor o una app anterior) se lee como «no es de la vivienda».
    expect(LoanSummary.parse(summary)).toEqual({ ...summary, securesHome: false });
    expect(LoanSummary.parse({ ...summary, securesHome: true }).securesHome).toBe(true);
    const unset = { ...summary, pendingCents: null, myPendingCents: null, endsOn: null };
    expect(LoanSummary.parse(unset).pendingCents).toBeNull();
    expect(LoanSummary.safeParse({ ...summary, paidPct: 101 }).success).toBe(false);
    const detail = {
      ...summary,
      terms: TERMS,
      feeTiers: [],
      rows: [],
      interestPaidCents: 0,
      interestLeftCents: 0,
    };
    expect(LoanDetail.parse(detail).rows).toEqual([]);
  });

  it("LoanPreview, RateChangeRequest y BalanceSetRequest", () => {
    const preview = {
      computedPendingCents: 1,
      statedPendingCents: 2,
      diffCents: -1,
      matchedPayments: 0,
      toReview: 0,
    };
    expect(LoanPreview.parse(preview).diffCents).toBe(-1);
    expect(RateChangeRequest.parse({ rateE6: 21_000, fromInstallment: 7 }).confirm).toBe(false);
    expect(RateChangeRequest.safeParse({ rateE6: 21_000, fromInstallment: 0 }).success).toBe(false);
    const result = {
      paymentBeforeCents: 1,
      paymentAfterCents: 1,
      rewritesPast: false,
      applied: true,
    };
    expect(RateChangeResult.parse(result).applied).toBe(true);
    expect(BalanceSetRequest.parse({ on: "2026-11-30", pendingCents: 0 }).confirm).toBe(false);
    expect(BalanceSetRequest.safeParse({ on: "2026-11-30", pendingCents: -1 }).success).toBe(false);
  });
});

describe("loan: avisos y ficha (P3)", () => {
  it("ResolveLoanItem: una amortización necesita decir si baja la cuota o acorta el plazo", () => {
    expect(ResolveLoanItem.safeParse({ resolution: "PREPAYMENT" }).success).toBe(false);
    expect(ResolveLoanItem.parse({ resolution: "PREPAYMENT", mode: "REDUCE_TERM" }).mode).toBe(
      "REDUCE_TERM",
    );
    expect(ResolveLoanItem.parse({ resolution: "ACK" }).resolution).toBe("ACK");
    expect(ResolveLoanItem.safeParse({ resolution: "OTRO" }).success).toBe(false);
  });

  it("LoanCompensation: el mes pendiente es YYYY-MM o null", () => {
    const ok = { name: "Marta", monthPending: "2026-01", lastOn: null, lastCents: null };
    expect(LoanCompensation.parse(ok).monthPending).toBe("2026-01");
    expect(LoanCompensation.parse({ ...ok, monthPending: null }).monthPending).toBeNull();
    expect(LoanCompensation.safeParse({ ...ok, monthPending: "enero" }).success).toBe(false);
  });

  it("LoanDetail: las filas llevan su estado y la compensación es opcional", () => {
    const row = {
      n: 1,
      dueOn: "2026-01-30",
      paymentCents: 1,
      principalCents: 1,
      interestCents: 0,
      pendingCents: 0,
    };
    const base = {
      id: "x",
      name: "X",
      lender: "B",
      sharePct: 100,
      pendingCents: 0,
      myPendingCents: 0,
      paidPct: 100,
      endsOn: null,
      installmentsLeft: 0,
      paymentCents: 0,
      rateE6: 0,
      closedOn: null,
      terms: TERMS,
      feeTiers: [],
      interestPaidCents: 0,
      interestLeftCents: 0,
    };
    const parsed = LoanDetail.parse({ ...base, rows: [{ ...row, paid: true, next: false }] });
    expect(parsed.compensation).toBeNull();
    expect(LoanDetail.safeParse({ ...base, rows: [row] }).success).toBe(false);
  });
});

describe("loan: valores a mano y reglas de transferencia (P4)", () => {
  it("ValuationTarget: la vivienda o una cuenta", () => {
    expect(ValuationTarget.parse("home")).toBe("home");
    expect(ValuationTarget.parse("account:bbva-pias")).toBe("account:bbva-pias");
    expect(ValuationTarget.safeParse("account:").success).toBe(false);
    expect(ValuationTarget.safeParse("coche").success).toBe(false);
  });

  it("Valuation: céntimos enteros no negativos y fecha ISO", () => {
    const ok = { target: "home", valueCents: 21_500_000, asOf: "2026-03-14" };
    expect(Valuation.parse(ok)).toEqual(ok);
    expect(Valuation.parse({ ...ok, valueCents: 0 }).valueCents).toBe(0);
    expect(Valuation.safeParse({ ...ok, valueCents: -1 }).success).toBe(false);
    expect(Valuation.safeParse({ ...ok, valueCents: 1.5 }).success).toBe(false);
    expect(Valuation.safeParse({ ...ok, asOf: "14/03/2026" }).success).toBe(false);
  });

  it("ValuationInfo: sin valor es null, con historial", () => {
    const none = { target: "home", valueCents: null, asOf: null, stale: false, history: [] };
    expect(ValuationInfo.parse(none).valueCents).toBeNull();
    const some = {
      ...none,
      valueCents: 5,
      asOf: "2026-11-03",
      history: [{ target: "home", valueCents: 5, asOf: "2026-11-03" }],
    };
    expect(ValuationInfo.parse(some).history).toHaveLength(1);
  });

  it("TransferRule y su respuesta", () => {
    const rule = {
      id: "tr_pias",
      pattern: "cuotas sucesivas",
      toAccountId: "bbva-pias",
      active: true,
    };
    expect(TransferRule.parse(rule)).toEqual(rule);
    expect(TransferRulesResponse.parse({ rules: [rule] }).rules).toHaveLength(1);
    expect(TransferRule.safeParse({ ...rule, pattern: "" }).success).toBe(false);
  });

  it("PutTransferRule: hay que cambiar algo", () => {
    expect(PutTransferRule.safeParse({}).success).toBe(false);
    expect(PutTransferRule.parse({ active: false }).active).toBe(false);
    expect(PutTransferRule.parse({ pattern: "  cuotas  " }).pattern).toBe("cuotas");
    expect(PutTransferRule.safeParse({ pattern: " " }).success).toBe(false);
  });
});

describe("loan: la vivienda y su hipoteca (P9)", () => {
  const home = {
    id: "home",
    kind: "HOME",
    name: "Vivienda",
    valueCents: 20_000_000,
    asOf: "2026-03-14",
    stale: false,
    note: null,
  };

  it("NetWorthItem sin los campos nuevos se lee con sus valores por defecto", () => {
    expect(NetWorthItem.parse(home)).toEqual({
      ...home,
      loanIds: [],
      linkedPendingCents: null,
      ownedCents: null,
      ownedPct: null,
      ownedMissing: null,
      estimatedQuarter: null,
    });
  });

  it("NetWorthItem acota el porcentaje a 0-100 y cierra lo que puede faltar", () => {
    const ok = { ...home, loanIds: ["h"], ownedCents: -5, ownedPct: 0, ownedMissing: null };
    expect(NetWorthItem.parse(ok).ownedCents).toBe(-5);
    expect(NetWorthItem.safeParse({ ...ok, ownedPct: 101 }).success).toBe(false);
    expect(NetWorthItem.safeParse({ ...ok, ownedMissing: "OTRO" }).success).toBe(false);
  });
});
