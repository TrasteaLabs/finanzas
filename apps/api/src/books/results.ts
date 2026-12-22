/**
 * `GET /api/reports/results?from&to&compare` (encargo 009, H3): los resultados de un periodo (de
 * uno a 24 meses) con su comparación. Todas las cifras salen de `spending()`, la misma función de
 * `GET /api/reports/spending`, para que el asistente y la web den el mismo número.
 *
 * - Periodo: el de las cifras del panel (022), de mes natural o de nómina según el ajuste: del primer
 *   día de `from` al último de `to`; si `to` es el mes en curso, hasta hoy (`partial`).
 * - Comparación, con bloques de la misma longitud en meses: `previous` = los n meses de antes;
 *   `last_year` = los mismos de hace 12 meses; `avg3` = los 3 bloques de n meses anteriores (media
 *   con `averageCents`). Si el periodo es parcial, el último mes de cada bloque se corta tras los
 *   mismos días (o en el último del mes si es más corto).
 * - Un bloque se usa si el libro cubre al menos el 90 % de sus días reales (encargo 011, H4): con
 *   el libro empezando el día 3 un bloque de 31 días cuenta (29/31) y lleva la nota «Hay datos
 *   desde el 3 de …»; empezando el día 10 (22/31) no cuenta.
 */
import { addDays, daysBetween, savingsRatePct } from "@finanzas/ledger-engine";
import { monthName, shiftMonth } from "@finanzas/panel";
import type { CategoryKind, Period as MonthPeriod } from "@finanzas/schema";
import type {
  ResultsCompare,
  ResultsGroup,
  ResultsQuery,
  ResultsResponse,
  ResultsTotals,
  SpendingResponse,
} from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { averageCents, bookStartOf } from "./normal";
import { periodFinder } from "./period";
import { spending } from "./spending";

interface Period {
  from: string;
  to: string;
}

interface GroupSum {
  categoryId: string | null;
  name: string;
  kind: CategoryKind;
  totalCents: number;
}

const monthsBetween = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
  Number(to.slice(5, 7)) -
  Number(from.slice(5, 7)) +
  1;

const groupKey = (g: { categoryId: string | null; kind: CategoryKind }) =>
  g.categoryId ?? `none:${g.kind}`;

function totalsOf(incomeCents: number, expenseCents: number): ResultsTotals {
  return {
    incomeCents,
    expenseCents,
    savingsCents: incomeCents - expenseCents,
    savingsRatePct: savingsRatePct(incomeCents, expenseCents),
  };
}

const pct = (diff: number, base: number): number | null =>
  base > 0 ? Math.round((diff * 100) / base) : null;

/** Los grupos (sin padre) de un gasto por categoría. */
const groupsOf = (s: SpendingResponse): GroupSum[] =>
  s.categories
    .filter((c) => c.parentId === null)
    .map(({ categoryId, name, kind, totalCents }) => ({ categoryId, name, kind, totalCents }));

/** Fracción mínima de días de un bloque de comparación que el libro tiene que cubrir. */
const MIN_COVERAGE = 0.9;

const dayNumber = (date: string) =>
  Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) /
  86_400_000;

/** Días de `p` (ambos extremos incluidos) y cuántos de ellos están en el libro desde `dataFrom`. */
function coverage(p: Period, dataFrom: string): { total: number; covered: number } {
  const total = dayNumber(p.to) - dayNumber(p.from) + 1;
  const start = p.from > dataFrom ? p.from : dataFrom;
  return { total, covered: Math.max(0, dayNumber(p.to) - dayNumber(start) + 1) };
}

/**
 * Los bloques de comparación pedidos (sin recortar por datos), con el mes que les da nombre.
 * `elapsed` son los días pasados del mes en curso, o `null` si el periodo está entero.
 */
function comparePeriods(
  mode: ResultsCompare,
  from: string,
  to: string,
  elapsed: number | null,
  periodOf: (month: string) => MonthPeriod,
): (Period & { month: string })[] {
  const n = monthsBetween(from, to);
  const offsets = mode === "previous" ? [n] : mode === "last_year" ? [12] : [n, 2 * n, 3 * n];
  return offsets.map((offset) => {
    const start = periodOf(shiftMonth(from, -offset));
    const end = periodOf(shiftMonth(to, -offset));
    const cut = elapsed === null ? end.to : addDays(end.from, elapsed);
    return { month: start.month, from: start.from, to: cut < end.to ? cut : end.to };
  });
}

export function results(db: Db, query: ResultsQuery, today: string): ResultsResponse {
  const fromMonth = query.from;
  const toMonth = query.to ?? query.from;
  const periodOf = periodFinder(db, today);
  const last = periodOf(toMonth);
  const partial = last.from <= today && today <= last.to;
  const period: Period = { from: periodOf(fromMonth).from, to: partial ? today : last.to };
  const dataFrom = bookStartOf(db);
  const current = spending(db, period.from, period.to);
  const totals = totalsOf(current.totals.incomeCents, current.totals.expenseCents);
  const base = { from: period.from, to: period.to, partial, dataFrom };

  if (dataFrom === null) {
    return { ...base, totals, groups: [], compare: null, note: "Aún no hay movimientos." };
  }

  const wanted = comparePeriods(
    query.compare,
    fromMonth,
    toMonth,
    partial ? daysBetween(last.from, today) : null,
    periodOf,
  );
  const usable = wanted.filter((p) => {
    const { total, covered } = coverage(p, dataFrom);
    return covered / total >= MIN_COVERAGE;
  });
  const sums = usable.map((p) => spending(db, p.from, p.to));

  let note: string | null = null;
  if (usable.length === 0) {
    const { month } = wanted[0] as { month: string };
    note = `No hay datos de ${monthName(month)} de ${month.slice(0, 4)} para comparar.`;
  } else if (usable.length < wanted.length) {
    note = `Solo hay datos de ${usable.length} de los ${wanted.length} periodos de comparación.`;
  }
  if (usable.some((p) => p.from < dataFrom)) {
    const since = `Hay datos desde el ${Number(dataFrom.slice(8, 10))} de ${monthName(dataFrom)}.`;
    note = note === null ? since : `${note} ${since}`;
  }

  const compareTotals =
    usable.length === 0
      ? null
      : totalsOf(
          averageCents(
            sums.reduce((n, s) => n + s.totals.incomeCents, 0),
            usable.length,
          ),
          averageCents(
            sums.reduce((n, s) => n + s.totals.expenseCents, 0),
            usable.length,
          ),
        );

  // Grupos: los del periodo y los que solo salen en la comparación (con 0 ahora).
  const byKey = new Map<string, GroupSum>();
  for (const g of groupsOf(current)) byKey.set(groupKey(g), g);
  const compareSums = new Map<string, number>();
  for (const s of sums) {
    for (const g of groupsOf(s)) {
      const key = groupKey(g);
      compareSums.set(key, (compareSums.get(key) ?? 0) + g.totalCents);
      if (!byKey.has(key)) byKey.set(key, { ...g, totalCents: 0 });
    }
  }
  const groups: ResultsGroup[] = [...byKey.entries()].map(([key, g]) => {
    const compareCents =
      compareTotals === null ? null : averageCents(compareSums.get(key) ?? 0, usable.length);
    const diffCents = compareCents === null ? null : g.totalCents - compareCents;
    return {
      categoryId: g.categoryId,
      name: g.name,
      kind: g.kind,
      totalCents: g.totalCents,
      compareCents,
      diffCents,
      diffPct: diffCents === null || compareCents === null ? null : pct(diffCents, compareCents),
    };
  });
  groups.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === "EXPENSE" ? -1 : 1) ||
      b.totalCents - a.totalCents ||
      (b.compareCents ?? 0) - (a.compareCents ?? 0) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );

  const compare =
    compareTotals === null
      ? null
      : {
          mode: query.compare,
          periods: usable.map(({ from, to }) => ({ from, to })),
          totals: compareTotals,
          diff: {
            incomeCents: totals.incomeCents - compareTotals.incomeCents,
            expenseCents: totals.expenseCents - compareTotals.expenseCents,
            savingsCents: totals.savingsCents - compareTotals.savingsCents,
            incomePct: pct(
              totals.incomeCents - compareTotals.incomeCents,
              compareTotals.incomeCents,
            ),
            expensePct: pct(
              totals.expenseCents - compareTotals.expenseCents,
              compareTotals.expenseCents,
            ),
            savingsRatePoints:
              totals.savingsRatePct === null || compareTotals.savingsRatePct === null
                ? null
                : totals.savingsRatePct - compareTotals.savingsRatePct,
          },
        };

  return { ...base, totals, groups, compare, note };
}
