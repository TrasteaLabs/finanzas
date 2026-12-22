/**
 * El gasto del panel de escritorio (encargo 014, bloque 4): la cifra del mes con su «lo normal»,
 * las tres fichas (cuotas de préstamo, suscripciones y el resto) y la gráfica de 12 meses por
 * categoría de primer nivel.
 *
 * Todo sale de `ledgerRows` (neto de devoluciones), con una sola consulta para los 12 periodos: así
 * la barra del mes en curso suma lo mismo que `incomeExpense.expenseCents` y que el detalle del mes.
 */
import { normalizeMerchant } from "@finanzas/categorizer";
import { monthlyEquivalent } from "@finanzas/ledger-engine";
import type { Category, FigurePart, Period } from "@finanzas/schema";
import type { DashboardCategory, NormalMonth, PanelSpending } from "@finanzas/schema/api";
import { isSubscription, loadContext, rowsFor, SUBSCRIPTIONS_CATEGORY_ID } from "../bills/month";
import { listCategories } from "../books/categories";
import { type LedgerRow, ledgerRows, nextDay } from "../books/dashboard";
import { averageCents, bookStartOf, isWhole, normalRanges } from "../books/normal";
import { periodWithPrevious } from "../books/period";
import type { Db } from "../db/db";
import { UNCATEGORIZED_REVENUE_ID } from "../import/importer";

/** Categorías que tienen su propia ficha: lo demás es «Resto del gasto». */
export const LOANS_CATEGORY_ID = "prestamos";

/**
 * La serie de 12 periodos: el gasto neto de cada uno por categoría de primer nivel (una de
 * detalle suma en su grupo; lo que no tiene categoría, en «Sin categoría»). Una sola consulta.
 */
/**
 * La categoría de primer nivel de cada id (la propia si no tiene madre) y si un asiento cuenta como
 * gasto: con categoría, la de gasto; sin ella, lo que no fue a «ingresos sin categoría».
 */
export function topCategories(db: Db) {
  const categories = new Map(listCategories(db).map((c) => [c.id, c]));
  const topOf = (id: string | null): Category | undefined => {
    let c = id === null ? undefined : categories.get(id);
    const seen = new Set<string>();
    while (c?.parentId !== undefined && !seen.has(c.id)) {
      seen.add(c.id);
      const parent = categories.get(c.parentId);
      if (!parent) break;
      c = parent;
    }
    return c;
  };
  const isExpense = (r: Pick<LedgerRow, "categoryId" | "counterpart">) => {
    const top = topOf(r.categoryId);
    return top ? top.kind === "EXPENSE" : r.counterpart !== UNCATEGORIZED_REVENUE_ID;
  };
  return { categories, topOf, isExpense };
}

export function yearSeries(db: Db, periods: readonly Period[]): PanelSpending["year"] {
  const first = periods[0] as Period;
  const last = periods[periods.length - 1] as Period;
  const rows = ledgerRows(db, first.from, nextDay(last.to));
  const { categories, topOf, isExpense } = topCategories(db);
  const byTop = new Map<string, { categoryId: string | null; cents: number[] }>();
  for (const r of rows) {
    if (!isExpense(r)) continue;
    const top = topOf(r.categoryId);
    const at = periods.findIndex((p) => r.date >= p.from && r.date <= p.to);
    if (at < 0) continue;
    const key = top?.id ?? "";
    const item = byTop.get(key) ?? {
      categoryId: top?.id ?? null,
      cents: periods.map(() => 0),
    };
    item.cents[at] = (item.cents[at] as number) - r.amount;
    byTop.set(key, item);
  }
  const series = [...byTop.values()]
    .filter((s) => s.cents.some((c) => c !== 0))
    .map((s) => {
      const c = s.categoryId === null ? undefined : categories.get(s.categoryId);
      return {
        categoryId: s.categoryId,
        name: c?.name ?? "Sin categoría",
        color: c?.color ?? null,
        cents: s.cents,
      };
    })
    .sort((a, b) => {
      const total = (x: { cents: number[] }) => x.cents.reduce((n, v) => n + v, 0);
      // «Sin categoría» siempre al final: es lo que falta por revisar, no una categoría más.
      return (
        Number(a.categoryId === null) - Number(b.categoryId === null) ||
        total(b) - total(a) ||
        a.name.localeCompare(b.name)
      );
    });
  const firstDate = bookStartOf(db);
  const firstPeriod = firstDate === null ? undefined : periods.find((p) => firstDate <= p.to);
  return {
    months: periods.map((p) => p.month),
    firstMonth: firstDate === null ? null : (firstPeriod?.month ?? last.month),
    firstWholeMonth: periods.find((p) => isWhole(p, firstDate))?.month ?? null,
    series,
  };
}

/**
 * Los 12 periodos de la gráfica, el último el de hoy. Con menos de 11 periodos de nómina, se
 * completa con meses naturales hacia atrás.
 */
export function yearPeriods(db: Db, today: string): Period[] {
  const { period, previous } = periodWithPrevious(db, today, undefined, 11);
  const periods = [...previous, period];
  return periods.length === 12 ? periods : fill(periods);
}

/**
 * Los meses que entran en «lo normal», con el gasto de cada uno: los 3 últimos de `previous` que
 * tienen datos. Es la suma que se enseña en «de dónde sale esta cifra» (022).
 */
export function normalMonthsOf(db: Db, previous: readonly Period[]): NormalMonth[] {
  const eligible = normalRanges(db, previous);
  if (eligible.length === 0) return [];
  const { series } = yearSeries(db, eligible);
  return eligible.map((p, i) => ({
    month: p.month,
    cents: series.reduce((n, s) => n + (s.cents[i] as number), 0),
  }));
}

/**
 * «Lo normal» de un mes: la media del gasto de los 3 últimos de `previous` que tienen datos (los
 * de antes del primer asiento no cuentan); `null` si ninguno. La misma cifra en el panel y en el
 * detalle del mes.
 */
export function normalOf(months: readonly NormalMonth[]): number | null {
  if (months.length === 0) return null;
  return averageCents(
    months.reduce((n, m) => n + m.cents, 0),
    months.length,
  );
}

/** Los comercios de una categoría de primer nivel en un periodo, netos: sumados dan su total. */
function merchantsOf(db: Db, period: Period, topId: string): FigurePart[] {
  const { topOf, isExpense } = topCategories(db);
  const select = db.prepare("SELECT description FROM journal_entries WHERE id = ?");
  const sums = new Map<string, number>();
  for (const r of ledgerRows(db, period.from, nextDay(period.to))) {
    if (!isExpense(r) || topOf(r.categoryId)?.id !== topId) continue;
    const { description } = select.get(r.entryId) as { description: string };
    const name = normalizeMerchant(description) || description;
    sums.set(name, (sums.get(name) ?? 0) - r.amount);
  }
  return [...sums]
    .filter(([, cents]) => cents !== 0)
    .map(([name, cents]) => ({ categoryId: topId, name, cents }))
    .sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name, "es"));
}

/** Los detalles de una categoría de primer nivel y lo que está en ella sin detalle. */
function detailsOf(categories: readonly DashboardCategory[], topId: string): FigurePart[] {
  const top = categories.find((c) => c.categoryId === topId);
  if (top === undefined) return [];
  const details = categories.filter((c) => c.parentId === topId);
  const direct = top.totalCents - details.reduce((n, c) => n + c.totalCents, 0);
  return [
    ...details.map((c) => ({ categoryId: c.categoryId, name: c.name, cents: c.totalCents })),
    { categoryId: topId, name: `${top.name} (sin detalle)`, cents: direct },
  ].filter((p) => p.cents !== 0);
}

/** Lo que cuestan al mes los recibos en marcha de Suscripciones. */
export function subscriptionsOf(
  db: Db,
  today: string,
): Omit<PanelSpending["subscriptions"], "cents"> {
  const ctx = loadContext(db, today);
  const rows = rowsFor(ctx, today.slice(0, 7)).bills.filter(
    (r) => r.status !== "STOPPED" && isSubscription(ctx, r.categoryId),
  );
  return {
    monthlyCents: rows.reduce((n, r) => n + monthlyEquivalent(r.expectedCents, r.period), 0),
    count: rows.length,
    proratedCount: rows.filter((r) => r.period !== "MONTHLY").length,
  };
}

/**
 * Todo el bloque de gasto del panel. `current` son las categorías del periodo (las de
 * `dashboardRange`) y `loanCounts`, las cuotas ya cargadas en el periodo y las que faltan.
 *
 * La ficha «Préstamos» enseña lo cargado (lo que ya está dentro de `totalCents`), no lo previsto:
 * así nunca supera el gasto del mes, y una cuota que el banco cobra unos días tarde cuenta en el mes
 * en que sale el dinero. «Suscripciones», igual (022): lo cargado, y lo que cuestan al mes va de
 * apoyo. Las tres fichas suman siempre la cifra del mes: el resto es lo que queda.
 */
export function panelSpending(
  db: Db,
  today: string,
  current: { categories: readonly DashboardCategory[]; totals: { expenseCents: number } },
  loanCounts: { paidCount: number; pendingCount: number },
): PanelSpending {
  const periods = yearPeriods(db, today);
  const period = periods[periods.length - 1] as Period;
  const year = yearSeries(db, periods);

  const top = current.categories.filter((c) => c.kind === "EXPENSE" && c.parentId === null);
  const own = new Set([LOANS_CATEGORY_ID, SUBSCRIPTIONS_CATEGORY_ID]);
  const restRows = top.filter((c) => c.categoryId === null || !own.has(c.categoryId));
  const chargedOf = (id: string) => top.find((c) => c.categoryId === id)?.totalCents ?? 0;
  const loansCents = chargedOf(LOANS_CATEGORY_ID);
  const subscriptionsCents = chargedOf(SUBSCRIPTIONS_CATEGORY_ID);
  const restCents = current.totals.expenseCents - loansCents - subscriptionsCents;
  const normalMonths = normalMonthsOf(db, periods.slice(0, -1));
  const loanCount = loanCounts.paidCount + loanCounts.pendingCount;
  const heaviest = restRows
    .filter((c) => c.categoryId !== null && c.totalCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents)[0];

  return {
    month: period.month,
    totalCents: current.totals.expenseCents,
    normalCents: normalOf(normalMonths),
    normalMonths,
    parts: {
      loans: detailsOf(current.categories, LOANS_CATEGORY_ID),
      subscriptions: merchantsOf(db, period, SUBSCRIPTIONS_CATEGORY_ID),
      rest: restRows
        .filter((c) => c.totalCents !== 0)
        .map((c) => ({ categoryId: c.categoryId, name: c.name, cents: c.totalCents })),
    },
    loans:
      loanCount === 0 && loansCents === 0
        ? null
        : { cents: loansCents, count: loanCount, paidCount: loanCounts.paidCount },
    subscriptions: { cents: subscriptionsCents, ...subscriptionsOf(db, today) },
    rest: {
      cents: restCents,
      top: heaviest
        ? { categoryId: heaviest.categoryId, name: heaviest.name, cents: heaviest.totalCents }
        : null,
    },
    year,
  };
}

/** Completa hasta 12 con meses naturales antes del primero que hay. */
function fill(periods: readonly Period[]): Period[] {
  const out = [...periods];
  while (out.length < 12) {
    const first = out[0] as Period;
    const y = Number(first.month.slice(0, 4));
    const m = Number(first.month.slice(5, 7)) - 1;
    const month = m === 0 ? `${y - 1}-12` : `${y}-${String(m).padStart(2, "0")}`;
    const to = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0));
    const lastDay = to.toISOString().slice(0, 10);
    // El natural, pero sin pisar el principio del periodo siguiente.
    out.unshift({
      month,
      from: `${month}-01`,
      to: lastDay < first.from ? lastDay : prevDay(first.from),
      kind: "CALENDAR",
      late: false,
      expectedOn: null,
      note: null,
    });
  }
  return out;
}

function prevDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
