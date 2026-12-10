/**
 * `GET /api/reports/spending?from=YYYY-MM-DD&to=YYYY-MM-DD` (encargo 001, P3): gasto e ingreso por
 * categoría en un periodo libre, con las mismas cuentas que el dashboard para que el asistente y
 * la web den la misma cifra (H13):
 *
 * - Solo `POSTED` y `RECONCILED` (regla 10), por fecha efectiva (regla 9), ambos días incluidos.
 * - Sin `TRANSFER` ni las patas de una transferencia propuesta (regla 11).
 * - En gasto, total = −(suma de importes): positivo, y una devolución resta. En ingreso, tal cual.
 * - Las filas salen de `ledgerRows` (las mismas del dashboard), netas de devoluciones (014).
 * - Lo que no tiene categoría sale como «Sin categoría» (`categoryId: null`), de gasto o ingreso
 *   según su contrapartida. Una categoría de detalle suma también en su grupo.
 */
import type { Category, CategoryKind } from "@finanzas/schema";
import type { SpendingCategory, SpendingResponse } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { UNCATEGORIZED_REVENUE_ID } from "../import/importer";
import { listCategories } from "./categories";
import { ledgerRows, nextDay } from "./dashboard";

const NO_CATEGORY = { EXPENSE: "none:EXPENSE", INCOME: "none:INCOME" } as const;

export function spending(db: Db, from: string, to: string): SpendingResponse {
  const rows = ledgerRows(db, from, nextDay(to));

  const categories = new Map(listCategories(db).map((c) => [c.id, c]));
  const sums = new Map<string, number>();
  const totals = { expenseCents: 0, incomeCents: 0 };
  const add = (key: string, value: number) => sums.set(key, (sums.get(key) ?? 0) + value);

  for (const r of rows) {
    const category = r.categoryId === null ? undefined : categories.get(r.categoryId);
    const kind: CategoryKind =
      category?.kind ?? (r.counterpart === UNCATEGORIZED_REVENUE_ID ? "INCOME" : "EXPENSE");
    const value = kind === "EXPENSE" ? -r.amount : r.amount;
    if (kind === "EXPENSE") totals.expenseCents += value;
    else totals.incomeCents += value;
    if (!category) {
      add(NO_CATEGORY[kind], value);
      continue;
    }
    // La categoría y su grupo (sin repetir, por si hubiera un ciclo).
    const seen = new Set<string>();
    for (let c: Category | undefined = category; c && !seen.has(c.id); ) {
      seen.add(c.id);
      add(c.id, value);
      c = c.parentId === undefined ? undefined : categories.get(c.parentId);
    }
  }

  const result: SpendingCategory[] = [];
  for (const [key, totalCents] of sums) {
    if (totalCents === 0) continue;
    const category = categories.get(key);
    result.push(
      category
        ? {
            categoryId: category.id,
            name: category.name,
            kind: category.kind,
            parentId: category.parentId ?? null,
            totalCents,
          }
        : {
            categoryId: null,
            name: "Sin categoría",
            kind: key === NO_CATEGORY.INCOME ? "INCOME" : "EXPENSE",
            parentId: null,
            totalCents,
          },
    );
  }
  result.sort(
    (a, b) =>
      (a.kind === b.kind ? 0 : a.kind === "EXPENSE" ? -1 : 1) ||
      b.totalCents - a.totalCents ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return { from, to, categories: result, totals };
}
