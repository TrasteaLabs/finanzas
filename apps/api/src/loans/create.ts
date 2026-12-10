/**
 * Alta de un préstamo, cambio del tipo aplicado y ajuste del saldo (encargo 006, P2; H1 y H7).
 *
 * Las funciones que escriben no abren transacción: lo hace quien las llama (la API), así nada
 * queda a medias. Toda validación va antes de la primera escritura.
 *
 * «Lo que calcula la app» es lo que dice el cuadro del contrato a esa fecha (`pendingOn`): lo que
 * debería quedar si se hubieran pagado todas las cuotas en su día. El libro, en cambio, queda
 * siempre con el saldo que dice el usuario (el asiento de ajuste cubre la diferencia).
 */
import { buildSchedule, pendingOn } from "@finanzas/ledger-engine";
import {
  Account,
  type BalanceSetRequest,
  type LoanDetail,
  type LoanInput,
  type LoanPreview,
  type RateChangeRequest,
  type RateChangeResult,
} from "@finanzas/schema";
import { invalid, notFound } from "../books/errors";
import type { Db } from "../db/db";
import { LOAN_GROUP } from "../db/migrations";
import { getAccount, saveAccount } from "../import/ledger";
import { loanDetail } from "./detail";
import { postBalanceSet, postOpening } from "./ledger";
import { previewReclassify, reclassifyLoanHistory } from "./reclassify";
import { addLoanEvent, closeLoan, getLoan, type LoanRow, loanEvents, saveLoan } from "./store";

export interface LoanContext {
  /** Hoy en Madrid (YYYY-MM-DD). */
  today: string;
  /** Instante actual (ISO). */
  now: string;
  /** Id nuevo para asientos y eventos. */
  newId: () => string;
  /**
   * Carpeta donde dejar la copia de la base antes de reescribir el historial. Solo se usa si no hay
   * una transacción abierta (`VACUUM` no puede ir dentro de una): la API hace la copia antes.
   */
  backupDir?: string | undefined;
}

function requireLoan(db: Db, id: string): LoanRow {
  const loan = getLoan(db, id);
  if (!loan) throw notFound(`No existe el préstamo ${id}.`);
  return loan;
}

/** Un `RangeError` del cálculo del cuadro es un dato que no vale: 400 con su frase. */
function schedule(...args: Parameters<typeof buildSchedule>) {
  try {
    return buildSchedule(...args);
  } catch (error) {
    if (error instanceof RangeError) {
      throw invalid(`No puedo calcular el cuadro con esos datos: ${error.message}`);
    }
    throw error;
  }
}

/** Un saldo mayor que 0 de después de la última cuota no tiene cuadro al que aplicarse. */
function checkWithinSchedule(rows: ReturnType<typeof buildSchedule>, on: string, cents: number) {
  const last = rows.at(-1);
  if (cents > 0 && (last === undefined || on >= last.dueOn)) {
    throw invalid("Ese saldo es de después de la última cuota del cuadro: no puedo aplicarlo.");
  }
}

function checkInput(db: Db, input: LoanInput): void {
  const pay = getAccount(db, input.payAccountId);
  if (pay?.type !== "ASSET" || pay.archived) {
    throw invalid("No encuentro la cuenta desde la que pagas el préstamo.");
  }
  checkWithinSchedule(schedule(input.terms), input.statedPending.on, input.statedPending.cents);
}

function preview(
  rows: ReturnType<typeof buildSchedule>,
  on: string,
  statedCents: number,
): LoanPreview {
  const computed = pendingOn(rows, on);
  return {
    computedPendingCents: computed,
    statedPendingCents: statedCents,
    diffCents: statedCents - computed,
    matchedPayments: 0,
    toReview: 0,
  };
}

/** «La app calculaba X; tú dices Y» antes de guardar el alta. No escribe nada. */
export function previewLoan(db: Db, input: LoanInput): LoanPreview {
  checkInput(db, input);
  return {
    ...preview(schedule(input.terms), input.statedPending.on, input.statedPending.cents),
    ...previewReclassify(db, input),
  };
}

const slug = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "prestamo";

function uniqueId(db: Db, base: string): string {
  const taken = (id: string) =>
    getLoan(db, id) !== undefined ||
    getAccount(db, `loan-${id}`) !== undefined ||
    db.prepare("SELECT 1 FROM categories WHERE id = ?").get(`prestamo-${id}`) !== undefined;
  let id = base;
  for (let n = 2; taken(id); n++) id = `${base}-${n}`;
  return id;
}

/** Pone la deuda en su saldo a esa fecha y lo apunta como evento (a 0 da el préstamo por pagado). */
function applyBalance(
  db: Db,
  loan: LoanRow,
  set: { on: string; pendingCents: number },
  ctx: LoanContext,
): void {
  const entryId = postBalanceSet(db, loan, set, ctx);
  addLoanEvent(db, {
    id: ctx.newId(),
    loanId: loan.id,
    effectiveOn: set.on,
    event: { kind: "BALANCE_SET", on: set.on, pendingCents: set.pendingCents },
    entryId,
    createdAt: ctx.now,
  });
  closeLoan(db, loan.id, set.pendingCents === 0 ? set.on : null);
}

/**
 * Da de alta el préstamo: su cuenta de deuda, su categoría dentro de «Préstamos», sus tramos de
 * comisión, el capital inicial a la fecha de firma y el saldo que dice el usuario (la deuda queda
 * exactamente en ese saldo). Devuelve la ficha.
 */
export function createLoan(db: Db, input: LoanInput, ctx: LoanContext): LoanDetail {
  checkInput(db, input);
  schedule(input.terms);
  const id = uniqueId(db, slug(input.name));
  const accountId = `loan-${id}`;
  const categoryId = `prestamo-${id}`;

  saveAccount(
    db,
    Account.parse({
      id: accountId,
      name: input.name,
      type: "LIABILITY",
      institution: input.lender,
      openingDate: input.terms.signedOn,
    }),
  );
  db.prepare(
    `INSERT OR IGNORE INTO categories (id, name, kind, parent_id, color, position)
     VALUES (?, ?, ?, NULL, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories))`,
  ).run(LOAN_GROUP.id, LOAN_GROUP.name, LOAN_GROUP.kind, LOAN_GROUP.color);
  db.prepare(
    `INSERT INTO categories (id, name, kind, parent_id, color, position)
     VALUES (?, ?, 'EXPENSE', ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM categories))`,
  ).run(categoryId, input.name, LOAN_GROUP.id, LOAN_GROUP.color);

  const loan: LoanRow = {
    id,
    name: input.name,
    lender: input.lender,
    accountId,
    payAccountId: input.payAccountId,
    categoryId,
    terms: input.terms,
    sharePct: input.sharePct,
    conceptPattern: input.conceptPattern,
    compensationPattern: input.compensationPattern,
    compensationName: input.compensationName,
    createdAt: ctx.now,
    closedOn: null,
    securesHome: input.securesHome,
  };
  saveLoan(db, loan, input.feeTiers);
  postOpening(db, loan, ctx);
  // H6: lo ya importado desde la firma se reescribe (con copia antes) y lo dudoso va a la cola.
  reclassifyLoanHistory(db, id, { backupDir: ctx.backupDir, now: ctx.now, newId: ctx.newId });
  applyBalance(
    db,
    loan,
    { on: input.statedPending.on, pendingCents: input.statedPending.cents },
    ctx,
  );
  return loanDetail(db, id, ctx.today);
}

/**
 * Cambio del tipo aplicado (H7: la bonificación de cada semestre) desde la cuota `fromInstallment`:
 * mismo plazo, cuota nueva, y lo anterior no cambia. Sin `confirm`, solo enseña las dos cuotas.
 * Avisa (`rewritesPast`) si esa cuota ya venció: el cuadro se rehace desde ahí.
 */
export function changeRate(
  db: Db,
  id: string,
  req: RateChangeRequest,
  ctx: LoanContext,
): RateChangeResult {
  const loan = requireLoan(db, id);
  const events = loanEvents(db, id);
  const before = schedule(loan.terms, events);
  const row = before[req.fromInstallment - 1];
  if (!row) throw invalid(`El préstamo no tiene la cuota ${req.fromInstallment}.`);
  const event = {
    kind: "RATE_CHANGE",
    fromInstallment: req.fromInstallment,
    rateE6: req.rateE6,
  } as const;
  const after = schedule(loan.terms, [...events, event]);
  if (req.confirm) {
    addLoanEvent(db, {
      id: ctx.newId(),
      loanId: id,
      effectiveOn: row.dueOn,
      event,
      entryId: null,
      createdAt: ctx.now,
    });
  }
  return {
    paymentBeforeCents: row.paymentCents,
    paymentAfterCents: (after[req.fromInstallment - 1] ?? row).paymentCents,
    rewritesPast: row.dueOn <= ctx.today,
    applied: req.confirm,
  };
}

/**
 * Ajusta el saldo pendiente: dice la diferencia con lo que calcula el cuadro y, con `confirm`, deja
 * la deuda del libro en ese saldo a esa fecha y rehace el cuadro desde ahí (mismo final).
 */
export function setBalance(
  db: Db,
  id: string,
  req: BalanceSetRequest,
  ctx: LoanContext,
): LoanPreview {
  const loan = requireLoan(db, id);
  if (req.on < loan.terms.signedOn) {
    throw invalid("El saldo pendiente no puede ser de antes de la firma.");
  }
  if (req.pendingCents > loan.terms.principalCents) {
    throw invalid("El saldo pendiente no puede ser mayor que el capital inicial.");
  }
  const events = loanEvents(db, id);
  const lastSet = events.filter((e) => e.kind === "BALANCE_SET").at(-1);
  if (lastSet && req.on < lastSet.on) {
    throw invalid(`Ya hay un saldo puesto el ${lastSet.on}: el nuevo no puede ser de antes.`);
  }
  const rows = schedule(loan.terms, events);
  checkWithinSchedule(rows, req.on, req.pendingCents);
  const result = preview(rows, req.on, req.pendingCents);
  if (req.confirm) applyBalance(db, loan, { on: req.on, pendingCents: req.pendingCents }, ctx);
  return result;
}
