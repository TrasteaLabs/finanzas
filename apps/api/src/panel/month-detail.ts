/**
 * El detalle del mes (encargo 014, `GET /api/reports/month`): «¿en qué se me ha ido?». Las
 * categorías de gasto de primer nivel del periodo, de mayor a menor, con su media, sus detalles,
 * sus comercios y sus gastos (netos de lo que les devolvieron, con lo devuelto a la vista).
 *
 * Mismo cálculo que el panel: el periodo y «lo normal» salen de `yearPeriods` y `normalOf`, y los
 * totales de `dashboardRange` (que lee `ledgerRows`, neto de devoluciones). Así la cifra de la
 * tarjeta «Gasto de <mes>» y la de esta página son siempre la misma.
 */
import { normalizeMerchant } from "@finanzas/categorizer";
import type { Period } from "@finanzas/schema";
import type {
  MonthCategory,
  MonthDetailResponse,
  MonthEntry,
  MonthExcludedEntry,
} from "@finanzas/schema/api";
import { dashboardRange, ledgerRows, nextDay } from "../books/dashboard";
import { EFFECTIVE_DATE_SQL } from "../books/entries";
import { periodWithPrevious } from "../books/period";
import { allReimbursements } from "../books/reimbursements";
import type { Db } from "../db/db";
import { normalMonthsOf, normalOf, topCategories, yearPeriods, yearSeries } from "./spending";

const UNCLASSIFIED = "Sin categoría";

/** El periodo pedido y sus anteriores: de la gráfica si es uno de sus 12; si no, el del libro. */
function periodsOf(db: Db, today: string, month: string | undefined) {
  const year = yearPeriods(db, today);
  const find = (name: string) => year.findIndex((p) => p.month === name);
  let at = month === undefined ? year.length - 1 : find(month);
  if (at < 0) {
    const { period, previous } = periodWithPrevious(db, today, month, 3);
    // Con la nómina retrasada, el mes que aún no ha empezado es el periodo abierto, que sí está.
    at = find(period.month);
    if (at < 0) return { year, period, previous };
  }
  return { year, period: year[at] as Period, previous: year.slice(0, at) };
}

export function monthDetail(db: Db, today: string, month?: string): MonthDetailResponse {
  const { year, period, previous } = periodsOf(db, today, month);
  const dash = dashboardRange(db, period.month, period, previous);
  const normalMonths = normalMonthsOf(db, previous);
  const { topOf, isExpense } = topCategories(db);

  // Los gastos del periodo, con su descripción y lo que les devolvieron. Un ingreso atado entero
  // da 0 (ya resta en su gasto): no sale como fila de 0,00 (020).
  const refunded = new Map<string, number>();
  const refunds = new Set<string>();
  for (const r of allReimbursements(db)) {
    refunded.set(r.expenseEntryId, (refunded.get(r.expenseEntryId) ?? 0) + r.cents);
    refunds.add(r.incomeEntryId);
  }
  const rows = ledgerRows(db, period.from, nextDay(period.to)).filter(
    (r) => isExpense(r) && !(r.amount === 0 && refunds.has(r.entryId)),
  );
  const descriptions = new Map<string, string>();
  const select = db.prepare("SELECT description FROM journal_entries WHERE id = ?");
  for (const r of rows) {
    descriptions.set(r.entryId, (select.get(r.entryId) as { description: string }).description);
  }
  const byTop = new Map<string, MonthEntry[]>();
  for (const r of rows) {
    const description = descriptions.get(r.entryId) ?? "";
    const key = topOf(r.categoryId)?.id ?? "";
    const list = byTop.get(key) ?? [];
    list.push({
      id: r.entryId,
      date: r.date,
      description,
      merchant: normalizeMerchant(description) || description,
      accountId: r.ownAccount,
      cents: -r.amount,
      refundedCents: refunded.get(r.entryId) ?? 0,
      categoryId: r.categoryId,
    });
    byTop.set(key, list);
  }

  const expense = dash.categories.filter((c) => c.kind === "EXPENSE");
  const result: MonthCategory[] = expense
    .filter((c) => c.parentId === null)
    .map((c) => {
      const entries = (byTop.get(c.categoryId ?? "") ?? []).sort(
        (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
      );
      const merchants = new Map<string, { name: string; totalCents: number; count: number }>();
      for (const e of entries) {
        const m = merchants.get(e.merchant) ?? { name: e.merchant, totalCents: 0, count: 0 };
        m.totalCents += e.cents;
        m.count += 1;
        merchants.set(e.merchant, m);
      }
      return {
        categoryId: c.categoryId,
        name: c.categoryId === null ? UNCLASSIFIED : c.name,
        color: c.color,
        totalCents: c.totalCents,
        normalCents: c.averagePrevious3Cents,
        details: expense
          .filter(
            (d) =>
              d.categoryId !== null &&
              d.parentId !== null &&
              topOf(d.categoryId)?.id === c.categoryId,
          )
          .map((d) => ({
            categoryId: d.categoryId as string,
            name: d.name,
            totalCents: d.totalCents,
          })),
        merchants: [...merchants.values()].sort(
          (a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name, "es"),
        ),
        entries,
      };
    })
    // Solo lo que tiene gasto este mes; «Sin categoría» al final, es lo que falta por revisar.
    .filter((c) => c.totalCents !== 0 || c.entries.length > 0)
    .sort(
      (a, b) =>
        Number(a.categoryId === null) - Number(b.categoryId === null) ||
        b.totalCents - a.totalCents ||
        a.name.localeCompare(b.name, "es"),
    );
  return {
    month: period.month,
    period,
    months: year.map((p) => p.month),
    totalCents: dash.totals.expenseCents,
    normalCents: normalOf(normalMonths),
    normalMonths,
    incomeCents: dash.totals.incomeCents,
    categories: result,
    year: yearSeries(db, year),
    excluded: excludedOf(db, period.from, nextDay(period.to)),
  };
}

/** Los asentados del rango `[from, until)` fuera del análisis (020): se ven aparte, sin contar. */
function excludedOf(db: Db, from: string, until: string): MonthExcludedEntry[] {
  return db
    .prepare(
      `SELECT e.id AS id, ${EFFECTIVE_DATE_SQL} AS date, e.description AS description,
              s0.account_id AS accountId, s0.amount_cents AS amountCents
       FROM journal_entries e
       JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
       WHERE e.status IN ('POSTED', 'RECONCILED') AND e.excluded_at IS NOT NULL
         AND ${EFFECTIVE_DATE_SQL} >= ? AND ${EFFECTIVE_DATE_SQL} < ?
       ORDER BY date DESC, e.id DESC`,
    )
    .all(from, until) as unknown as MonthExcludedEntry[];
}
