// Datos de prueba de la cola de revisión (solo los usan los tests).
export const entry = (id: string, description: string, amountCents: number) => ({
  id,
  type: "WITHDRAWAL",
  status: "POSTED",
  occurredAt: "2026-10-03T00:00:00.000Z",
  effectiveDate: "2026-10-03",
  description,
  accountId: "bbva",
  amountCents,
  counterpartAccountId: "sin-categoria",
  categoryId: null,
  categorySource: null,
  ruleId: null,
  reviewedAt: null,
});

export const categories = {
  categories: [
    { id: "super", name: "Supermercado", kind: "EXPENSE", color: "#00aa00", archived: false },
    { id: "ocio", name: "Ocio", kind: "EXPENSE", color: "#aa0000", archived: false },
    { id: "vieja", name: "Vieja", kind: "EXPENSE", color: "#aaaaaa", archived: true },
  ],
};

export const group = {
  merchant: "MERCADONA",
  count: 2,
  totalCents: -12345,
  entries: [entry("e1", "COMPRA MERCADONA", -5000), entry("e2", "COMPRA MERCADONA", -7345)],
};

export const review = {
  uncategorized: [group],
  pending: [],
  transfers: [],
  matches: [],
  notifications: [],
  months: [
    { month: "2026-10", count: 2 },
    { month: "2026-09", count: 1 },
  ],
};

export const emptyReview = {
  uncategorized: [],
  pending: [],
  transfers: [],
  matches: [],
  notifications: [],
  months: [],
};

export const transfer = {
  transfer: {
    id: "t1",
    status: "CONFIRMED",
    amountCents: 100,
    businessDaysApart: 0,
    outgoing: entry("o", "a", -100),
    incoming: entry("i", "b", 100),
    createdAt: "2026-11-04T10:00:00.000Z",
    decidedAt: "2026-11-04T10:00:00.000Z",
  },
};

export const correction = {
  entry: { ...entry("e1", "COMPRA MERCADONA", -5000), categoryId: "super" },
  rule: {
    id: "r1",
    priority: 0,
    match: { field: "description", operator: "CONTAINS", value: "mercadona" },
    action: { categoryId: "super" },
    origin: "CORRECTION",
    enabled: true,
    createdAt: "2026-11-04T10:00:00.000Z",
  },
  ruleCreated: true,
  appliedCount: 1,
};
