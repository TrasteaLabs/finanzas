/**
 * `GET /api/dashboard?month=YYYY-MM` (requisito 5): por categoría, el total del mes y la media de
 * los meses anteriores con datos, hasta 3 (`normal.ts`); y los totales de gasto e ingreso.
 *
 * - Solo `POSTED` y `RECONCILED` (regla 10), por fecha efectiva (regla 9), sin `TRANSFER` (y, por
 *   tanto, sin la cuenta puente). Las patas de una transferencia propuesta tampoco cuentan
 *   (regla 11): sin esto, mientras no se revisa, saldría como gasto en una cuenta e ingreso en la
 *   otra. Si se rechaza, vuelven a contar.
 * - En una categoría de gasto, total = −(suma de importes): positivo, y una devolución resta. En
 *   una de ingreso, la suma tal cual. Ingreso o gasto lo decide el tipo de la categoría, no el
 *   signo (encargo 020): un ingreso con categoría de gasto es la devolución de un gasto y resta del
 *   gasto en esa categoría (y en el total de gasto), no suma como ingreso.
 * - Lo que no tiene categoría sale como "Sin categoría" (`categoryId: null`): una fila de gasto y
 *   otra de ingreso, según su contrapartida.
 * - Una categoría hija suma también en su madre.
 */
import { calendarPeriod, netOfReimbursements } from "@finanzas/ledger-engine";
import type { Category, CategoryKind } from "@finanzas/schema";
import type { DashboardCategory, DashboardResponse } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { LOAN_GROUP } from "../db/migrations";
import { FUND } from "../fund/config";
import { UNCATEGORIZED_REVENUE_ID } from "../import/importer";
import { listCategories } from "./categories";
import { EFFECTIVE_DATE_SQL } from "./entries";
import { averageCents, normalRanges } from "./normal";
import { allReimbursements } from "./reimbursements";

/** Mes `YYYY-MM` desplazado `delta` meses. */
export function shiftMonth(month: string, delta: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + delta;
  const year = Math.floor(index / 12);
  return `${String(year).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

interface Totals {
  current: number;
  previous: number;
}

const NO_CATEGORY = { EXPENSE: "none:EXPENSE", INCOME: "none:INCOME" } as const;

export interface LedgerRow {
  entryId: string;
  categoryId: string | null;
  amount: number;
  counterpart: string;
  ownAccount: string;
  date: string;
}

/**
 * Los asientos asentados del rango `[from, until)` que cuentan para gasto e ingreso (reglas de
 * arriba), con su importe NETO de devoluciones enganchadas (encargo 014): un gasto baja por lo que
 * le devolvieron (en su propio mes) y un ingreso enganchado deja de contar. Es el único sitio donde
 * se aplica: panel, resultados, flujo, gasto por categoría, serie anual y avisos salen de aquí.
 *
 * Encargo 020: sin los movimientos fuera del análisis (`excluded_at`), que así salen de todas esas
 * cifras a la vez y siguen en los saldos. La categoría es la propia del asiento, no la heredada del
 * gasto atado (`SHOWN_CATEGORY_SQL`): lo atado ya resta por el neto y un ingreso atado entero sale
 * aquí con 0; lo que le sobre a uno atado en parte cuenta con su categoría de siempre. Así una
 * devolución no se descuenta dos veces.
 */
export function ledgerRows(db: Db, from: string, until: string): LedgerRow[] {
  const rows = db
    .prepare(
      `SELECT e.id AS entryId, e.category_id AS categoryId, s0.amount_cents AS amount,
              s1.account_id AS counterpart, s0.account_id AS ownAccount,
              ${EFFECTIVE_DATE_SQL} AS date
       FROM journal_entries e
       JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
       JOIN splits s1 ON s1.entry_id = e.id AND s1.position = 1
       WHERE e.status IN ('POSTED', 'RECONCILED') AND e.type <> 'TRANSFER'
         AND e.excluded_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM transfer_candidates t
           WHERE t.status = 'PROPOSED' AND e.id IN (t.outgoing_entry_id, t.incoming_entry_id))
         AND ${EFFECTIVE_DATE_SQL} >= ? AND ${EFFECTIVE_DATE_SQL} < ?`,
    )
    .all(from, until) as unknown as LedgerRow[];
  return netOfReimbursements(rows, allReimbursements(db));
}

/** Un rango de fechas con los extremos incluidos. */
export interface DateRange {
  from: string;
  to: string;
}

/** El mes natural `YYYY-MM` como rango. */
const monthRange = (month: string): DateRange => calendarPeriod(month);

/** El dashboard de un mes natural (como siempre): envoltorio de `dashboardRange`. */
export function dashboard(db: Db, month: string): DashboardResponse {
  return dashboardRange(
    db,
    month,
    monthRange(month),
    [-3, -2, -1].map((k) => monthRange(shiftMonth(month, k))),
  );
}

/**
 * El dashboard de un rango (encargo 010): el mes natural o un periodo de nómina. `current` es lo que
 * se suma y `anteriores` los rangos candidatos para la media, del más viejo al más reciente: cuentan
 * los que tienen datos y se divide entre ellos (022). `month` es el nombre con el que se devuelve.
 */
export function dashboardRange(
  db: Db,
  month: string,
  current: DateRange,
  anteriores: readonly DateRange[],
): DashboardResponse {
  const previous = normalRanges(db, anteriores);
  const from = [current, ...previous].map((r) => r.from).sort()[0] as string;
  const until = nextDay(current.to);
  const inRange = (date: string, r: DateRange) => date >= r.from && date <= r.to;
  const rows = ledgerRows(db, from, until).map((r) => ({
    ...r,
    isCurrent: inRange(r.date, current),
    isPrevious: previous.some((p) => inRange(r.date, p)),
  }));
  const categories = new Map(listCategories(db).map((c) => [c.id, c]));
  const sums = new Map<string, Totals>();
  const totals = { expenseCents: 0, incomeCents: 0 };
  const add = (key: string, value: number, current: boolean) => {
    const t = sums.get(key) ?? { current: 0, previous: 0 };
    if (current) t.current += value;
    else t.previous += value;
    sums.set(key, t);
  };

  for (const r of rows) {
    const category = r.categoryId === null ? undefined : categories.get(r.categoryId);
    const kind: CategoryKind =
      category?.kind ?? (r.counterpart === UNCATEGORIZED_REVENUE_ID ? "INCOME" : "EXPENSE");
    const value = kind === "EXPENSE" ? -r.amount : r.amount;
    const current = r.isCurrent;
    if (!current && !r.isPrevious) continue;
    if (current) {
      if (kind === "EXPENSE") totals.expenseCents += value;
      else totals.incomeCents += value;
    }
    if (!category) {
      add(NO_CATEGORY[kind], value, current);
      continue;
    }
    // La categoría y sus antepasadas (sin repetir, por si hubiera un ciclo).
    const seen = new Set<string>();
    for (let c: Category | undefined = category; c && !seen.has(c.id); ) {
      seen.add(c.id);
      add(c.id, value, current);
      c = c.parentId === undefined ? undefined : categories.get(c.parentId);
    }
  }

  const result: DashboardCategory[] = [];
  for (const [key, t] of sums) {
    const average = averageCents(t.previous, previous.length);
    if (t.current === 0 && average === 0) continue;
    const category = categories.get(key);
    result.push(
      category
        ? {
            categoryId: category.id,
            name: category.name,
            kind: category.kind,
            color: category.color,
            parentId: category.parentId ?? null,
            totalCents: t.current,
            averagePrevious3Cents: average,
          }
        : {
            categoryId: null,
            name: "Sin categoría",
            kind: key === NO_CATEGORY.INCOME ? "INCOME" : "EXPENSE",
            color: null,
            parentId: null,
            totalCents: t.current,
            averagePrevious3Cents: average,
          },
    );
  }
  result.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === "EXPENSE" ? -1 : 1) ||
      b.totalCents - a.totalCents ||
      b.averagePrevious3Cents - a.averagePrevious3Cents ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return { month, categories: result, totals };
}

/** El gasto corriente de un día en una categoría (positivo; una devolución resta). */
export interface DailySpend {
  on: string;
  categoryId: string;
  categoryName: string;
  cents: number;
}

/**
 * Gasto corriente por día y categoría entre `from` y `to` (ambos incluidos), para Avisos (008):
 * las mismas reglas que `dashboard()` y, además, sin lo que no tiene categoría, sin el grupo
 * «Préstamos» (las cuotas son del 006) y sin lo que toca el fondo (es del 003). Cada fila va a la
 * categoría de primer nivel (el grupo), que es lo que se nombra en «sobre todo en…».
 */
export function dailySpending(db: Db, from: string, to: string): DailySpend[] {
  const categories = new Map(listCategories(db).map((c) => [c.id, c]));
  const rows = ledgerRows(db, from, nextDay(to));
  const out: DailySpend[] = [];
  for (const r of rows) {
    const category = r.categoryId === null ? undefined : categories.get(r.categoryId);
    if (!category || category.kind !== "EXPENSE") continue;
    if (r.counterpart === FUND.accountId || r.ownAccount === FUND.accountId) continue;
    let root: Category = category;
    for (let i = 0; i < 5 && root.parentId !== undefined; i++) {
      const parent = categories.get(root.parentId);
      if (!parent) break;
      root = parent;
    }
    if (root.id === LOAN_GROUP.id) continue;
    out.push({ on: r.date, categoryId: root.id, categoryName: root.name, cents: -r.amount });
  }
  return out;
}

export function nextDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
