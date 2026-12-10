/**
 * % mensual de movimientos que acabaron en revisión (encargo 001, H8).
 *
 * Denominador: los movimientos del banco (fichero o Enable Banking), sin las transferencias entre
 * cuentas propias, por su mes de liquidación (fecha efectiva, regla 9).
 * Numerador: los que necesitaron a una persona: puestos a mano (`MANUAL`), los que siguen sin
 * categoría, los pendientes de confirmar y los que tuvieron una propuesta que vio una persona
 * (`PENDING`, o ya resuelta: `ACCEPTED` o `REJECTED`; si no, aceptar una propuesta bajaría el %).
 * Los de `RULE` y `AI` (sin propuesta que pasara por la cola) cuentan como resueltos solos.
 */
import type { ReviewRateMonth } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { EFFECTIVE_DATE_SQL } from "./entries";

const BANK_SQL = `EXISTS (SELECT 1 FROM entry_staging_events l
  JOIN staging_events se ON se.id = l.staging_event_id
  WHERE l.entry_id = e.id AND se.source IN ('FILE', 'PSD2'))`;

// Las propuestas de Claude por el MCP (P3) no cuentan: no dicen que la IA o una regla fallaran.
const IN_REVIEW_SQL = `(e.category_id IS NULL OR e.category_source = 'MANUAL'
  OR e.status = 'PENDING_REVIEW'
  OR EXISTS (SELECT 1 FROM category_proposals p
    WHERE p.entry_id = e.id AND p.source = 'AI'
      AND p.status IN ('PENDING', 'ACCEPTED', 'REJECTED')))`;

/** `YYYY-MM` desplazado `delta` meses. */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const index = y * 12 + (m - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Puntos básicos enteros (1 % = 100), redondeando la mitad hacia arriba; 0 sin movimientos. */
export function rateBp(inReview: number, total: number): number {
  return total === 0 ? 0 : Math.floor((inReview * 10000 * 2 + total) / (total * 2));
}

/** Los `months` últimos meses hasta el de `now` (incluido), del más antiguo al actual. */
export function reviewRate(db: Db, months: number, now: string): ReviewRateMonth[] {
  const last = now.slice(0, 7);
  const first = shiftMonth(last, -(months - 1));
  const rows = db
    .prepare(
      `SELECT month, COUNT(*) AS total, SUM(in_review) AS in_review FROM (
         SELECT substr(${EFFECTIVE_DATE_SQL}, 1, 7) AS month,
                CASE WHEN ${IN_REVIEW_SQL} THEN 1 ELSE 0 END AS in_review
         FROM journal_entries e
         WHERE e.type <> 'TRANSFER' AND e.status IN ('POSTED', 'RECONCILED', 'PENDING_REVIEW')
           AND ${BANK_SQL})
       WHERE month BETWEEN ? AND ? GROUP BY month`,
    )
    .all(first, last) as Array<{ month: string; total: number; in_review: number }>;
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  return Array.from({ length: months }, (_, i) => {
    const month = shiftMonth(first, i);
    const row = byMonth.get(month);
    const total = row?.total ?? 0;
    const inReview = row?.in_review ?? 0;
    return { month, total, inReview, rateBp: rateBp(inReview, total) };
  });
}
