import {
  type AlertView,
  BillDetail,
  BillProposal,
  BillRow,
  BillsMonth,
  type PanelAlerts,
  type PlanResponse,
  type WeekSummary,
} from "@finanzas/schema";
import type { PanelResponse } from "@finanzas/schema/api";

/** Datos inventados del panel para los tests del móvil (regla 23: nada real). */
export const entry = (id: string, date: string, description: string, amountCents: number) => ({
  id,
  type: amountCents > 0 ? ("DEPOSIT" as const) : ("WITHDRAWAL" as const),
  status: "POSTED" as const,
  occurredAt: `${date}T10:00:00.000Z`,
  effectiveDate: date,
  description,
  accountId: "bbva",
  amountCents,
  counterpartAccountId: "x",
  categoryId: null,
  categorySource: null,
  ruleId: null,
  reviewedAt: null,
});

const group = (id: string, name: string, totalCents: number, average: number | null) => ({
  categoryId: id,
  name,
  icon: null,
  totalCents,
  averagePrevious3Cents: average,
  isNew: average === null,
  details: [],
});

export function panel(over: Partial<PanelResponse> = {}): PanelResponse {
  return {
    today: "2026-11-07",
    month: "2026-11",
    dataAsOf: "2026-11-07T06:02:00.000Z",
    balance: {
      totalCents: 1688535,
      previousCloseCents: 1765335,
      previousCloseDate: "2026-10-31",
      excludesInvestments: true,
      investmentsPriceDate: null,
    },
    accounts: [
      {
        accountId: "bbva",
        name: "Cuenta inventada",
        balanceCents: 1720775,
        source: "BANK",
        updatedAt: "2026-11-07T06:02:00.000Z",
      },
      {
        accountId: "caja",
        name: "Caja de prueba",
        balanceCents: -32240,
        source: "MANUAL",
        updatedAt: null,
      },
    ],
    history: [
      { month: "2026-10", date: "2026-10-31", closeCents: 1765335 },
      { month: "2026-11", date: "2026-11-07", closeCents: 1688535 },
    ],
    incomeExpense: {
      incomeCents: 100000,
      expenseCents: 176840,
      previous: { month: "2026-10", incomeCents: 210000, expenseCents: 190000 },
    },
    groups: [
      {
        ...group("casa", "Casa", 120000, 100000),
        details: [
          {
            categoryId: "vivienda",
            name: "Vivienda",
            totalCents: 100000,
            averagePrevious3Cents: 90000,
          },
        ],
      },
      group("suscripciones", "Suscripciones", 56840, null),
    ],
    recent: [
      entry("e1", "2026-11-06", "SUPERMERCADO INVENTADO", -3862),
      entry("e2", "2026-11-05", "NÓMINA DE PRUEBA", 100000),
    ],
    reviewPendingCount: 0,
    investments: null,
    ...over,
  };
}

/** Nueve grupos con gasto: salen 6 y «3 grupos más». */
export const nineGroups = [
  group("a", "Casa", 90000, 80000),
  group("b", "Comida", 40000, 35000),
  group("c", "Transporte", 20000, 15000),
  group("d", "Ocio", 15000, 10000),
  group("e", "Salud", 9000, 5000),
  group("f", "Ropa", 8000, 4000),
  group("g", "Regalos", 5000, null),
  group("h", "Boda inventada", 4000, null),
  group("i", "Varios", 1000, 2000),
];

/** Un panel con el fondo (encargo 003, P4): 1.080 € a precio del 5 nov, 1.000 € aportados. */
export function panelConFondo(over: Partial<PanelResponse> = {}): PanelResponse {
  const base = panel();
  return panel({
    balance: { ...base.balance, excludesInvestments: false, investmentsPriceDate: "2026-11-05" },
    investments: {
      fundId: "fondo-inventado",
      isin: "IE0000000000",
      name: "Fondo inventado",
      unitsE6: 100_000_000,
      plannedUnitsE6: 0,
      contributedCents: 100000,
      plannedCents: 0,
      price: { date: "2026-11-05", navE4: 108_000, source: "YAHOO" },
      valueCents: 108000,
      gainCents: 8000,
      gainBasisPoints: 800,
      pendingPriceCount: 0,
      lastStatementDate: "2026-11-01",
      statementStale: false,
      plannedCount: 0,
    },
    ...over,
  });
}

/** El grupo «Préstamos» del panel: sus cuotas van aparte de los gastos corrientes (encargo 006, P6). */
export const gruposConPrestamos = [
  ...panel().groups,
  { ...group("prestamos", "Préstamos", 74210, 74210), section: "LOANS" as const },
];

/** Una cuota del mes de un préstamo inventado. */
export const cuota = (over: Record<string, unknown> = {}) => ({
  loanId: "hipoteca",
  name: "Hipoteca de prueba",
  paymentCents: 74210,
  netCents: 74210,
  paidOn: "2026-10-30",
  compensationName: null,
  compensationPending: false,
  compensationExpectedCents: null,
  capitalCents: 39000,
  interestCents: 35210,
  ...over,
});

/** Un panel con préstamos: neto, el grupo de cuotas y dos cuotas del mes (una con la parte de Marta por llegar). */
export function panelConPrestamos(over: Partial<PanelResponse> = {}): PanelResponse {
  return panel({
    incomeExpense: { incomeCents: 100000, expenseCents: 176840 + 74210, previous: null },
    groups: gruposConPrestamos,
    netWorth: {
      netCents: 12748200,
      assetsCents: 27000000,
      debtsCents: 14251800,
      previousNetCents: 12619600,
    },
    loanPayments: [
      cuota(),
      cuota({
        loanId: "reforma",
        name: "Reforma de prueba",
        paymentCents: 21240,
        netCents: 21240,
        paidOn: null,
        compensationName: "Marta",
        compensationPending: true,
        compensationExpectedCents: 10620,
        capitalCents: 20000,
        interestCents: 1240,
      }),
    ],
    ...over,
  });
}

/** Un préstamo de la lista de «Debo». */
export const prestamo = (over: Record<string, unknown> = {}) => ({
  id: "hipoteca",
  name: "Hipoteca de prueba",
  lender: "Banco de prueba",
  sharePct: 100,
  pendingCents: 14251800,
  myPendingCents: 14251800,
  paidPct: 15,
  endsOn: "2048-01-31",
  installmentsLeft: 254,
  paymentCents: 74210,
  rateE6: 23500,
  closedOn: null,
  securesHome: false,
  ...over,
});

const fila = (over: Record<string, unknown>) => ({
  paymentCents: 100000,
  principalCents: 90000,
  interestCents: 10000,
  paid: false,
  next: false,
  ...over,
});

/** `GET /api/net-worth` inventado: dos préstamos, el fondo, la vivienda y unos PIAS con el valor viejo. */
export const patrimonio = (over: Record<string, unknown> = {}) => ({
  netCents: 12748200,
  assetsCents: 27000000,
  debtsCents: 14251800,
  assets: [
    {
      id: "accounts",
      kind: "ACCOUNTS",
      name: "Cuentas",
      valueCents: 12845072,
      asOf: null,
      stale: false,
      note: null,
    },
    {
      id: "fund",
      kind: "FUND",
      name: "Fondo de MyInvestor",
      valueCents: 1080000,
      asOf: "2026-11-05",
      stale: false,
      note: null,
    },
    {
      id: "pias",
      kind: "PIAS",
      name: "PIAS",
      valueCents: 71340,
      asOf: "2026-10-02",
      stale: true,
      note: null,
    },
    {
      id: "home",
      kind: "HOME",
      name: "Vivienda",
      valueCents: 48735000,
      asOf: "2026-03-14",
      stale: false,
      note: null,
      loanIds: [],
      linkedPendingCents: null,
      ownedCents: null,
      ownedPct: null,
      ownedMissing: "LOAN",
    },
  ],
  loans: [prestamo()],
  paidOff: [],
  missingPending: [],
  previousNetCents: 12619600,
  dataAt: "2026-11-07T06:02:00.000Z",
  ...over,
});

/** La ficha de un préstamo de 6 cuotas: dos pagadas y la tercera, la próxima. */
export const fichaPrestamo = (over: Record<string, unknown> = {}) => ({
  ...prestamo({
    pendingCents: 420000,
    myPendingCents: 420000,
    paidPct: 30,
    installmentsLeft: 4,
    endsOn: "2027-02-26",
    paymentCents: 100000,
  }),
  terms: {
    principalCents: 600000,
    signedOn: "2026-08-10",
    firstDueOn: "2026-09-30",
    termMonths: 6,
    rateE6: 23500,
    dueRule: "EOM",
    dueDay: null,
    businessDay: "PREVIOUS",
    dayCount: "30_360",
    adjustment: "NONE",
  },
  feeTiers: [],
  rows: [
    fila({ n: 1, dueOn: "2026-09-30", pendingCents: 510000, paid: true }),
    fila({ n: 2, dueOn: "2026-10-30", pendingCents: 420000, paid: true }),
    fila({ n: 3, dueOn: "2026-11-30", pendingCents: 330000, next: true }),
    fila({ n: 4, dueOn: "2026-12-31", pendingCents: 240000 }),
    fila({ n: 5, dueOn: "2027-01-29", pendingCents: 150000 }),
    fila({
      n: 6,
      dueOn: "2027-02-26",
      pendingCents: 0,
      paymentCents: 160000,
      principalCents: 150000,
    }),
  ],
  compensation: null,
  interestPaidCents: 20000,
  interestLeftCents: 40000,
  ...over,
});

/** `POST /api/loans/:id/simulate` inventado. */
export const simulacion = (over: Record<string, unknown> = {}) => ({
  before: { paymentCents: 100000, endsOn: "2027-02-26", interestLeftCents: 40000 },
  after: { paymentCents: 80000, endsOn: "2027-01-29", interestLeftCents: 28000 },
  savedInterestCents: 12000,
  installmentsSaved: 1,
  feeCents: 2500,
  feeIsMax: true,
  paysOff: false,
  ...over,
});

// --- Recibos (encargo 007, P5): un mes inventado -----------------------------------------------

export const filaRecibo = (over: Record<string, unknown> = {}) =>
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

export const mesRecibos = (over: Record<string, unknown> = {}) =>
  BillsMonth.parse({
    month: "2026-11",
    today: "2026-11-15",
    dataAt: "2026-11-15T06:02:00.000Z",
    bills: [
      filaRecibo({ id: "agua", name: "Agua", status: "LATE", dueOn: "2026-11-08", daysLate: 7 }),
      filaRecibo({
        id: "tel",
        name: "Movitel telecom",
        expectedCents: 4290,
        change: { on: "2026-10-26", fromCents: 3990, toCents: 4290, direction: "UP" },
      }),
      filaRecibo({
        id: "gym",
        name: "Gimnasio forma",
        status: "PAID",
        dueOn: "2026-11-01",
        paidOn: "2026-11-01",
        paidCents: 3500,
        expectedCents: 3500,
      }),
    ],
    loans: [],
    own: [],
    totals: {
      bills: { paidCents: 3500, leftCents: 4290 + 6100 },
      all: { paidCents: 3500, leftCents: 4290 + 6100 },
    },
    upcoming: [],
    proposalsCount: 2,
    payday: {
      key: "ALFA",
      name: "Empresa alfa",
      on: "2026-11-30",
      rule: "LAST_BUSINESS_DAY",
      estimated: true,
      late: false,
      chosen: false,
    },
    free: {
      accountId: "banco",
      balanceCents: 250_000,
      billsCents: 10_390,
      loansCents: 0,
      ownCents: 0,
      freeCents: 239_610,
      count: 2,
      until: "2026-11-30",
    },
    historyMonths: 16,
    ...over,
  });

export const propuestaRecibo = (over: Record<string, unknown> = {}) =>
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

export const hojaRecibo = (over: Record<string, unknown> = {}) =>
  BillDetail.parse({
    ...filaRecibo({
      id: "tel",
      name: "Movitel telecom",
      expectedCents: 4290,
      change: { on: "2026-10-26", fromCents: 3990, toCents: 4290, direction: "UP" },
    }),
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

/** Avisos inventados (encargo 008, P4): uno de cada nivel y un resumen. */
export const avisoRetraso: AlertView = {
  id: 11,
  key: "retraso:gimnasio:2026-11-05",
  type: "BILL_LATE",
  level: "IMPORTANT",
  state: "OPEN",
  createdOn: "2026-11-06",
  facts: {
    type: "BILL_LATE",
    billId: "gimnasio",
    billName: "Gimnasio",
    dueOn: "2026-11-05",
    expectedCents: 3_990,
  },
};

export const avisoNomina: AlertView = {
  id: 12,
  key: "nomina:corriente:2026-11-27",
  type: "PAYDAY_SHORT",
  level: "IMPORTANT",
  state: "OPEN",
  createdOn: "2026-11-07",
  facts: {
    type: "PAYDAY_SHORT",
    accountId: "corriente",
    paydayOn: "2026-11-27",
    balanceCents: 10_000,
    pendingCents: 31_430,
    shortCents: 21_430,
  },
};

export const avisoParado: AlertView = {
  id: 13,
  key: "parado:ahorro",
  type: "IDLE_MONEY",
  level: "INFO",
  state: "OPEN",
  createdOn: "2026-11-03",
  facts: {
    type: "IDLE_MONEY",
    accountId: "ahorro",
    accountName: "Ahorro",
    days: 75,
    thresholdCents: 500_000,
    minCents: 520_000,
  },
};

export const avisoHitoPrestamo: AlertView = {
  id: 14,
  key: "hito:prestamo:reforma:50",
  type: "MILESTONE",
  level: "INFO",
  state: "OPEN",
  createdOn: "2026-11-02",
  facts: { type: "MILESTONE", kind: "LOAN", loanId: "reforma", loanName: "Reforma", pct: 50 },
};

export const avisoHitoNeto: AlertView = {
  id: 15,
  key: "hito:neto:5000000",
  type: "MILESTONE",
  level: "INFO",
  state: "OPEN",
  createdOn: "2026-11-01",
  facts: { type: "MILESTONE", kind: "NET", levelCents: 5_000_000 },
};

export const avisoRitmo: AlertView = {
  id: 16,
  key: "ritmo:2026-11:125",
  type: "PACE",
  level: "IMPORTANT",
  state: "OPEN",
  createdOn: "2026-11-07",
  facts: {
    type: "PACE",
    month: "2026-11",
    day: 7,
    currentCents: 90_000,
    baselineCents: 60_000,
    pct: 150,
    step: 150,
    topCategory: null,
  },
};

export const avisoSubida: AlertView = {
  id: 17,
  key: "subida:luz:2026-11-12",
  type: "BILL_UP",
  level: "IMPORTANT",
  state: "OPEN",
  createdOn: "2026-11-07",
  facts: {
    type: "BILL_UP",
    billId: "luz",
    billName: "Luz",
    fromCents: 5_000,
    toCents: 6_500,
    pct: 30,
    chargeOn: "2026-11-12",
  },
};

export const avisoTasa: AlertView = {
  id: 18,
  key: "tasa:2026-08:2026-10",
  type: "SAVINGS_RATE",
  level: "INFO",
  state: "OPEN",
  createdOn: "2026-11-02",
  facts: {
    type: "SAVINGS_RATE",
    from: "2026-08",
    to: "2026-10",
    ratePct: -4,
    previousPct: 12,
    reason: "NEGATIVE",
  },
};

export const semanaInventada: WeekSummary = {
  weekStart: "2026-11-02",
  notified: false,
  facts: {
    weekStart: "2026-11-02",
    weekEnd: "2026-11-08",
    spentCents: 45_000,
    avg4Cents: 60_000,
    billsPaid: { count: 2, cents: 9_980 },
    billsComing: { count: 1, cents: 5_000 },
    alertsCreated: 3,
    alertsOpen: 2,
    netChangeCents: 12_000,
    good: [{ kind: "BELOW_PACE", pct: 25 }],
  },
};

/** El panel con avisos: 3 abiertos de 7 (dos importantes y uno informativo) y el resumen. */
export function avisosPanel(over: Partial<PanelAlerts> = {}): PanelAlerts {
  return {
    top: [avisoRetraso, avisoNomina, avisoParado],
    openCount: 7,
    importantCount: 2,
    lastRunAt: "2026-11-07T06:05:00.000Z",
    allOff: false,
    week: semanaInventada,
    ...over,
  };
}

/** Avisos del techo y de la cuenta común (encargo 010, P3). */
export const avisoTecho: AlertView = {
  id: 21,
  key: "techo:2026-11:100",
  type: "SPEND_CAP",
  level: "IMPORTANT",
  state: "OPEN",
  createdOn: "2026-11-07",
  facts: {
    type: "SPEND_CAP",
    month: "2026-11",
    from: "2026-11-01",
    to: "2026-11-30",
    step: 100,
    spentCents: 50_000,
    capCents: 50_000,
    pct: 100,
  },
};

export const avisoComun: AlertView = {
  id: 22,
  key: "comun:ahorro:2026-11",
  type: "GOALS_OVERUSED",
  level: "INFO",
  state: "OPEN",
  createdOn: "2026-11-07",
  facts: {
    type: "GOALS_OVERUSED",
    accountId: "ahorro",
    accountName: "Común",
    balanceCents: 5_000,
    savedCents: 15_000,
    usedCents: 10_000,
  },
};

/** Un plan inventado (encargo 010, P3): cuenta común con un objetivo y el techo a medias. */
export const plan = (over: Partial<PlanResponse> = {}): PlanResponse => ({
  shared: {
    accountId: "ahorro",
    name: "Común",
    balanceCents: 100_000,
    savedCents: 15_000,
    freeCents: 85_000,
    usedCents: 0,
  },
  candidates: [],
  goals: [
    {
      id: "g1",
      name: "Viaje",
      targetCents: 100_000,
      savedCents: 15_000,
      dueOn: null,
      pct: 15,
      done: false,
      overdue: false,
      perMonthCents: null,
      leftCents: 85_000,
    },
  ],
  cap: {
    on: true,
    cents: 50_000,
    suggestedCents: 40_000,
    spentCents: 20_000,
    leftCents: 30_000,
    pct: 40,
    state: "OK",
    daysLeft: 15,
    perDayCents: 2_000,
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
  ...over,
});

/** Los 12 meses de la gráfica anual de los fixtures (dic 2025 a nov 2026). */
export const MESES_ANO = [
  "2025-12",
  "2026-01",
  "2026-02",
  "2026-03",
  "2026-04",
  "2026-05",
  "2026-06",
  "2026-07",
  "2026-08",
  "2026-09",
  "2026-10",
  "2026-11",
];

const enMes = (i: number, v: number) => MESES_ANO.map((_, j) => (j === i ? v : 0));

/** El gasto del mes y del año (encargo 014) inventado: dos préstamos, dos suscripciones y el resto. */
export const gasto = (
  over: Partial<NonNullable<PanelResponse["spending"]>> = {},
): NonNullable<PanelResponse["spending"]> => ({
  month: "2026-11",
  totalCents: 176840,
  normalCents: 150000,
  loans: { cents: 90000, count: 2, paidCount: 1 },
  subscriptions: { cents: 2298, monthlyCents: 2298, count: 2, proratedCount: 1 },
  rest: { cents: 30000, top: { categoryId: "comida", name: "Comida", cents: 20000 } },
  year: {
    months: MESES_ANO,
    firstMonth: "2026-09",
    series: [
      {
        categoryId: "casa",
        name: "Casa",
        color: null,
        cents: MESES_ANO.map((_, j) =>
          j === 9 ? 50000 : j === 10 ? 60000 : j === 11 ? 120000 : 0,
        ),
      },
      { categoryId: "suscripciones", name: "Suscripciones", color: null, cents: enMes(11, 56840) },
      { categoryId: null, name: "Sin clasificar", color: null, cents: enMes(10, 4000) },
    ],
  },
  ...over,
});

/** El detalle de un mes (`GET /api/reports/month`) inventado. */
export const detalleMes = (over: Record<string, unknown> = {}) => ({
  month: "2026-11",
  period: {
    month: "2026-11",
    from: "2026-11-01",
    to: "2026-11-30",
    kind: "CALENDAR" as const,
    late: false,
    expectedOn: null,
    note: null,
  },
  months: ["2026-09", "2026-10", "2026-11"],
  totalCents: 50000,
  normalCents: 45000,
  incomeCents: 200000,
  categories: [
    {
      categoryId: "comida",
      name: "Comida",
      color: null,
      totalCents: 30000,
      normalCents: 20000,
      details: [
        { categoryId: "supermercado", name: "Supermercado", totalCents: 20000 },
        { categoryId: "restaurantes", name: "Restaurantes", totalCents: 10000 },
      ],
      merchants: [{ name: "SUPER INVENTADO", totalCents: 20000, count: 2 }],
      entries: [
        {
          id: "e1",
          date: "2026-11-08",
          description: "CENA INVENTADA",
          merchant: "CENA INVENTADA",
          accountId: "bbva",
          cents: 1000,
          refundedCents: 3000,
          categoryId: "restaurantes",
        },
        {
          id: "e2",
          date: "2026-11-04",
          description: "SUPER INVENTADO",
          merchant: "SUPER INVENTADO",
          accountId: "bbva",
          cents: 20000,
          refundedCents: 0,
          categoryId: "supermercado",
        },
      ],
    },
    {
      categoryId: null,
      name: "Sin clasificar",
      color: null,
      totalCents: 20000,
      normalCents: 0,
      details: [],
      merchants: [{ name: "TIENDA RARA", totalCents: 20000, count: 1 }],
      entries: [
        {
          id: "e3",
          date: "2026-11-02",
          description: "TIENDA RARA",
          merchant: "TIENDA RARA",
          accountId: "bbva",
          cents: 20000,
          refundedCents: 0,
          categoryId: null,
        },
      ],
    },
  ],
  ...over,
});

const categoria = (id: string, name: string, kind: "EXPENSE" | "INCOME" = "EXPENSE") => ({
  id,
  name,
  kind,
  color: "#336699",
  archived: false,
  position: 0,
});

/** Categorías inventadas para la hoja de un movimiento. */
export const categorias = [
  categoria("comida", "Comida"),
  { ...categoria("restaurantes", "Restaurantes"), parentId: "comida" },
  { ...categoria("supermercado", "Supermercado"), parentId: "comida" },
  categoria("ocio", "Ocio"),
  categoria("nomina", "Nómina", "INCOME"),
];

/** Un movimiento con su detalle (`GET /api/entries/:id`) inventado. */
export const movimiento = (over: Record<string, unknown> = {}) => ({
  ...entry("e1", "2026-11-08", "CENA INVENTADA", -4000),
  categoryId: "restaurantes",
  categorySource: "RULE" as const,
  ruleId: "r1",
  splits: [
    { accountId: "bbva", amountCents: -4000 },
    { accountId: "restaurantes", amountCents: 4000 },
  ],
  sourceEvents: [],
  reimbursements: [],
  ...over,
});

/** La regla que puso la categoría de `movimiento`. */
export const regla = {
  id: "r1",
  priority: 0,
  match: { field: "description", operator: "EQUALS", value: "CENA INVENTADA" },
  action: { categoryId: "restaurantes" },
  origin: "CORRECTION",
  createdAt: "2026-10-01T00:00:00.000Z",
  enabled: true,
};
