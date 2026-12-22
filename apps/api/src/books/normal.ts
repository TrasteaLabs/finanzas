/**
 * «Lo normal» (encargo 022): la única media de la app. Meses ya acabados y con datos, hasta 3, y se
 * divide entre los que haya: con un mes de historia, ese mes; sin ninguno, no hay media (nunca un 0
 * que parezca una cifra). La usan el panel, el detalle del mes, las categorías y los resultados.
 */
import type { Db } from "../db/db";

/** Cuántos meses entran como mucho en la media. */
export const NORMAL_MONTHS = 3;

/** El primer día con un asiento asentado del libro; `null` si no hay ninguno. */
export function bookStartOf(db: Db): string | null {
  const row = db
    .prepare(
      `SELECT MIN(COALESCE(e.settled_date, substr(e.occurred_at, 1, 10))) AS first
         FROM journal_entries e WHERE e.status IN ('POSTED', 'RECONCILED')`,
    )
    .get() as unknown as { first: string | null };
  return row.first;
}

/** Los rangos de `previous` (del más viejo al más reciente) que cuentan para la media. */
export function normalRanges<T extends { to: string }>(db: Db, previous: readonly T[]): T[] {
  const start = bookStartOf(db);
  return previous.filter((p) => start !== null && p.to >= start).slice(-NORMAL_MONTHS);
}

/** Media al céntimo de `sum` entre `count`, con las mitades hacia arriba y enteros; 0 sin meses. */
export const averageCents = (sum: number, count: number): number =>
  count === 0 ? 0 : Math.floor((2 * sum + count) / (2 * count));
