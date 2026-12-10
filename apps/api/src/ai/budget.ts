/**
 * Gasto estimado de la IA por mes (encargo 001, H5), en la tabla `ai_usage`. El mes es el de la
 * llamada (`YYYY-MM` del instante en UTC: es una estimación y no se cuadra contra la factura).
 */
import type { Db } from "../db/db";

/** `2026-11-30T23:10:00.000Z` → `2026-11`. */
export const monthOf = (iso: string): string => iso.slice(0, 7);

/** Millonésimas de euro gastadas en `month`. */
export function monthlySpendMicroEur(db: Db, month: string): number {
  const row = db.prepare("SELECT cost_micro_eur FROM ai_usage WHERE month = ?").get(month) as
    | { cost_micro_eur: number }
    | undefined;
  return row?.cost_micro_eur ?? 0;
}

/** Suma una llamada (y sus búsquedas y su coste) al mes. */
export function recordAiCall(
  db: Db,
  month: string,
  call: { searches: number; costMicroEur: number },
): void {
  db.prepare(
    `INSERT INTO ai_usage (month, calls, searches, cost_micro_eur) VALUES (?, 1, ?, ?)
     ON CONFLICT (month) DO UPDATE SET calls = calls + 1, searches = searches + excluded.searches,
       cost_micro_eur = cost_micro_eur + excluded.cost_micro_eur`,
  ).run(month, call.searches, call.costMicroEur);
}

/**
 * Se ha llegado al tope del mes: no se llama más hasta el mes siguiente. Sin tope (`null`, lo
 * normal desde el 2026-11-19), nunca.
 */
export function budgetReached(db: Db, month: string, budgetEur: number | null): boolean {
  if (budgetEur === null) return false;
  return monthlySpendMicroEur(db, month) >= Math.round(budgetEur * 1e6);
}
