import { describe, expect, it } from "vitest";
import {
  BillDetail,
  BillPeriod,
  BillProposal,
  BillRow,
  BillStatus,
  BillsMonth,
  CreateBillRequest,
  DismissProposalRequest,
  FreeUntilPayday,
  MergeBillRequest,
  PanelBills,
  PatchBillRequest,
  Payday,
  PaydayRequest,
  PriceChange,
} from "./bill";

const ROW = {
  id: "b1",
  kind: "BILL",
  name: "Teléfono",
  accountId: "bbva",
  period: "MONTHLY",
  status: "PENDING",
  dueOn: "2026-11-26",
  expectedCents: 3_990,
  variable: false,
  minCents: null,
  maxCents: null,
  paidOn: null,
  paidCents: null,
  entryIds: [],
  doubleCharged: false,
  change: null,
  sharePct: null,
  loanId: null,
  daysLate: 0,
} as const;

const PAYDAY = {
  key: "EMPRESA",
  name: "Nómina",
  on: "2026-12-04",
  rule: "DAY",
  estimated: true,
  late: false,
  chosen: false,
} as const;

describe("bill: tipos de recibos", () => {
  it("los enums de la spec", () => {
    expect(BillPeriod.options).toEqual([
      "MONTHLY",
      "BIMONTHLY",
      "QUARTERLY",
      "SEMIANNUAL",
      "ANNUAL",
    ]);
    expect(BillStatus.options).toEqual(["PAID", "PENDING", "LATE", "STOPPED", "NOT_THIS_MONTH"]);
  });

  it("BillRow: importes enteros positivos y porcentaje de 1 a 100", () => {
    expect(BillRow.safeParse(ROW).success).toBe(true);
    expect(BillRow.safeParse({ ...ROW, expectedCents: 39.9 }).success).toBe(false);
    expect(BillRow.safeParse({ ...ROW, expectedCents: 0 }).success).toBe(false);
    expect(BillRow.safeParse({ ...ROW, kind: "LOAN", sharePct: 50, loanId: "p1" }).success).toBe(
      true,
    );
    expect(BillRow.safeParse({ ...ROW, sharePct: 101 }).success).toBe(false);
    expect(BillRow.safeParse({ ...ROW, dueOn: "26/11/2026" }).success).toBe(false);
  });

  it("PriceChange y Payday", () => {
    const change = { on: "2026-10-03", fromCents: 3_990, toCents: 4_290, direction: "UP" };
    expect(PriceChange.safeParse(change).success).toBe(true);
    expect(PriceChange.safeParse({ ...change, direction: "SAME" }).success).toBe(false);
    expect(Payday.safeParse(PAYDAY).success).toBe(true);
    expect(Payday.safeParse({ ...PAYDAY, estimated: false }).success).toBe(false);
    expect(Payday.safeParse({ ...PAYDAY, rule: "WEEKLY" }).success).toBe(false);
  });

  it("BillProposal: al menos 3 cargos y no admite la cuota de préstamo", () => {
    const charge = (n: number) => ({ entryId: `e${n}`, date: `2026-0${n}-03`, amountCents: 1_999 });
    const base = {
      key: "GIMNASIO",
      bandCents: 1_999,
      name: "Gimnasio",
      accountId: "bbva",
      kind: "BILL",
      period: "MONTHLY",
      amountCents: 1_999,
      variable: false,
      minCents: 1_999,
      maxCents: 1_999,
      anchorOn: "2026-03-03",
      charges: [charge(1), charge(2), charge(3)],
    };
    expect(BillProposal.safeParse(base).success).toBe(true);
    expect(BillProposal.safeParse({ ...base, charges: [charge(1), charge(2)] }).success).toBe(
      false,
    );
    expect(BillProposal.safeParse({ ...base, kind: "LOAN" }).success).toBe(false);
    expect(BillProposal.safeParse({ ...base, bandCents: -1 }).success).toBe(false);
  });

  it("BillsMonth: mes AAAA-MM y totales sin negativos", () => {
    const month = {
      month: "2026-11",
      today: "2026-11-15",
      dataAt: "2026-11-15T07:02:00.000Z",
      bills: [ROW],
      loans: [],
      own: [],
      totals: {
        bills: { paidCents: 0, leftCents: 3_990 },
        all: { paidCents: 0, leftCents: 3_990 },
      },
      upcoming: [],
      proposalsCount: 0,
      payday: PAYDAY,
      free: null,
      historyMonths: 16,
    };
    expect(BillsMonth.safeParse(month).success).toBe(true);
    expect(BillsMonth.safeParse({ ...month, month: "2026-1" }).success).toBe(false);
    expect(BillsMonth.safeParse({ ...month, dataAt: null, payday: null }).success).toBe(true);
    expect(
      BillsMonth.safeParse({
        ...month,
        totals: { ...month.totals, bills: { paidCents: -1, leftCents: 0 } },
      }).success,
    ).toBe(false);
  });

  it("FreeUntilPayday: puede ser negativo", () => {
    const free = {
      accountId: "bbva",
      balanceCents: 100_000,
      billsCents: 30_000,
      loansCents: 90_000,
      ownCents: 0,
      freeCents: -20_000,
      count: 4,
      until: "2026-12-04",
    };
    expect(FreeUntilPayday.safeParse(free).success).toBe(true);
    expect(FreeUntilPayday.safeParse({ ...free, billsCents: -1 }).success).toBe(false);
  });

  it("BillDetail añade los cargos, los cambios y la media", () => {
    const detail = {
      ...ROW,
      charges: [{ entryId: "e1", date: "2026-10-26", amountCents: 3_990, linked: true }],
      changes: [],
      averageCents: 3_990,
      keys: ["TELEFONO"],
      origin: "DETECTED",
    };
    expect(BillDetail.safeParse(detail).success).toBe(true);
    expect(BillDetail.safeParse({ ...detail, origin: "AUTO" }).success).toBe(false);
  });

  it("peticiones: añadir desde propuesta o desde movimiento, editar, unir, descartar, nómina", () => {
    expect(CreateBillRequest.safeParse({ proposal: { key: "X", bandCents: 0 } }).success).toBe(
      true,
    );
    expect(CreateBillRequest.safeParse({ entryId: "e1", period: "ANNUAL" }).success).toBe(true);
    expect(CreateBillRequest.safeParse({ entryId: "e1" }).success).toBe(false);
    expect(PatchBillRequest.safeParse({}).success).toBe(true);
    expect(PatchBillRequest.safeParse({ name: "" }).success).toBe(false);
    expect(PatchBillRequest.safeParse({ name: "x".repeat(81) }).success).toBe(false);
    expect(PatchBillRequest.safeParse({ paused: true, period: "QUARTERLY" }).success).toBe(true);
    expect(MergeBillRequest.safeParse({ otherId: "b2" }).success).toBe(true);
    expect(DismissProposalRequest.safeParse({ key: "X", bandCents: 5 }).success).toBe(true);
    expect(PaydayRequest.safeParse({ key: "" }).success).toBe(false);
  });

  it("PanelBills: libre y nómina pueden faltar", () => {
    const panel = {
      month: "2026-11",
      paidCents: 0,
      leftCents: 100,
      freeCents: null,
      paydayOn: null,
    };
    expect(PanelBills.safeParse(panel).success).toBe(true);
    expect(PanelBills.safeParse({ ...panel, freeCents: -50, paydayOn: "2026-12-04" }).success).toBe(
      true,
    );
  });
});
