/** El comando de tamaños (encargo 009, P3): una línea por llamada, sin valores ni token, y sale 1 si pasa del tope. */

import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { type ApiClient, ApiError } from "./api-client";
import { formatLine, measureSizes, nextMonthStart, report, sizeCalls } from "./sizes";
import {
  bigEntries,
  bigFund,
  bigLoan,
  bigLoanSummary,
  bigNetWorth,
  bigReview,
} from "./tools/big-book.fixtures";

const SECRET = "valor-secreto-que-no-debe-salir";

const results = {
  from: "2026-11-01",
  to: "2026-11-02",
  partial: true,
  totals: { incomeCents: 0, expenseCents: 0, savingsCents: 0, savingsRatePct: null },
  groups: [],
  compare: null,
  note: SECRET,
  dataFrom: null,
};
const profile = {
  written: null,
  updatedAt: null,
  generated: {
    accounts: [],
    loans: [],
    fund: null,
    pias: null,
    home: null,
    paydayDay: null,
    billsCount: 0,
    dataFrom: null,
    lastMovementOn: null,
  },
  text: `Perfil. ${SECRET}`,
};
const bills = {
  month: "2026-11",
  today: "2026-11-02",
  dataAt: null,
  bills: [],
  loans: [],
  own: [],
  totals: {
    bills: { paidCents: 0, leftCents: 0 },
    all: { paidCents: 0, leftCents: 0 },
  },
  upcoming: [],
  proposalsCount: 0,
  payday: null,
  free: null,
  historyMonths: 12,
};
const simulate = {
  before: { paymentCents: 1, endsOn: "2050-12-31", interestLeftCents: 1 },
  after: { paymentCents: 1, endsOn: "2049-12-31", interestLeftCents: 1 },
  savedInterestCents: 1,
  installmentsSaved: 1,
  feeCents: 0,
  feeIsMax: false,
  paysOff: false,
};
const alerts = { open: [], recent: [], importantCount: 0, lastRunAt: null, allOff: false };

function fakeApi(overrides: Record<string, unknown> = {}, seenPaths: string[] = []): ApiClient {
  const routes: Record<string, unknown> = {
    "/api/assistant/profile": profile,
    "/api/reports/results": results,
    "/api/net-worth": bigNetWorth,
    "/api/loans": [bigLoanSummary],
    "/api/loans/hipoteca": bigLoan,
    "/api/loans/hipoteca/simulate": simulate,
    "/api/fund": bigFund,
    "/api/alerts": alerts,
    "/api/alerts/week": null,
    "/api/review": bigReview,
    "/api/entries": bigEntries,
    "/api/bills": bills,
    ...overrides,
  };
  const answer = <S extends z.ZodType>(path: string, schema: S): Promise<z.output<S>> => {
    seenPaths.push(path);
    if (!(path in routes)) return Promise.reject(new ApiError(404, "No existe."));
    return Promise.resolve(schema.parse(routes[path]));
  };
  return {
    get: (path, schema) => answer(path, schema),
    post: (path, _body, schema) => answer(path, schema),
  };
}

describe("mcp-sizes", () => {
  it("el mes siguiente", () => {
    expect(nextMonthStart("2026-11-16")).toBe("2026-12-01");
    expect(nextMonthStart("2026-12-31")).toBe("2027-01-01");
  });

  it("la lista fija trae las llamadas de uso normal, con el primer préstamo", () => {
    const labels = sizeCalls("2026-11-02", "hipoteca").map((c) => c.tool);
    expect(labels).toEqual([
      "get_profile",
      "get_results",
      "get_net_worth",
      "get_loans",
      "get_loans",
      "simulate_prepayment",
      "get_investments",
      "list_alerts",
      "get_review_queue",
      "list_movements",
      "list_bills",
    ]);
    expect(sizeCalls("2026-11-02", null).some((c) => c.tool === "simulate_prepayment")).toBe(false);
  });

  it("imprime una línea por llamada, sin ningún valor de la respuesta, y sale 0 si todo cabe", async () => {
    const lines = await measureSizes(fakeApi(), "2026-11-02");
    const out: string[] = [];
    expect(report(lines, (t) => out.push(t))).toBe(0);
    expect(out).toHaveLength(11);
    expect(out[0]).toMatch(/^get_profile · \d+ caracteres · ≤ 6\.000 sí · ≤ 20\.000 sí$/);
    expect(out.join("\n")).not.toContain(SECRET);
  });

  it("sale 1 si una respuesta pasa del tope de uso normal", async () => {
    const big = { ...profile, text: "x".repeat(7_000) };
    const lines = await measureSizes(fakeApi({ "/api/assistant/profile": big }), "2026-11-02");
    const out: string[] = [];
    expect(report(lines, (t) => out.push(t))).toBe(1);
    expect(out[0]).toContain("≤ 6.000 NO");
  });

  it("sale 1 si una herramienta falla, y no enseña el mensaje", async () => {
    const lines = await measureSizes(fakeApi({ "/api/alerts": undefined }), "2026-11-02");
    const out: string[] = [];
    expect(report(lines, (t) => out.push(t))).toBe(1);
    expect(out.join("\n")).not.toContain("No existe");
  });

  it("formatLine no incluye el token", () => {
    expect(
      formatLine({ label: "x", chars: 5, withinNormal: true, withinMax: true, failed: false }),
    ).toBe("x · 5 caracteres · ≤ 6.000 sí · ≤ 20.000 sí");
  });
});
