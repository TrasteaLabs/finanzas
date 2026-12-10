/**
 * Respuestas inventadas y grandes de la API (encargo 009, H2): sirven para comprobar que cada
 * herramienta del MCP cabe en el tope de tamaño aunque el libro sea enorme. No es código de
 * producción; ninguna cifra ni nombre es real.
 */

export const NOW = "2026-11-02T09:00:00.000Z";

const entry = (i: number, over: Record<string, unknown> = {}) => ({
  id: `je_${i}`,
  type: "WITHDRAWAL",
  status: "POSTED",
  occurredAt: "2026-10-03T10:00:00.000Z",
  effectiveDate: "2026-10-03",
  description: `COMERCIO NUMERO ${i} COMPRA CON TARJETA EN TIENDA DE EJEMPLO`,
  accountId: "a",
  amountCents: -(1_000 + i),
  counterpartAccountId: "sin-categoria-gastos",
  categoryId: null,
  categorySource: null,
  ruleId: null,
  reviewedAt: null,
  ...over,
});

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** `GET /api/review`: 600 movimientos en 300 grupos, 30 transferencias y 40 notificaciones. */
export const bigReview = {
  uncategorized: range(300).map((g) => ({
    merchant: `comercio ${g}`,
    count: 2,
    totalCents: -(2_000 + 2 * g),
    entries: [entry(2 * g - 1), entry(2 * g)],
    proposal: {
      id: `cp_${g}`,
      categoryId: "supermercado",
      confidence: 0.8,
      explanation: "Parece un supermercado por el nombre del comercio y el importe.",
      searches: ["comercio de ejemplo"],
      source: "AI",
    },
  })),
  pending: [],
  transfers: range(30).map((t) => ({
    id: `tc_${t}`,
    status: "PROPOSED",
    amountCents: 10_000 + t,
    businessDaysApart: 1,
    outgoing: entry(1_000 + 2 * t, { amountCents: -(10_000 + t) }),
    incoming: entry(1_001 + 2 * t, { type: "DEPOSIT", amountCents: 10_000 + t, accountId: "b" }),
    createdAt: NOW,
    decidedAt: null,
  })),
  matches: [],
  notifications: range(40).map((k) => ({
    eventId: `ev_${k}`,
    reason: "UNKNOWN_FORMAT",
    packageName: "com.example.bank",
    postedAt: NOW,
    rawText: `Aviso de ejemplo número ${k}: un texto de notificación que el sistema no ha sabido leer.`,
    explanation: "No se reconoce el formato del texto.",
  })),
  fund: [],
  loans: [],
  months: [
    { month: "2026-10", count: 400 },
    { month: "2026-09", count: 260 },
  ],
  aiBudgetReached: false,
};

/** `GET /api/entries`: 200 movimientos y un cursor. */
export const bigEntries = { entries: range(200).map((i) => entry(i)), nextCursor: "c_200" };

const TERMS = {
  principalCents: 15_000_000,
  signedOn: "2020-12-10",
  firstDueOn: "2021-01-31",
  termMonths: 360,
  rateE6: 30_000,
  dueRule: "EOM",
  dueDay: null,
  businessDay: "PREVIOUS",
  dayCount: "30_360",
  adjustment: "WITH_FIRST",
};

const monthEnd = (n: number): string => {
  const index = 2021 * 12 + (n - 1);
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

/** `GET /api/loans/:id`: un préstamo a 30 años, con sus 360 filas (las 70 primeras pagadas). */
export const bigLoan = {
  id: "hipoteca",
  name: "Hipoteca de ejemplo",
  lender: "Banco de ejemplo",
  sharePct: 50,
  pendingCents: 12_000_000,
  myPendingCents: 6_000_000,
  paidPct: 20,
  endsOn: "2050-12-31",
  installmentsLeft: 290,
  paymentCents: 63_000,
  rateE6: 30_000,
  closedOn: null,
  securesHome: true,
  terms: TERMS,
  feeTiers: [
    { pctE6: 5_000, basis: "YEARS_SINCE_SIGNING", fromMonths: 0, toMonths: 60, isMax: true },
  ],
  rows: range(360).map((n) => ({
    n,
    dueOn: monthEnd(n),
    paymentCents: 63_000,
    principalCents: 25_000 + n * 40,
    interestCents: 38_000 - n * 40,
    pendingCents: 15_000_000 - n * 41_000,
    paid: n <= 70,
    next: n === 71,
  })),
  compensation: null,
  interestPaidCents: 2_000_000,
  interestLeftCents: 5_000_000,
};

const { rows: _rows, terms: _terms, feeTiers: _fees, ...bigLoanSummary } = bigLoan;

export { bigLoanSummary };

/** `GET /api/net-worth`: 10 cuentas, el fondo, el PIAS, la vivienda y dos préstamos. */
export const bigNetWorth = {
  netCents: 9_000_000,
  assetsCents: 20_000_000,
  debtsCents: 11_000_000,
  assets: [
    ...range(10).map((i) => ({
      id: `acc_${i}`,
      kind: "ACCOUNTS",
      name: `Cuenta de ejemplo ${i}`,
      valueCents: 100_000 * i,
      asOf: null,
      stale: false,
      note: "Saldo del libro de hoy.",
    })),
    {
      id: "fund",
      kind: "FUND",
      name: "Fondo de ejemplo",
      valueCents: 3_000_000,
      asOf: "2026-10-30",
      stale: false,
      note: null,
    },
    {
      id: "pias",
      kind: "PIAS",
      name: "PIAS de ejemplo",
      valueCents: 2_000_000,
      asOf: "2026-09-30",
      stale: true,
      note: null,
    },
    {
      id: "home",
      kind: "HOME",
      name: "Vivienda de ejemplo",
      valueCents: 18_000_000,
      asOf: "2026-06-30",
      stale: true,
      note: null,
      loanIds: ["hipoteca"],
      linkedPendingCents: 6_000_000,
      ownedCents: 12_000_000,
      ownedPct: 67,
    },
  ],
  loans: [bigLoanSummary, { ...bigLoanSummary, id: "coche", name: "Préstamo de ejemplo" }],
  paidOff: [],
  missingPending: [],
  previousNetCents: 8_900_000,
  dataAt: NOW,
};

/** `GET /api/fund`: el fondo con 50 aportaciones previstas. */
export const bigFund = {
  position: {
    fundId: "fondo",
    isin: "ES0000000000",
    name: "Fondo de ejemplo",
    unitsE6: 123_456_789,
    plannedUnitsE6: 5_000_000,
    contributedCents: 2_500_000,
    plannedCents: 50_000,
    price: { date: "2026-10-30", navE4: 143_854, source: "YAHOO" },
    valueCents: 3_000_000,
    gainCents: 500_000,
    gainBasisPoints: 2_000,
    pendingPriceCount: 0,
    lastStatementDate: "2026-10-30",
  },
  rule: { id: "r1", amountCents: 20_000, weekday: 1, validFrom: "2026-01-05", paused: false },
  planned: range(50).map((i) => ({
    id: `pb_${i}`,
    dueDate: "2026-11-02",
    amountCents: 20_000,
    status: "PLANNED",
    unitsE6: 1_000_000,
  })),
};

/** `GET /api/plan`: la cuenta común con 50 objetivos (nombres de 60 caracteres) y el techo puesto. */
export const bigPlan = {
  shared: {
    accountId: "ahorro",
    name: "Cuenta común de ejemplo",
    balanceCents: 5_000_000,
    savedCents: 1_500_000,
    freeCents: 3_500_000,
    usedCents: 0,
  },
  candidates: [],
  goals: range(50).map((i) => ({
    id: `goal_${i}`,
    name: `Objetivo de ejemplo número ${i} con un nombre largo largo largo`.slice(0, 60),
    targetCents: 100_000 + i,
    savedCents: 30_000,
    dueOn: "2027-07-31",
    pct: 30,
    done: false,
    overdue: false,
    perMonthCents: 7_778,
    leftCents: 70_000 + i,
  })),
  cap: {
    on: true,
    cents: 150_000,
    suggestedCents: 145_000,
    spentCents: 90_000,
    leftCents: 60_000,
    pct: 60,
    state: "OK",
    daysLeft: 12,
    perDayCents: 5_000,
    period: {
      month: "2026-11",
      from: "2026-11-01",
      to: "2026-11-30",
      kind: "CALENDAR",
      late: false,
      expectedOn: null,
      note: null,
    },
  },
};
