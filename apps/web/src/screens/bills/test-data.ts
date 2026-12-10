/** Datos inventados de Recibos para los tests de la web (encargo 007, P3). No es código de producción. */
import { BillDetail, BillProposal, BillRow, BillsMonth } from "@finanzas/schema";

export const row = (over: Partial<BillRow> = {}): BillRow =>
  BillRow.parse({
    id: "luz",
    kind: "BILL",
    name: "Luz sur",
    accountId: "banco",
    period: "MONTHLY",
    status: "PENDING",
    dueOn: "2026-11-26",
    expectedCents: 6100,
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
    ...over,
  });

export const paid = (over: Partial<BillRow> = {}) =>
  row({
    id: "gym",
    name: "Gimnasio forma",
    status: "PAID",
    dueOn: "2026-11-01",
    paidOn: "2026-11-01",
    paidCents: 3500,
    expectedCents: 3500,
    ...over,
  });

export const phone = (over: Partial<BillRow> = {}) =>
  row({
    id: "tel",
    name: "Movitel telecom",
    expectedCents: 4290,
    change: { on: "2026-10-26", fromCents: 3990, toCents: 4290, direction: "UP" },
    ...over,
  });

export const free = {
  accountId: "banco",
  balanceCents: 250_000,
  billsCents: 4290,
  loansCents: 0,
  ownCents: 20_000,
  freeCents: 225_710,
  count: 2,
  until: "2026-12-04",
};

export const payday = {
  key: "BETA EMPRESA NOMINA",
  name: "Empresa beta nomina",
  on: "2026-12-04",
  rule: "DAY",
  estimated: true,
  late: false,
  chosen: false,
};

export const month = (over: Record<string, unknown> = {}): BillsMonth => {
  const bills = [
    row({ id: "late", name: "Agua", status: "LATE", dueOn: "2026-11-08", daysLate: 7 }),
    phone(),
    paid(),
  ];
  return BillsMonth.parse({
    month: "2026-11",
    today: "2026-11-15",
    dataAt: "2026-11-15T06:02:00.000Z",
    bills,
    loans: [],
    own: [],
    totals: {
      bills: { paidCents: 3500, leftCents: 4290 + 6100 },
      all: { paidCents: 3500, leftCents: 4290 + 6100 },
    },
    upcoming: [],
    proposalsCount: 2,
    payday,
    free,
    historyMonths: 16,
    ...over,
  });
};

export const proposal = (over: Record<string, unknown> = {}): BillProposal =>
  BillProposal.parse({
    key: "STREAMFLIX",
    bandCents: 999,
    name: "Streamflix",
    accountId: "banco",
    kind: "BILL",
    period: "MONTHLY",
    amountCents: 999,
    variable: false,
    minCents: 999,
    maxCents: 999,
    anchorOn: "2026-11-09",
    charges: ["2026-09-09", "2026-10-09", "2026-11-09"].map((date, i) => ({
      entryId: `e${i}`,
      date,
      amountCents: 999,
    })),
    ...over,
  });

export const detail = (over: Record<string, unknown> = {}): BillDetail =>
  BillDetail.parse({
    ...phone(),
    charges: [
      { entryId: "c3", date: "2026-10-26", amountCents: 4290, linked: true },
      { entryId: "c2", date: "2026-09-26", amountCents: 3990, linked: true },
      { entryId: "c1", date: "2026-08-26", amountCents: 3990, linked: true },
    ],
    changes: [{ on: "2026-10-26", fromCents: 3990, toCents: 4290, direction: "UP" }],
    averageCents: 4090,
    keys: ["MOVITEL TELECOM"],
    origin: "DETECTED",
    ...over,
  });
