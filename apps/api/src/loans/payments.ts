/**
 * Cada pago baja la deuda (encargo 006, P3; H3, H4, H8). Al entrar movimientos del banco
 * (`finishBankMovements`, antes de las reglas y de `proposeTransfers`):
 *
 *  - un cargo con el concepto de un préstamo, de la cuenta con la que se paga, que cuadra con su
 *    cuota (± 10 céntimos, de 5 días antes a 10 después) se reescribe como cuota: capital contra la
 *    deuda, intereses aparte (los del cuadro) y la cuota entera como gasto de «Préstamos». Sin cola;
 *  - si no cuadra (otro importe, una segunda cuota del mes, fuera de plazo), el cargo se queda en el
 *    libro y sale en la cola con una frase;
 *  - una entrada con el concepto de la devolución (la parte de la otra persona) resta del gasto del préstamo
 *    (no es ingreso);
 *  - una cuota que no ha llegado 5 días hábiles después de su vencimiento sale en la cola (una sola
 *    vez). No se inventa nada.
 *
 * Los pagos de los padres son transferencias a una cuenta que no es mía: el asiento queda con la
 * cuenta de deuda (también propia) como segunda pata, así `detectTransfers` (que exige una sola pata
 * propia) nunca los toma por una transferencia entre mis cuentas (R11).
 *
 * Toda escritura va por `updateEntry` (`assertBalanced`, regla 7).
 */
import {
  buildSchedule,
  businessDaysBetween,
  daysBetween,
  matchInstallment,
  splitPayment,
} from "@finanzas/ledger-engine";
import { formatCents, type JournalEntry, type ScheduleRow } from "@finanzas/schema";
import type { Db } from "../db/db";
import { normalizeConcept } from "../fund/config";
import { loadAccounts, loadEntry, updateEntry } from "../import/ledger";
import {
  asCompensation,
  asFlagged,
  asInstallment,
  EXPENSE_COUNTERPART_ACCOUNT_ID,
  loanDebtCents,
} from "./ledger";
import {
  addReviewItem,
  autoResolveMissed,
  closeLoan,
  type LoanRow,
  listLoans,
  loanEvents,
  loanSchemaReady,
  paidInstallments,
  paymentOf,
  recordPayment,
} from "./store";

/** Días hábiles tras el vencimiento a los que una cuota sin cargo sale en la cola. */
export const MISSED_AFTER_BUSINESS_DAYS = 5;

const SHORT_MONTHS = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];
/** «5 nov» a partir de una fecha ISO. */
export const shortDate = (iso: string): string =>
  `${Number(iso.slice(8, 10))} ${SHORT_MONTHS[Number(iso.slice(5, 7)) - 1]}`;

export const entryDate = (e: JournalEntry): string => e.settledDate ?? e.occurredAt.slice(0, 10);

const affectsBalance = (e: JournalEntry): boolean =>
  e.status === "POSTED" || e.status === "RECONCILED";

/** El asiento tiene la forma de un movimiento del banco: cuenta propia + contrapartida. */
function twoSplits(e: JournalEntry): JournalEntry["splits"][number] | undefined {
  const [own, counterpart, ...rest] = e.splits;
  return own && counterpart && rest.length === 0 ? own : undefined;
}

const hasConcept = (description: string, pattern: string): boolean =>
  normalizeConcept(description).includes(normalizeConcept(pattern));

/** Lo que hace falta saber de un préstamo para reconocer sus pagos. */
export interface LoanState {
  loan: LoanRow;
  rows: ScheduleRow[];
  /** Cuotas ya pagadas o cubiertas por el saldo puesto a mano. */
  paid: Set<number>;
  /** Cuentas de dinero (activos): las que pueden recibir la devolución. */
  assetIds: ReadonlySet<string>;
}

/** El estado de un préstamo para casar pagos: su cuadro actual y lo que ya está pagado. */
export function loanState(db: Db, loan: LoanRow, assetIds: ReadonlySet<string>): LoanState {
  const events = loanEvents(db, loan.id);
  const rows = buildSchedule(loan.terms, events);
  const paid = paidInstallments(db, loan.id);
  const lastSet = events.filter((e) => e.kind === "BALANCE_SET").at(-1);
  if (lastSet) for (const r of rows) if (r.dueOn <= lastSet.on) paid.add(r.n);
  return { loan, rows, paid, assetIds };
}

export function assetAccountIds(db: Db): Set<string> {
  return new Set(
    loadAccounts(db)
      .filter((a) => a.type === "ASSET" && !a.archived)
      .map((a) => a.id),
  );
}

export type Classification =
  | { kind: "NONE" }
  | {
      kind: "INSTALLMENT";
      row: ScheduleRow;
      paidCents: number;
      principalCents: number;
      interestCents: number;
    }
  | { kind: "COMPENSATION" }
  | {
      kind: "UNMATCHED";
      reason: "AMOUNT" | "DATE" | "ALL_PAID";
      paidCents: number;
      expectedCents: number | null;
      dueOn: string | null;
    };

/** La cuota sin pagar más cercana a una fecha (de 5 días antes a 10 después), si la hay. */
function nearestUnpaid(state: LoanState, date: string): ScheduleRow | undefined {
  return state.rows
    .filter((r) => !state.paid.has(r.n))
    .map((r) => ({ r, days: daysBetween(r.dueOn, date) }))
    .filter((c) => c.days >= -5 && c.days <= 10)
    .sort((a, b) => Math.abs(a.days) - Math.abs(b.days))[0]?.r;
}

/** Qué es un asiento del banco respecto a un préstamo, sin tocar nada. */
export function classifyEntry(state: LoanState, entry: JournalEntry): Classification {
  const own = twoSplits(entry);
  if (!own || !affectsBalance(entry) || entry.type === "TRANSFER") return { kind: "NONE" };
  const { loan } = state;
  if (
    own.amountCents < 0 &&
    own.accountId === loan.payAccountId &&
    hasConcept(entry.description, loan.conceptPattern)
  ) {
    const paidCents = -own.amountCents;
    const date = entryDate(entry);
    const match = matchInstallment(state.rows, state.paid, { date, amountCents: paidCents });
    if (match.n !== null) {
      const row = state.rows.find((r) => r.n === match.n) as ScheduleRow;
      const { principalCents, interestCents } = splitPayment(row, paidCents);
      return { kind: "INSTALLMENT", row, paidCents, principalCents, interestCents };
    }
    const near = match.reason === "AMOUNT" ? nearestUnpaid(state, date) : undefined;
    return {
      kind: "UNMATCHED",
      reason: match.reason,
      paidCents,
      expectedCents: near?.paymentCents ?? null,
      dueOn: near?.dueOn ?? null,
    };
  }
  if (
    own.amountCents > 0 &&
    loan.compensationPattern !== null &&
    state.assetIds.has(own.accountId) &&
    hasConcept(entry.description, loan.compensationPattern)
  ) {
    return { kind: "COMPENSATION" };
  }
  return { kind: "NONE" };
}

/** La frase de un cargo que no cuadra con ninguna cuota. */
export function unmatchedPhrase(
  loan: LoanRow,
  c: Extract<Classification, { kind: "UNMATCHED" }>,
  date: string,
): string {
  const paid = formatCents(c.paidCents);
  if (c.reason === "AMOUNT" && c.expectedCents !== null) {
    const base = `La cuota de «${loan.name}» fue ${paid} y se esperaba ${formatCents(c.expectedCents)}.`;
    return c.paidCents > c.expectedCents
      ? `${base} Parece un pago extra: ¿es amortización?`
      : `${base} ¿Es la cuota, son intereses o es otra cosa?`;
  }
  if (c.reason === "ALL_PAID") {
    return `Hay un cargo de «${loan.name}» de ${paid} el ${shortDate(date)} y ya están pagadas todas sus cuotas. ¿Es una amortización o son intereses?`;
  }
  return `Hay un cargo de «${loan.name}» de ${paid} el ${shortDate(date)} y no encuentro ninguna cuota sin pagar cerca de esa fecha. ¿Es una amortización, son intereses o no es del préstamo?`;
}

export interface ApplyContext {
  now: string;
  newId: () => string;
}

/** Quita las propuestas de transferencia sin decidir de un asiento que ya es un pago de préstamo. */
function dropProposedTransfers(db: Db, entryId: string): void {
  db.prepare(
    `DELETE FROM transfer_candidates WHERE status = 'PROPOSED'
       AND (outgoing_entry_id = ? OR incoming_entry_id = ?)`,
  ).run(entryId, entryId);
}

/** Reescribe un cargo como la cuota `row` y lo apunta como pago. */
export function applyInstallment(
  db: Db,
  state: LoanState,
  entry: JournalEntry,
  c: Extract<Classification, { kind: "INSTALLMENT" }>,
  ctx: ApplyContext,
): void {
  const { loan } = state;
  const explanation = `Cuota ${c.row.n} de «${loan.name}»: capital ${formatCents(c.principalCents)} e intereses ${formatCents(c.interestCents)}.`;
  updateEntry(
    db,
    asInstallment(
      loan,
      entry,
      { principalCents: c.principalCents, interestCents: c.interestCents },
      explanation,
      ctx.now,
    ),
  );
  dropProposedTransfers(db, entry.id);
  recordPayment(db, {
    entryId: entry.id,
    loanId: loan.id,
    kind: "INSTALLMENT",
    installment: c.row.n,
    dueOn: c.row.dueOn,
    createdAt: ctx.now,
  });
  state.paid.add(c.row.n);
  autoResolveMissed(db, loan.id, c.row.dueOn, ctx.now);
  if (loanDebtCents(db, loan.accountId) === 0) closeLoan(db, loan.id, entryDate(entry));
}

/** Reescribe una entrada como la devolución de la otra persona. */
export function applyCompensation(
  db: Db,
  state: LoanState,
  entry: JournalEntry,
  ctx: ApplyContext,
): void {
  const { loan } = state;
  const who = loan.compensationName ?? "La otra persona";
  const explanation = `${who} devuelve su parte de «${loan.name}»: resta de las cuotas, no es un ingreso.`;
  updateEntry(db, asCompensation(loan, entry, explanation, ctx.now));
  dropProposedTransfers(db, entry.id);
  recordPayment(db, {
    entryId: entry.id,
    loanId: loan.id,
    kind: "COMPENSATION",
    installment: null,
    dueOn: null,
    createdAt: ctx.now,
  });
}

/** Un cargo que no cuadra: se queda en el libro, fuera de «sin categoría», y sale en la cola. */
export function applyUnmatched(
  db: Db,
  state: LoanState,
  entry: JournalEntry,
  c: Extract<Classification, { kind: "UNMATCHED" }>,
  ctx: ApplyContext,
): void {
  const phrase = unmatchedPhrase(state.loan, c, entryDate(entry));
  updateEntry(db, asFlagged(entry, phrase, ctx.now));
  addReviewItem(db, {
    id: ctx.newId(),
    loanId: state.loan.id,
    entryId: entry.id,
    kind: "UNMATCHED",
    dueOn: c.dueOn,
    expectedCents: c.expectedCents,
    explanation: phrase,
    createdAt: ctx.now,
  });
}

export interface LoanMovementsResult {
  installments: number;
  compensations: number;
  toReview: number;
}

/**
 * Reconoce los pagos de préstamo entre los asientos nuevos (`newEntryIds`), por orden de fecha.
 * Los ya reconocidos y los que no tienen la forma de un movimiento del banco se saltan.
 */
export function classifyLoanMovements(
  db: Db,
  input: { newEntryIds: ReadonlySet<string>; now: string; newId: () => string },
): LoanMovementsResult {
  const result: LoanMovementsResult = { installments: 0, compensations: 0, toReview: 0 };
  if (!loanSchemaReady(db)) return result;
  const loans = listLoans(db).filter((l) => l.closedOn === null);
  if (loans.length === 0 || input.newEntryIds.size === 0) return result;
  const assets = assetAccountIds(db);
  const states = loans.map((l) => loanState(db, l, assets));
  const entries = [...input.newEntryIds]
    .flatMap((id) => {
      const e = loadEntry(db, id);
      return e ? [e] : [];
    })
    .sort((a, b) =>
      entryDate(a) < entryDate(b) ? -1 : entryDate(a) > entryDate(b) ? 1 : a.id < b.id ? -1 : 1,
    );
  const ctx = { now: input.now, newId: input.newId };
  for (const entry of entries) {
    if (paymentOf(db, entry.id) !== undefined || entry.categorySource === "MANUAL") continue;
    // Si dos préstamos comparten cuenta y concepto, gana el que lo casa como cuota; después, la
    // devolución; y solo si ninguno lo casa, el primero que lo reclama lo manda a la cola.
    const found = states.map((state) => ({ state, c: classifyEntry(state, entry) }));
    const best =
      found.find((f) => f.c.kind === "INSTALLMENT") ??
      found.find((f) => f.c.kind === "COMPENSATION") ??
      found.find((f) => f.c.kind === "UNMATCHED");
    if (!best) continue;
    const { state, c } = best;
    if (c.kind === "INSTALLMENT") {
      applyInstallment(db, state, entry, c, ctx);
      result.installments++;
    } else if (c.kind === "COMPENSATION") {
      applyCompensation(db, state, entry, ctx);
      result.compensations++;
    } else if (c.kind === "UNMATCHED") {
      applyUnmatched(db, state, entry, c, ctx);
      result.toReview++;
    }
  }
  return result;
}

/**
 * Las cuotas que no han llegado: sin pago, con el vencimiento a `MISSED_AFTER_BUSINESS_DAYS` días
 * hábiles o más, y posteriores al último saldo puesto a mano (lo anterior ya está cubierto). Cada
 * una sale en la cola una sola vez. Devuelve cuántos avisos nuevos. No inventa pagos.
 */
export function checkMissedInstallments(
  db: Db,
  input: { today: string; now: string; newId: () => string },
): number {
  let created = 0;
  if (!loanSchemaReady(db)) return created;
  const assets = assetAccountIds(db);
  for (const loan of listLoans(db)) {
    if (loan.closedOn !== null) continue;
    const state = loanState(db, loan, assets);
    for (const row of state.rows) {
      if (state.paid.has(row.n) || row.dueOn >= input.today) continue;
      if (businessDaysBetween(row.dueOn, input.today) < MISSED_AFTER_BUSINESS_DAYS) continue;
      const explanation = `La cuota de «${loan.name}» del ${shortDate(row.dueOn)} no ha llegado (se esperaban ${formatCents(row.paymentCents)}). ¿Se retrasó el banco o la pagaste de otra forma?`;
      const added = addReviewItem(db, {
        id: input.newId(),
        loanId: loan.id,
        entryId: null,
        kind: "MISSED",
        dueOn: row.dueOn,
        expectedCents: row.paymentCents,
        explanation,
        createdAt: input.now,
      });
      if (added) created++;
    }
  }
  return created;
}

export { EXPENSE_COUNTERPART_ACCOUNT_ID };
