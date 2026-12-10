/** Partida doble: puerta de escritura (`assertBalanced`) y cálculo de saldos. */
import type { Account, Cents, JournalEntry } from "@finanzas/schema";

export class UnbalancedEntryError extends Error {
  constructor(
    public readonly entryId: string,
    public readonly sumCents: Cents,
  ) {
    super(`El asiento ${entryId} no cuadra: la suma de sus apuntes es ${sumCents} céntimos`);
    this.name = "UnbalancedEntryError";
  }
}

/** Suma de los apuntes de un asiento. Debe ser 0. */
export function sumSplits(entry: JournalEntry): Cents {
  return entry.splits.reduce((acc, s) => acc + s.amountCents, 0);
}

/** El asiento no es de partida doble válida (menos de 2 apuntes, importes no enteros). */
export class InvalidEntryError extends Error {
  constructor(
    public readonly entryId: string,
    public readonly reason: string,
  ) {
    super(`El asiento ${entryId} no es válido: ${reason}`);
    this.name = "InvalidEntryError";
  }
}

/**
 * Puerta de escritura al libro (regla 7): lanza `InvalidEntryError` si el asiento
 * tiene menos de 2 apuntes o algún importe no es un entero de céntimos seguro, y
 * `UnbalancedEntryError` si los apuntes no suman exactamente cero.
 */
export function assertBalanced(entry: JournalEntry): void {
  if (entry.splits.length < 2) {
    throw new InvalidEntryError(entry.id, "tiene menos de 2 apuntes");
  }
  const bad = entry.splits.find((s) => !Number.isSafeInteger(s.amountCents));
  if (bad !== undefined) {
    throw new InvalidEntryError(entry.id, `importe no entero en céntimos (${bad.amountCents})`);
  }
  const sum = sumSplits(entry);
  if (sum !== 0) throw new UnbalancedEntryError(entry.id, sum);
}

/** Solo estos estados afectan al saldo. Borradores y pendientes, no. */
const AFFECTS_BALANCE = new Set<JournalEntry["status"]>(["POSTED", "RECONCILED"]);

/**
 * Saldo por cuenta = saldo de apertura + apuntes asentados (regla 10) con fecha
 * efectiva ≥ `openingDate` de esa cuenta: lo anterior ya está dentro del saldo de
 * apertura y no se cuenta dos veces.
 * Si se pasa `asOf` (YYYY-MM-DD), solo cuenta asientos con fecha ≤ asOf
 * (usa settledDate si existe; si no, la fecha de occurredAt).
 */
export function balances(
  accounts: readonly Account[],
  entries: readonly JournalEntry[],
  asOf?: string,
): Map<string, Cents> {
  const result = new Map<string, Cents>();
  const openingDates = new Map<string, string>();
  for (const a of accounts) {
    result.set(a.id, a.openingBalanceCents);
    openingDates.set(a.id, a.openingDate);
  }

  for (const e of entries) {
    if (!AFFECTS_BALANCE.has(e.status)) continue;
    const date = effectiveDate(e);
    if (asOf !== undefined && date > asOf) continue;
    assertBalanced(e);
    for (const s of e.splits) {
      const current = result.get(s.accountId);
      if (current === undefined) continue; // contrapartidas no listadas se ignoran
      if (date < (openingDates.get(s.accountId) as string)) continue; // ya en la apertura
      result.set(s.accountId, current + s.amountCents);
    }
  }
  return result;
}

/** Fecha efectiva de un asiento para cálculos de saldo. */
export function effectiveDate(entry: JournalEntry): string {
  return entry.settledDate ?? entry.occurredAt.slice(0, 10);
}
