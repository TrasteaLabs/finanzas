/**
 * «De dónde sale esta cifra» con lo que de verdad manda el servidor (encargo 022): las partes de
 * cada cifra grande la suman al céntimo y no van vacías. Libro inventado, con de todo un poco.
 */
import {
  type Explanation,
  explainBalance,
  explainCap,
  explainCard,
  explainHave,
  explainMonth,
  explainNet,
  explainNormal,
  explainOwe,
  explainOwned,
  explainSpent,
} from "@finanzas/panel";
import { Account } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFromEntry } from "../bills/actions";
import { movement, openBillsDb } from "../bills/test-support";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import { ensureFundAccount } from "../fund/setup";
import { saveAccount } from "../import/ledger";
import { createLoan } from "../loans/create";
import { classifyLoanMovements } from "../loans/payments";
import { counter, loanInput, NOW, TODAY } from "../loans/test-support";
import { planOf } from "../plan/goals";
import { netWorth } from "../worth/net-worth";
import { putValuation } from "../worth/valuations";
import { monthDetail } from "./month-detail";
import { buildPanel } from "./panel";

let db: Db;

beforeEach(() => {
  db = openBillsDb();
  const newId = counter("s");
  const ctx = { today: TODAY, now: NOW, newId };
  saveAccount(
    db,
    Account.parse({
      id: FUND.cashAccountId,
      name: "Cuenta del fondo",
      type: "ASSET",
      openingBalanceCents: 100_000,
      openingDate: "2025-01-01",
    }),
  );
  ensureFundAccount(db);
  for (const [m, extra] of [
    ["2026-08", 0],
    ["2026-09", 111],
    ["2026-10", 222],
  ] as const) {
    movement(db, `${m}-05`, -3001 - extra, "SUPER INVENTADO", { category: "supermercado" });
  }
  const cuota = movement(db, "2026-11-02", -51_577, "PRESTAMO 0001");
  movement(db, "2026-11-02", -3333, "SUPER INVENTADO", { category: "supermercado" });
  movement(db, "2026-11-03", 500, "SUPER INVENTADO DEVOLUCION", { category: "supermercado" });
  movement(db, "2026-11-04", -777, "RARO INVENTADO");
  movement(db, "2026-11-05", -4500, "BILLETE INVENTADO", { category: "ocio-viajes" });
  const tv = movement(db, "2026-11-03", -1299, "STREAMING INVENTADO", {
    category: "suscripciones",
  });
  createFromEntry(db, tv, "MONTHLY", ctx);
  createLoan(
    db,
    loanInput({
      securesHome: true,
      sharePct: 50,
      compensationPattern: "prestamo obra",
      compensationName: "Marta",
    }),
    ctx,
  );
  classifyLoanMovements(db, { newEntryIds: new Set([cuota]), now: NOW, newId });
  putValuation(db, { target: "home", valueCents: 20_000_001, asOf: "2026-10-01" }, ctx);
});
afterEach(() => db.close());

function cuadra(e: Explanation | null, minimo = 1): void {
  if (e === null) throw new Error("sin explicación");
  expect(e.parts.length, e.title).toBeGreaterThanOrEqual(minimo);
  expect(
    e.parts.reduce((n, p) => n + p.cents, 0),
    e.title,
  ).toBe(e.cents);
}

describe("las partes de cada cifra la suman", () => {
  it("el saldo, el gasto, sus fichas y lo normal", () => {
    const p = buildPanel(db, NOW);
    if (!p.spending) throw new Error("sin gasto");
    const s = p.spending;
    cuadra(explainBalance(p), 2);
    cuadra(explainSpent(s, p.period), 3);
    cuadra(explainCard(s, "LOANS", p.period));
    cuadra(explainCard(s, "SUBSCRIPTIONS", p.period));
    cuadra(explainCard(s, "MONTH", p.period), 3);
    const normal = explainNormal(s);
    expect(normal?.parts).toHaveLength(3);
    const total = (normal?.parts ?? []).reduce((n, x) => n + x.cents, 0);
    expect(Math.round(total / 3)).toBe(normal?.cents);
  });

  it("el detalle de un mes, y es la misma cifra que en Inicio", () => {
    const e = explainMonth(monthDetail(db, TODAY, "2026-11"));
    cuadra(e, 3);
    expect(e.cents).toBe(buildPanel(db, NOW).spending?.totalCents);
    cuadra(explainMonth(monthDetail(db, TODAY, "2026-09")));
  });

  it("el techo, que deja fuera el préstamo y lo que no tiene categoría", () => {
    const e = explainCap(planOf(db, TODAY).cap);
    cuadra(e, 2);
    expect(e.parts.map((p) => p.label)).not.toContain("Sin categoría");
  });

  it("el patrimonio, con la vivienda y la hipoteca a medias", () => {
    const w = netWorth(db, TODAY, NOW);
    cuadra(explainNet(w, TODAY), 2);
    cuadra(explainHave(w), 2);
    cuadra(explainOwe(w));
    const home = w.assets.find((a) => a.kind === "HOME");
    cuadra(home ? explainOwned(home) : null, 2);
  });
});
