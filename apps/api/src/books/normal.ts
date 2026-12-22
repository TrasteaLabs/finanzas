/**
 * «Lo normal» (encargo 022): la única media de la app. Meses enteros (ya acabados y con datos de al
 * menos el 90 % de sus días), hasta 3, y se divide entre los que haya: con un mes de historia, ese
 * mes; sin ninguno, no hay media (nunca un 0 que parezca una cifra). La usan el panel, el detalle del mes, las categorías y los resultados.
 */
import { calendarPeriod, daysBetween } from "@finanzas/ledger-engine";
import type { Period } from "@finanzas/schema";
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

/** Fracción mínima de los días de un periodo que el libro tiene que cubrir para compararse con él. */
const MIN_COVERAGE = 0.9;

/** Un rango y, si es un mes natural, su nombre: el de antes del primer cobro llega recortado. */
export interface CandidateRange {
  from: string;
  to: string;
  month?: string;
  kind?: Period["kind"];
}

/**
 * Si el libro, que empieza en `start`, cubre `p` lo bastante para tomarlo por entero. Un primer mes
 * con cuatro días de datos, o medio mes natural antes de la primera nómina, darían un «normal»
 * ridículo.
 */
export function isWhole(p: CandidateRange, start: string | null): boolean {
  if (start === null || p.to < start) return false;
  const first = p.from > start ? p.from : start;
  const full = p.kind === "CALENDAR" && p.month !== undefined ? calendarPeriod(p.month) : p;
  return daysBetween(first, p.to) + 1 >= MIN_COVERAGE * (daysBetween(full.from, full.to) + 1);
}

/** Los rangos de `previous` (del más viejo al más reciente) que cuentan para la media. */
export function normalRanges<T extends CandidateRange>(db: Db, previous: readonly T[]): T[] {
  const start = bookStartOf(db);
  return previous.filter((p) => isWhole(p, start)).slice(-NORMAL_MONTHS);
}

/** Media al céntimo de `sum` entre `count`, con las mitades hacia arriba y enteros; 0 sin meses. */
export const averageCents = (sum: number, count: number): number =>
  count === 0 ? 0 : Math.floor((2 * sum + count) / (2 * count));
