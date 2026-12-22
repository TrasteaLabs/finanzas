/**
 * El total de una lista de movimientos filtrada (encargo 023): cuántos son, cuánto gasto suman y
 * cuánto entró. Se calcula con `ledgerRows`, lo mismo que el gasto del mes, sus categorías y
 * «Entraron X»: así, al llegar desde una cifra, el total de arriba es esa misma cifra (neta de
 * devoluciones, sin traspasos y sin lo que está fuera del análisis).
 */
import type { EntriesQuery, EntryTotals } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { topCategories } from "../panel/spending";
import { ledgerRows, nextDay } from "./dashboard";
import { entriesWhere } from "./entries";

/** ¿La lista está filtrada? Sin filtros no hay cifra de origen: el total de siempre no dice nada. */
export const isFiltered = ({ cursor: _c, limit: _l, ...filters }: EntriesQuery): boolean =>
  Object.values(filters).some((v) => v !== undefined);

export function entryTotals(db: Db, query: EntriesQuery): EntryTotals {
  const { cursor: _c, ...filters } = query;
  const { where, params } = entriesWhere(filters);
  const rows = db
    .prepare(
      `SELECT e.id AS id FROM journal_entries e
       JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
       JOIN splits s1 ON s1.entry_id = e.id AND s1.position = 1 WHERE ${where}`,
    )
    .all(...params) as unknown as Array<{ id: string }>;
  const listed = new Set(rows.map((r) => r.id));
  const { isExpense } = topCategories(db);
  const totals = { count: listed.size, expenseCents: 0, incomeCents: 0 };
  const until = query.to === undefined ? "9999-12-31" : nextDay(query.to);
  for (const r of ledgerRows(db, query.from ?? "0000-01-01", until)) {
    if (!listed.has(r.entryId)) continue;
    if (isExpense(r)) totals.expenseCents -= r.amount;
    else totals.incomeCents += r.amount;
  }
  return totals;
}
