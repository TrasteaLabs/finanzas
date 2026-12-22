/**
 * Encargo 023: el total de la lista filtrada es la cifra desde la que se llega. Un mes con todo lo
 * que no cuenta igual (traspasos, propuestos, devoluciones enteras y a medias, fuera del análisis,
 * una devolución con categoría de gasto). Datos inventados; hoy es el 15 de noviembre de 2026.
 */
import {
  countedCents,
  type EntryFilters,
  entriesHref,
  monthDetailView,
  readEntriesHref,
  spendingView,
} from "@finanzas/panel";
import { EntriesQuery } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { movement, NOW, openBillsDb, TODAY, transfer } from "../bills/test-support";
import type { Db } from "../db/db";
import { monthDetail } from "../panel/month-detail";
import { buildPanel } from "../panel/panel";
import { listEntries } from "./entries";
import { setExcluded } from "./entry-edit";
import { entryTotals, isFiltered } from "./entry-totals";
import { createReimbursement } from "./reimbursements";

let db: Db;
beforeEach(() => {
  db = openBillsDb();
  movement(db, "2026-10-31", -5000, "DEL MES PASADO", { category: "supermercado" });
  movement(db, "2026-11-02", -3000, "SUPER INVENTADO", { category: "supermercado" });
  movement(db, "2026-11-03", 400, "SUPER INVENTADO DEVOL", { category: "supermercado" });
  const cena = movement(db, "2026-11-08", -4000, "CENA INVENTADA", { category: "restaurantes" });
  const bizum = movement(db, "2026-11-09", 1500, "BIZUM DE MARTA");
  createReimbursement(db, { incomeEntryId: bizum, expenseEntryId: cena }, { id: "r1", now: NOW });
  const parte = movement(db, "2026-11-09", 5000, "BIZUM DE LUIS");
  createReimbursement(
    db,
    { incomeEntryId: parte, expenseEntryId: cena, cents: 1000 },
    { id: "r2", now: NOW },
  );
  movement(db, "2026-11-04", -700, "RARO INVENTADO");
  movement(db, "2026-11-05", 900, "INGRESO RARO");
  movement(db, "2026-11-07", 150000, "NOMINA INVENTADA", { category: "nomina" });
  const recarga = movement(db, "2026-11-06", -25000, "RECARGA", { category: "compras" });
  setExcluded(db, recarga, true, NOW);
  transfer(db, "2026-11-06", 33333, "A LA HUCHA");
  const sale = movement(db, "2026-11-10", -8000, "TRASPASO DUDOSO");
  const entra = movement(db, "2026-11-10", 8000, "TRASPASO DUDOSO");
  db.prepare(
    `INSERT INTO transfer_candidates (id, outgoing_entry_id, incoming_entry_id, from_account_id,
       to_account_id, amount_cents, business_days_apart, status, created_at)
     SELECT 't1', ?, ?, a.account_id, b.account_id, 8000, 0, 'PROPOSED', ?
     FROM splits a, splits b WHERE a.entry_id = ? AND a.position = 0 AND b.entry_id = ? AND b.position = 0`,
  ).run(sale, entra, NOW, sale, entra);
});
afterEach(() => db.close());

/** Lo que pediría la pantalla al llegar por un enlace, y lo que suman las filas que enseña. */
function llegar(filters: Partial<EntryFilters>) {
  const f = readEntriesHref(entriesHref(filters)).filters;
  const query = EntriesQuery.parse(Object.fromEntries(Object.entries(f).filter(([, v]) => v)));
  const rows = listEntries(db, { ...query, limit: 500 }).entries;
  const filas = rows.reduce((n, e) => n + (countedCents(e) ?? 0), 0);
  return { totals: entryTotals(db, query), filas, rows };
}

describe("el total de la lista es la cifra de origen", () => {
  it("cada categoría del mes, cada detalle, «Sin categoría», el gasto entero y «Entraron»", () => {
    const d = monthDetail(db, TODAY);
    const { from, to } = d.period;
    expect(d.categories.map((c) => [c.categoryId, c.totalCents])).toEqual([
      ["comida", 4100],
      [null, 700],
    ]);
    for (const c of d.categories) {
      const id = c.categoryId ?? "none";
      const r = llegar({ from, to, categoryId: id, flow: "EXPENSE" });
      expect(r.totals.expenseCents, c.name).toBe(c.totalCents);
      expect(-r.filas, c.name).toBe(c.totalCents);
      for (const x of c.details) {
        const detalle = llegar({ from, to, categoryId: x.categoryId, flow: "EXPENSE" });
        expect(detalle.totals.expenseCents, x.name).toBe(x.totalCents);
      }
    }
    const gasto = llegar({ from, to, flow: "EXPENSE" });
    expect(gasto.totals).toEqual({ count: 4, expenseCents: d.totalCents, incomeCents: 0 });
    const entro = llegar({ from, to, flow: "INCOME" });
    expect(entro.totals.incomeCents).toBe(d.incomeCents);
    expect(entro.filas).toBe(d.incomeCents);
    // El Bizum atado entero no es un ingreso; el atado a medias, por lo que sobra.
    expect(entro.rows.map((e) => e.description)).toEqual([
      "BIZUM DE LUIS",
      "NOMINA INVENTADA",
      "INGRESO RARO",
    ]);
    // Y la cifra de Inicio es la misma.
    expect(buildPanel(db, NOW).spending?.totalCents).toBe(gasto.totals.expenseCents);
  });

  it("los enlaces de la pantalla (el mes y la ficha Suscripciones) dan justo su cifra", () => {
    movement(db, "2026-11-11", -1299, "VIDEO INVENTADO", { category: "suscripciones" });
    const total = (href: string | null | undefined) =>
      llegar(readEntriesHref(href ?? "").filters).totals;
    const d = monthDetail(db, TODAY);
    const v = monthDetailView(d);
    expect(v.rows.map((r) => total(r.href).expenseCents)).toEqual(
      d.categories.map((c) => c.totalCents),
    );
    expect(total(v.incomeHref).incomeCents).toBe(d.incomeCents);
    const { spending, period } = buildPanel(db, NOW);
    if (!spending) throw new Error("sin gasto");
    const ficha = spendingView(spending, period).cards.find((c) => c.target === "SUBSCRIPTIONS");
    expect(spending.subscriptions.cents).toBe(1299);
    expect(total(ficha?.entries).expenseCents).toBe(1299);
  });

  it("sin tipo, el gasto y el ingreso por separado; los días suman lo mismo que arriba", () => {
    const r = llegar({ from: "2026-11-01", to: "2026-11-30" });
    const d = monthDetail(db, TODAY);
    expect(r.totals).toEqual({
      count: r.rows.length,
      expenseCents: d.totalCents,
      incomeCents: d.incomeCents,
    });
    expect(r.filas).toBe(d.incomeCents - d.totalCents);
    expect(r.rows.filter((e) => e.transferProposed)).toHaveLength(2);
  });

  it("solo hay total con algún filtro puesto (la página no es un filtro)", () => {
    expect(isFiltered({ limit: 100 })).toBe(false);
    expect(isFiltered({ q: "x" })).toBe(true);
  });
});
