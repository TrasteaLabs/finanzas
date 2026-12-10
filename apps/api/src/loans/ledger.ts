/**
 * Los asientos de un préstamo en el libro (encargo 006, P2). Toda escritura pasa por `saveEntry`
 * (`assertBalanced`, regla 7).
 *
 * La deuda es una cuenta `LIABILITY`: su saldo es negativo (lo que se debe) y cada pago lo acerca a
 * cero. Para poner la deuda en su sitio sin inventar ingresos ni gastos, el capital inicial y los
 * ajustes de saldo son asientos `TRANSFER` contra `loan-equity`, una cuenta interna archivada: no
 * salen en el gasto del mes, ni en los ingresos, ni en ningún listado de cuentas.
 */
import type { JournalEntry } from "@finanzas/schema";
import { withChanges } from "../books/entries";
import type { Db } from "../db/db";
import { computeBalances, saveEntry } from "../import/ledger";
import type { LoanRow } from "./store";

/** Contrapartida de las aperturas y los ajustes (sembrada por la migración 11). */
export const LOAN_EQUITY_ACCOUNT_ID = "loan-equity";

/** Lo que se debe en una cuenta de deuda (positivo), hasta `asOf` o con todo lo asentado. */
export function loanDebtCents(db: Db, accountId: string, asOf?: string): number {
  return 0 - (computeBalances(db, asOf).get(accountId) ?? 0);
}

export interface EntryContext {
  /** Id nuevo para cada asiento. */
  newId: () => string;
}

function transfer(
  loan: LoanRow,
  id: string,
  date: string,
  description: string,
  debtDropCents: number,
): JournalEntry {
  return {
    id,
    type: "TRANSFER",
    status: "POSTED",
    occurredAt: `${date}T12:00:00.000Z`,
    settledDate: date,
    description,
    stagingEventIds: [],
    splits: [
      { accountId: loan.accountId, amountCents: debtDropCents },
      { accountId: LOAN_EQUITY_ACCOUNT_ID, amountCents: -debtDropCents },
    ],
  };
}

/** El capital inicial: la deuda nace el día de la firma. Devuelve el id del asiento. */
export function postOpening(db: Db, loan: LoanRow, ctx: EntryContext): string {
  const id = ctx.newId();
  saveEntry(
    db,
    transfer(
      loan,
      id,
      loan.terms.signedOn,
      `Apertura del préstamo ${loan.name}`,
      -loan.terms.principalCents,
    ),
  );
  return id;
}

/**
 * Pone la deuda en `pendingCents` a fecha `on`: un asiento por la diferencia con lo que dice el
 * libro ese día (la deuda sube o baja). Sin diferencia, no hay asiento y devuelve `null`.
 */
export function postBalanceSet(
  db: Db,
  loan: LoanRow,
  set: { on: string; pendingCents: number },
  ctx: EntryContext,
): string | null {
  const drop = loanDebtCents(db, loan.accountId, set.on) - set.pendingCents;
  if (drop === 0) return null;
  const id = ctx.newId();
  saveEntry(db, transfer(loan, id, set.on, `Ajuste del saldo de ${loan.name}`, drop));
  return id;
}

// ---------------------------------------------------------------------------
// Pagos reales (P3): se reescriben asientos del banco ya importados (`updateEntry`, regla 7)
// ---------------------------------------------------------------------------

/**
 * La contrapartida de todo gasto aún sin categoría (la de `import/bank-movements.ts`; se repite aquí
 * para no crear un ciclo con él). Recibe los intereses y, cuando vuelve la parte de la otra persona, lo que resta.
 */
export const EXPENSE_COUNTERPART_ACCOUNT_ID = "sin-categoria-gastos";

type Split = JournalEntry["splits"][number];

/**
 * Una cuota pagada: `banco −pago`, `deuda +capital` (la deuda baja) y, si hay intereses,
 * `gasto +intereses`. Con la categoría del préstamo, así la cuota entera cuenta como gasto del mes
 * en «Préstamos» y la deuda baja solo por el capital.
 */
export function asInstallment(
  loan: LoanRow,
  entry: JournalEntry,
  parts: { principalCents: number; interestCents: number },
  explanation: string,
  now: string,
): JournalEntry {
  const own = entry.splits[0] as Split;
  const splits: Split[] = [own, { accountId: loan.accountId, amountCents: parts.principalCents }];
  if (parts.interestCents !== 0) {
    splits.push({ accountId: EXPENSE_COUNTERPART_ACCOUNT_ID, amountCents: parts.interestCents });
  }
  return withChanges(entry, {
    type: "WITHDRAWAL",
    status: "POSTED",
    categoryId: loan.categoryId,
    categorySource: "RULE",
    ruleId: undefined,
    reviewedAt: entry.reviewedAt ?? now,
    explanation,
    splits,
  });
}

/**
 * Lo que devuelve la otra persona (su parte de la reforma): no es un ingreso, resta del
 * gasto de «Préstamos». `banco +X`, `gasto −X`, con la categoría del préstamo.
 */
export function asCompensation(
  loan: LoanRow,
  entry: JournalEntry,
  explanation: string,
  now: string,
): JournalEntry {
  const own = entry.splits[0] as Split;
  return withChanges(entry, {
    type: "DEPOSIT",
    status: "POSTED",
    categoryId: loan.categoryId,
    categorySource: "RULE",
    ruleId: undefined,
    reviewedAt: entry.reviewedAt ?? now,
    explanation,
    splits: [own, { accountId: EXPENSE_COUNTERPART_ACCOUNT_ID, amountCents: -own.amountCents }],
  });
}

/** Un pago extra: va entero a capital. Es una transferencia a la deuda: ni gasto ni ingreso. */
export function asPrepayment(
  loan: LoanRow,
  entry: JournalEntry,
  explanation: string,
  now: string,
): JournalEntry {
  const own = entry.splits[0] as Split;
  return withChanges(entry, {
    type: "TRANSFER",
    status: "POSTED",
    categoryId: undefined,
    categorySource: undefined,
    ruleId: undefined,
    reviewedAt: entry.reviewedAt ?? now,
    explanation,
    splits: [own, { accountId: loan.accountId, amountCents: -own.amountCents }],
  });
}

/** Intereses sueltos (los iniciales de la reforma, por ejemplo): todo gasto del préstamo. */
export function asInterest(
  loan: LoanRow,
  entry: JournalEntry,
  explanation: string,
  now: string,
): JournalEntry {
  return withChanges(entry, {
    status: "POSTED",
    categoryId: loan.categoryId,
    categorySource: "RULE",
    ruleId: undefined,
    reviewedAt: entry.reviewedAt ?? now,
    explanation,
  });
}

/** Un cargo que no cuadra: se queda como está en el libro, fuera de «sin categoría», con su frase. */
export function asFlagged(entry: JournalEntry, explanation: string, now: string): JournalEntry {
  return withChanges(entry, { reviewedAt: entry.reviewedAt ?? now, explanation });
}
