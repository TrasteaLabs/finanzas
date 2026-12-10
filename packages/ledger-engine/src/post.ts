import { AUTO_POST_CONFIDENCE, JournalEntry, type StagingEvent } from "@finanzas/schema";
import { assertBalanced } from "./balance";

/** El evento de la bandeja de entrada no se puede convertir en asiento. */
export class InvalidStagingEventError extends Error {
  constructor(
    public readonly eventId: string,
    public readonly reason: string,
  ) {
    super(`El evento ${eventId} no se puede asentar: ${reason}`);
    this.name = "InvalidStagingEventError";
  }
}

export interface PostOptions {
  /** Id del asiento. Por defecto `je_<id del evento>`, para que reasentar sea idempotente. */
  entryId?: string;
  categoryId?: string;
  explanation?: string;
  /** Una persona confirmó el evento: se asienta aunque la confianza sea baja. */
  confirmed?: boolean;
}

function withoutUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

const POSTABLE = new Set<StagingEvent["status"]>(["NEW", "PENDING_REVIEW"]);

/**
 * Crea el asiento de partida doble de un movimiento capturado (reglas 7 y 8).
 *
 * - Primer apunte: `accountId` (la cuenta del movimiento) con el importe tal cual
 *   (positivo = entra dinero). Segundo: `counterpartAccountId` con el importe
 *   cambiado de signo. Suman cero y pasan por `assertBalanced`.
 * - Importe > 0 → DEPOSIT; < 0 → WITHDRAWAL. Importe 0 o ausente → error.
 * - `settledDate` = fecha de operación del extracto (`bookingDate`), si la hay.
 *   `occurredAt` = instante real si la fuente lo da; si no, la medianoche UTC de
 *   `bookingDate`. Sin ninguna de las dos fechas → error.
 * - Regla 3: con confianza < 0,90, o si el evento ya estaba en PENDING_REVIEW, y
 *   sin confirmación humana (`confirmed`), el asiento queda en PENDING_REVIEW con
 *   una explicación que cita siempre el texto original (se añade a la que se pase).
 *   Sin confianza (extractos de fichero) se considera segura.
 *
 * Lanza `InvalidStagingEventError` si el evento ya se procesó (POSTED, MATCHED,
 * IGNORED), si es de otra cuenta, o si cuenta y contrapartida coinciden.
 */
export function postStagingEvent(
  event: StagingEvent,
  accountId: string,
  counterpartAccountId: string,
  options: PostOptions = {},
): JournalEntry {
  const fail = (reason: string): never => {
    throw new InvalidStagingEventError(event.id, reason);
  };

  if (accountId === counterpartAccountId) fail("la cuenta y la contrapartida son la misma");
  if (event.accountId !== undefined && event.accountId !== accountId) {
    fail(`el evento es de la cuenta ${event.accountId}, no de ${accountId}`);
  }
  if (!POSTABLE.has(event.status)) fail(`ya está procesado (${event.status})`);

  const amount = event.amountCents;
  if (amount === undefined) return fail("no tiene importe");
  if (amount === 0) fail("el importe es cero");

  const occurredAt =
    event.occurredAt ??
    (event.bookingDate === undefined ? fail("no tiene fecha") : `${event.bookingDate}T00:00:00Z`);

  const lowConfidence = event.confidence !== undefined && event.confidence < AUTO_POST_CONFIDENCE;
  // Un evento que ya espera a una persona tampoco entra sin confirmación.
  const needsReview =
    options.confirmed !== true && (lowConfidence || event.status === "PENDING_REVIEW");

  const reason = lowConfidence
    ? `Confianza ${String(event.confidence).replace(".", ",")} menor que 0,90`
    : "Pendiente de revisión";
  const reviewNotice = needsReview
    ? `${reason}: falta que lo confirmes. Texto original: "${event.rawText}"`
    : undefined;
  // En revisión, la frase original se conserva siempre (regla 3).
  const explanation =
    reviewNotice !== undefined && options.explanation !== undefined
      ? `${options.explanation}. ${reviewNotice}`
      : (reviewNotice ?? options.explanation);

  const entry = JournalEntry.parse({
    id: options.entryId ?? `je_${event.id}`,
    type: amount > 0 ? "DEPOSIT" : "WITHDRAWAL",
    status: needsReview ? "PENDING_REVIEW" : "POSTED",
    occurredAt,
    description: event.description ?? event.rawText,
    // Sin claves con `undefined`: los opcionales ausentes no aparecen.
    ...withoutUndefined({
      settledDate: event.bookingDate,
      categoryId: options.categoryId,
      explanation,
    }),
    stagingEventIds: [event.id],
    splits: [
      { accountId, amountCents: amount },
      { accountId: counterpartAccountId, amountCents: -amount },
    ],
  });
  assertBalanced(entry);
  return entry;
}
