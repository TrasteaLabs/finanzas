import type { JournalEntry, ReconcileDecision, Split } from "@finanzas/schema";
import { effectiveDate } from "./balance";
import { daysBetween } from "./dates";
import { merchantSimilarity } from "./similarity";

export interface ReconcileOptions {
  /**
   * Ventana [desde, hasta] en días naturales de la fecha del borrador respecto a
   * la de liquidación (borrador − liquidación). Por defecto [-5, 1]: el pago pudo
   * ocurrir hasta 5 días antes de que lo liquide el banco, o 1 después (zonas horarias).
   */
  windowDays?: readonly [number, number];
  /** Parecido mínimo de comercio para fusionar sin preguntar. Por defecto 0,8. */
  mergeSimilarity?: number;
}

export interface ReconcileResult {
  decision: ReconcileDecision;
  /** Días del borrador respecto a la liquidación, si se llegó a comparar fechas. */
  dayOffset?: number;
  /** Parecido de comercio (0–1), si se llegó a comparar. */
  similarity?: number;
  /** Explicación en lenguaje llano para mostrar en la revisión. */
  explanation: string;
}

const DRAFT_STATES = new Set<JournalEntry["status"]>(["DRAFT", "PENDING_REVIEW"]);

function primarySplit(entry: JournalEntry): Split {
  const [split] = entry.splits;
  if (split === undefined) throw new Error(`El asiento ${entry.id} no tiene apuntes`);
  return split;
}

/**
 * Decide si un borrador (p. ej. de una notificación del móvil) y un asiento
 * asentado del extracto son el mismo pago (regla 3).
 *
 * Compara el primer apunte de cada uno (la cuenta del movimiento, por convención):
 * - Cuenta distinta, importe distinto, fecha fuera de la ventana, o estados que no
 *   son borrador (DRAFT/PENDING_REVIEW) frente a POSTED → NONE.
 * - Importe exacto y dentro de la ventana: MERGE si el comercio se parece al menos
 *   `mergeSimilarity`; si no, REVIEW (lo decide una persona).
 *
 * La fecha del borrador es la de su `occurredAt` (UTC); la del asentado, su fecha
 * efectiva (liquidación o, si no hay, `occurredAt`). Solo decide: no fusiona nada.
 * Lanza `RangeError` con opciones inválidas.
 */
export function reconcileDraft(
  draft: JournalEntry,
  settled: JournalEntry,
  options: ReconcileOptions = {},
): ReconcileResult {
  const [from, to] = options.windowDays ?? [-5, 1];
  if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) {
    throw new RangeError(`windowDays tiene que ser [desde, hasta] enteros con desde ≤ hasta`);
  }
  const threshold = options.mergeSimilarity ?? 0.8;
  if (!(threshold > 0 && threshold <= 1)) {
    throw new RangeError(`mergeSimilarity tiene que estar entre 0 (excluido) y 1: ${threshold}`);
  }

  const d = primarySplit(draft);
  const s = primarySplit(settled);

  if (draft.id === settled.id) return none("Es el mismo asiento.");
  if (!DRAFT_STATES.has(draft.status)) return none(`El borrador ya está ${draft.status}.`);
  if (settled.status !== "POSTED") return none(`El asiento del banco está ${settled.status}.`);
  if (d.accountId !== s.accountId) return none("Son de cuentas distintas.");
  if (d.amountCents !== s.amountCents) return none("Los importes no coinciden.");

  const dayOffset = daysBetween(effectiveDate(settled), draft.occurredAt.slice(0, 10));
  if (dayOffset < from || dayOffset > to) {
    return {
      decision: "NONE",
      dayOffset,
      explanation: `El pago es de ${dayOffset} días respecto a la liquidación, fuera de la ventana [${from}, ${to}].`,
    };
  }

  const similarity = merchantSimilarity(draft.description, settled.description);
  if (similarity >= threshold) {
    return {
      decision: "MERGE",
      dayOffset,
      similarity,
      explanation: `Mismo importe, fechas compatibles y mismo comercio ("${draft.description}" ≈ "${settled.description}").`,
    };
  }
  return {
    decision: "REVIEW",
    dayOffset,
    similarity,
    explanation: `Mismo importe y fechas compatibles, pero el comercio no se parece lo suficiente ("${draft.description}" frente a "${settled.description}"). ¿Es el mismo pago?`,
  };
}

function none(explanation: string): ReconcileResult {
  return { decision: "NONE", explanation };
}
