/**
 * `GET /api/reports/results?from&to&compare` (encargo 009, H3): los resultados de un periodo (de
 * uno a 24 meses) con su comparación. Todas las cifras salen de `spending()`, la misma función de
 * `GET /api/reports/spending`, para que el asistente y la web den el mismo número.
 *
 * - Periodo: del día 1 de `from` al último de `to`; si `to` es el mes en curso, hasta hoy (`partial`).
 * - Comparación, con bloques de la misma longitud en meses: `previous` = los n meses de antes;
 *   `last_year` = los mismos de hace 12 meses; `avg3` = los 3 bloques de n meses anteriores (media
 *   con `averageOfThree`). Si el periodo es parcial, el último mes de cada bloque se corta en el
 *   mismo día (o en el último del mes si es más corto).
 * - Un bloque se usa si el libro cubre al menos el 90 % de sus días reales (encargo 011, H4): con
 *   el libro empezando el día 3 un bloque de 31 días cuenta (29/31) y lleva la nota «Hay datos
 *   desde el 3 de …»; empezando el día 10 (22/31) no cuenta.
 */
import { savingsRatePct } from "@finanzas/ledger-engine";
import { daysInMonth, lastDayOfMonth, monthName, shiftMonth } from "@finanzas/panel";
import type { CategoryKind } from "@finanzas/schema";
import type {
  ResultsCompare,
  ResultsGroup,
  ResultsQuery,
  ResultsResponse,
  ResultsTotals,
  SpendingResponse,
} from "@finanzas/schema/api";
import { bookStartOf } from "../alerts/inputs";
import type { Db } from "../db/db";
import { averageOfThree } from "./dashboard";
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

/** Media entera de `sum` entre `count` bloques (mitades hacia arriba; con 3, `averageOfThree`). */
const average = (sum: number, count: number) =>
  count === 3 ? averageOfThree(sum) : Math.floor((2 * sum + count) / (2 * count));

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

/** Los bloques de comparación pedidos (sin recortar por datos). */
function comparePeriods(
  mode: ResultsCompare,
  from: string,
  to: string,
  partialDay: number | null,
): Period[] {
  const n = monthsBetween(from, to);
  const offsets = mode === "previous" ? [n] : mode === "last_year" ? [12] : [n, 2 * n, 3 * n];
  return offsets.map((offset) => {
    const start = shiftMonth(from, -offset);
    const end = shiftMonth(to, -offset);
    const lastDay =
      partialDay === null
        ? lastDayOfMonth(end)
        : `${end}-${String(Math.min(partialDay, daysInMonth(end))).padStart(2, "0")}`;
    return { from: `${start}-01`, to: lastDay };
  });
}

export function results(db: Db, query: ResultsQuery, today: string): ResultsResponse {
  const fromMonth = query.from;
  const toMonth = query.to ?? query.from;
  const partial = toMonth === today.slice(0, 7);
  const period: Period = {
    from: `${fromMonth}-01`,
    to: partial ? today : lastDayOfMonth(toMonth),
  };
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
    partial ? Number(today.slice(8, 10)) : null,
  );
  const usable = wanted.filter((p) => {
    const { total, covered } = coverage(p, dataFrom);
    return covered / total >= MIN_COVERAGE;
  });
  const sums = usable.map((p) => spending(db, p.from, p.to));

  let note: string | null = null;
  if (usable.length === 0) {
    const first = wanted[0] as Period;
    note = `No hay datos de ${monthName(first.from)} de ${first.from.slice(0, 4)} para comparar.`;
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
          average(
            sums.reduce((n, s) => n + s.totals.incomeCents, 0),
            usable.length,
          ),
          average(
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
      compareTotals === null ? null : average(compareSums.get(key) ?? 0, usable.length);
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
          periods: usable,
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
