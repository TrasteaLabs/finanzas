/**
 * Lectura y escritura de los préstamos, sus tramos de comisión y los eventos que rehacen su cuadro
 * (encargo 006, P2). Solo SQL: el cálculo vive en `@finanzas/ledger-engine` y los asientos, en
 * `ledger.ts`.
 */
import type { FeeTier, LoanEvent, LoanTerms } from "@finanzas/schema";
import type { Db } from "../db/db";

/** Un préstamo tal como se guarda: sus condiciones y cómo se reconocen sus pagos. */
export interface LoanRow {
  id: string;
  name: string;
  lender: string;
  /** La cuenta de deuda (`LIABILITY`) del libro. */
  accountId: string;
  /** La cuenta del banco desde la que se paga. */
  payAccountId: string;
  /** La categoría de gasto del préstamo, dentro del grupo «Préstamos». */
  categoryId: string;
  terms: LoanTerms;
  /** Mi parte, en % (100 = entero). */
  sharePct: number;
  conceptPattern: string;
  compensationPattern: string | null;
  compensationName: string | null;
  createdAt: string;
  /** El día en que se dio por pagado, o `null` si sigue vivo. */
  closedOn: string | null;
  /** Si es la deuda de la vivienda (la hipoteca). */
  securesHome: boolean;
}

interface Row {
  id: string;
  name: string;
  lender: string;
  account_id: string;
  pay_account_id: string;
  category_id: string;
  principal_cents: number;
  signed_on: string;
  first_due_on: string;
  term_months: number;
  rate_e6: number;
  due_rule: LoanTerms["dueRule"];
  due_day: number | null;
  business_day: LoanTerms["businessDay"];
  day_count: LoanTerms["dayCount"];
  adjustment: LoanTerms["adjustment"];
  concept_pattern: string;
  share_bp: number;
  compensation_pattern: string | null;
  compensation_name: string | null;
  created_at: string;
  closed_on: string | null;
  secures_home: number;
}

const toLoan = (r: Row): LoanRow => ({
  id: r.id,
  name: r.name,
  lender: r.lender,
  accountId: r.account_id,
  payAccountId: r.pay_account_id,
  categoryId: r.category_id,
  terms: {
    principalCents: r.principal_cents,
    signedOn: r.signed_on,
    firstDueOn: r.first_due_on,
    termMonths: r.term_months,
    rateE6: r.rate_e6,
    dueRule: r.due_rule,
    dueDay: r.due_day,
    businessDay: r.business_day,
    dayCount: r.day_count,
    adjustment: r.adjustment,
  },
  sharePct: r.share_bp / 100,
  conceptPattern: r.concept_pattern,
  compensationPattern: r.compensation_pattern,
  compensationName: r.compensation_name,
  createdAt: r.created_at,
  closedOn: r.closed_on,
  securesHome: r.secures_home === 1,
});

/**
 * Versión de la base desde la que existen las tablas de los préstamos (V11). Las pruebas de
 * migración importan en bases más viejas con el importador de hoy: ahí los pasos de préstamos no
 * hacen nada.
 */
const LOAN_SCHEMA_VERSION = 11;

export function loanSchemaReady(db: Db): boolean {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version >= LOAN_SCHEMA_VERSION;
}

export function getLoan(db: Db, id: string): LoanRow | undefined {
  const row = db.prepare("SELECT * FROM loans WHERE id = ?").get(id) as Row | undefined;
  return row ? toLoan(row) : undefined;
}

/** Todos los préstamos, por nombre. */
export function listLoans(db: Db): LoanRow[] {
  const rows = db.prepare("SELECT * FROM loans ORDER BY name, id").all() as unknown as Row[];
  return rows.map(toLoan);
}

/** Los ids de las cuentas de deuda: no son dinero y no salen en Cuentas ni suman en el saldo total. */
export function loanAccountIds(db: Db): Set<string> {
  const rows = db.prepare("SELECT account_id AS id FROM loans").all() as Array<{ id: string }>;
  return new Set(rows.map((r) => r.id));
}

export function saveLoan(db: Db, loan: LoanRow, tiers: readonly FeeTier[]): void {
  const t = loan.terms;
  db.prepare(
    `INSERT INTO loans (id, name, lender, account_id, pay_account_id, category_id, principal_cents,
       signed_on, first_due_on, term_months, rate_e6, due_rule, due_day, business_day, day_count,
       adjustment, concept_pattern, share_bp, compensation_pattern, compensation_name, created_at,
       closed_on, secures_home)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    loan.id,
    loan.name,
    loan.lender,
    loan.accountId,
    loan.payAccountId,
    loan.categoryId,
    t.principalCents,
    t.signedOn,
    t.firstDueOn,
    t.termMonths,
    t.rateE6,
    t.dueRule,
    t.dueDay,
    t.businessDay,
    t.dayCount,
    t.adjustment,
    loan.conceptPattern,
    Math.round(loan.sharePct * 100),
    loan.compensationPattern,
    loan.compensationName,
    loan.createdAt,
    loan.closedOn,
    loan.securesHome ? 1 : 0,
  );
  const insert = db.prepare(
    `INSERT INTO loan_fee_tiers (loan_id, position, pct_e6, basis, from_months, to_months, is_max)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  tiers.forEach((tier, i) => {
    insert.run(
      loan.id,
      i,
      tier.pctE6,
      tier.basis,
      tier.fromMonths,
      tier.toMonths,
      tier.isMax ? 1 : 0,
    );
  });
}

/**
 * Guarda el nombre, el concepto y el día de cobro (024). La cuenta de deuda y la categoría que se
 * crearon con el préstamo llevan su nombre: si siguen llamándose igual, cambian con él.
 */
export function updateLoan(db: Db, loan: LoanRow, oldName: string): void {
  const t = loan.terms;
  db.prepare(
    `UPDATE loans SET name = ?, concept_pattern = ?, first_due_on = ?, due_rule = ?, due_day = ?
     WHERE id = ?`,
  ).run(loan.name, loan.conceptPattern, t.firstDueOn, t.dueRule, t.dueDay, loan.id);
  if (loan.name === oldName) return;
  db.prepare("UPDATE accounts SET name = ? WHERE id = ? AND name = ?").run(
    loan.name,
    loan.accountId,
    oldName,
  );
  db.prepare("UPDATE categories SET name = ? WHERE id = ? AND name = ?").run(
    loan.name,
    loan.categoryId,
    oldName,
  );
}

/** Las cuotas ya reconocidas, con el día en que se cobraron. */
export function installmentPayments(
  db: Db,
  loanId: string,
): Array<{ installment: number; on: string }> {
  return db
    .prepare(
      `SELECT p.installment AS installment, COALESCE(e.settled_date, substr(e.occurred_at, 1, 10)) AS "on"
       FROM loan_payments p JOIN journal_entries e ON e.id = p.entry_id
       WHERE p.loan_id = ? AND p.kind = 'INSTALLMENT' AND p.installment IS NOT NULL`,
    )
    .all(loanId) as Array<{ installment: number; on: string }>;
}

const dayBefore = (iso: string) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * La fecha de un saldo puesto o de una amortización cuando las cuotas pasan de `before` a `after`.
 * El cuadro los coloca por fecha entre dos cuotas: si la suya los dejaría entre otras dos (y una
 * cuota se descontaría dos veces), pasa a la más cercana que los deja en su sitio.
 *
 * El sitio lo dicen los cargos reconocidos: va tras la última cuota cobrada hasta ese día y antes de
 * la primera cobrada después. Las fechas viejas no valen, que pueden ser justo lo que se corrige;
 * solo cuentan cuando no hay ningún cargo.
 */
export function keepPlace(
  on: string,
  before: readonly string[],
  after: readonly string[],
  payments: ReadonlyArray<{ installment: number; on: string }> = [],
): string {
  // Cuántas cuotas van antes: al menos `min` y, si se sabe, como mucho `max`.
  let min = before.filter((d) => d <= on).length;
  let max: number | undefined = min;
  if (payments.length > 0) {
    const paid = payments.filter((p) => p.on <= on).map((p) => p.installment);
    const later = payments.filter((p) => p.on > on).map((p) => p.installment);
    max = later.length > 0 ? Math.min(...later) - 1 : undefined;
    // Sin cargos de antes, el historial empieza después: las cuotas anteriores ya iban dentro.
    min = paid.length > 0 ? Math.max(...paid) : (max as number);
  }
  const from = after[min - 1];
  const to = max === undefined ? undefined : after[max];
  if (from !== undefined && on < from) return from;
  if (to !== undefined && on >= to) return dayBefore(to);
  return on;
}

/**
 * Las fechas de las cuotas pasan de `before` a `after` (mismo orden) en lo ya apuntado: los pagos,
 * los cambios de tipo, los saldos puestos y las amortizaciones que cambiarían de sitio
 * (`keepPlace`) y los avisos resueltos de «no ha llegado». Los que seguían abiertos se quitan:
 * quien llama vuelve a buscarlos con las fechas nuevas.
 */
export function moveDueDates(
  db: Db,
  loanId: string,
  before: readonly string[],
  after: readonly string[],
): void {
  db.prepare(
    "DELETE FROM loan_review_items WHERE loan_id = ? AND kind = 'MISSED' AND status = 'OPEN'",
  ).run(loanId);
  const items = db
    .prepare("SELECT id, due_on FROM loan_review_items WHERE loan_id = ? AND kind = 'MISSED'")
    .all(loanId) as Array<{ id: string; due_on: string }>;
  const moveItem = db.prepare("UPDATE loan_review_items SET due_on = ? WHERE id = ?");
  for (const item of items) {
    const on = after[before.indexOf(item.due_on)];
    if (on !== undefined) moveItem.run(on, item.id);
  }
  const movePayment = db.prepare(
    "UPDATE loan_payments SET due_on = ? WHERE loan_id = ? AND kind = 'INSTALLMENT' AND installment = ?",
  );
  const moveRate = db.prepare(
    "UPDATE loan_events SET effective_on = ? WHERE loan_id = ? AND kind = 'RATE_CHANGE' AND installment = ?",
  );
  after.forEach((on, i) => {
    movePayment.run(on, loanId, i + 1);
    moveRate.run(on, loanId, i + 1);
  });
  const dated = db
    .prepare(
      "SELECT rowid AS row, effective_on AS day FROM loan_events WHERE loan_id = ? AND kind <> 'RATE_CHANGE'",
    )
    .all(loanId) as Array<{ row: number; day: string }>;
  const payments = installmentPayments(db, loanId);
  const moveEvent = db.prepare("UPDATE loan_events SET effective_on = ? WHERE rowid = ?");
  const placed = dated
    .map((e) => ({ ...e, on: keepPlace(e.day, before, after, payments) }))
    .sort((a, b) => a.day.localeCompare(b.day) || a.row - b.row);
  for (const e of placed) if (e.on !== e.day) moveEvent.run(e.on, e.row);

  // Dos que eran de días distintos pueden acabar el mismo día, y ahí manda el orden de apuntado: si
  // va al revés que sus fechas de antes, se reordenan (o una amortización se restaría dos veces).
  const swapped = placed.some((e, i) => {
    const prev = placed[i - 1];
    return prev !== undefined && prev.on === e.on && prev.row > e.row;
  });
  if (!swapped) return;
  const renumber = db.prepare("UPDATE loan_events SET rowid = ? WHERE rowid = ?");
  const rows = placed.map((e) => e.row).sort((a, b) => a - b);
  for (const e of placed) renumber.run(-e.row, e.row);
  placed.forEach((e, i) => {
    renumber.run(rows[i] as number, -e.row);
  });
}

/** Da el préstamo por pagado el día `closedOn`, o lo reabre con `null`. */
export function closeLoan(db: Db, id: string, closedOn: string | null): void {
  db.prepare("UPDATE loans SET closed_on = ? WHERE id = ?").run(closedOn, id);
}

/** Marca o desmarca el préstamo como la deuda de la vivienda. */
export function setSecuresHome(db: Db, id: string, securesHome: boolean): void {
  db.prepare("UPDATE loans SET secures_home = ? WHERE id = ?").run(securesHome ? 1 : 0, id);
}

/** Los tramos de la comisión por amortizar antes, en el orden en que se escribieron. */
export function feeTiers(db: Db, loanId: string): FeeTier[] {
  const rows = db
    .prepare(
      `SELECT pct_e6, basis, from_months, to_months, is_max FROM loan_fee_tiers
       WHERE loan_id = ? ORDER BY position`,
    )
    .all(loanId) as Array<{
    pct_e6: number;
    basis: FeeTier["basis"];
    from_months: number;
    to_months: number | null;
    is_max: number;
  }>;
  return rows.map((r) => ({
    pctE6: r.pct_e6,
    basis: r.basis,
    fromMonths: r.from_months,
    toMonths: r.to_months,
    isMax: r.is_max === 1,
  }));
}

interface EventRow {
  kind: LoanEvent["kind"];
  effective_on: string;
  installment: number | null;
  rate_e6: number | null;
  amount_cents: number | null;
  mode: "REDUCE_PAYMENT" | "REDUCE_TERM" | null;
}

/** Los eventos que rehacen el cuadro, en el orden en que se apuntaron. */
export function loanEvents(db: Db, loanId: string): LoanEvent[] {
  const rows = db
    .prepare(
      `SELECT kind, effective_on, installment, rate_e6, amount_cents, mode FROM loan_events
       WHERE loan_id = ? ORDER BY rowid`,
    )
    .all(loanId) as unknown as EventRow[];
  return rows.map((r): LoanEvent => {
    if (r.kind === "RATE_CHANGE") {
      return {
        kind: "RATE_CHANGE",
        fromInstallment: r.installment as number,
        rateE6: r.rate_e6 as number,
      };
    }
    if (r.kind === "PREPAYMENT") {
      return {
        kind: "PREPAYMENT",
        on: r.effective_on,
        amountCents: r.amount_cents as number,
        mode: r.mode as "REDUCE_PAYMENT" | "REDUCE_TERM",
      };
    }
    return { kind: "BALANCE_SET", on: r.effective_on, pendingCents: r.amount_cents as number };
  });
}

export interface LoanEventRecord {
  id: string;
  loanId: string;
  /** El día desde el que vale (en un cambio de tipo, el vencimiento de su cuota). */
  effectiveOn: string;
  event: LoanEvent;
  /** El asiento que lo acompaña (el ajuste de un saldo puesto), si lo hay. */
  entryId: string | null;
  createdAt: string;
}

export function addLoanEvent(db: Db, rec: LoanEventRecord): void {
  const e = rec.event;
  db.prepare(
    `INSERT INTO loan_events (id, loan_id, kind, effective_on, installment, rate_e6, amount_cents,
       mode, entry_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    rec.id,
    rec.loanId,
    e.kind,
    rec.effectiveOn,
    e.kind === "RATE_CHANGE" ? e.fromInstallment : null,
    e.kind === "RATE_CHANGE" ? e.rateE6 : null,
    e.kind === "PREPAYMENT" ? e.amountCents : e.kind === "BALANCE_SET" ? e.pendingCents : null,
    e.kind === "PREPAYMENT" ? e.mode : null,
    rec.entryId,
    rec.createdAt,
  );
}

// ---------------------------------------------------------------------------
// Pagos reconocidos y avisos de la cola (encargo 006, P3)
// ---------------------------------------------------------------------------

export type PaymentKind =
  | "OPENING"
  | "BALANCE_SET"
  | "INSTALLMENT"
  | "PREPAYMENT"
  | "INTEREST"
  | "COMPENSATION";

export interface LoanPayment {
  entryId: string;
  loanId: string;
  kind: PaymentKind;
  installment: number | null;
  dueOn: string | null;
  createdAt: string;
}

/** Apunta que un asiento es un pago (o una compensación) de un préstamo. */
export function recordPayment(db: Db, p: LoanPayment): void {
  db.prepare(
    `INSERT INTO loan_payments (entry_id, loan_id, kind, installment, due_on, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(p.entryId, p.loanId, p.kind, p.installment, p.dueOn, p.createdAt);
}

export function paymentOf(db: Db, entryId: string): LoanPayment | undefined {
  const r = db
    .prepare(
      `SELECT entry_id, loan_id, kind, installment, due_on, created_at FROM loan_payments
       WHERE entry_id = ?`,
    )
    .get(entryId) as
    | {
        entry_id: string;
        loan_id: string;
        kind: PaymentKind;
        installment: number | null;
        due_on: string | null;
        created_at: string;
      }
    | undefined;
  return r
    ? {
        entryId: r.entry_id,
        loanId: r.loan_id,
        kind: r.kind,
        installment: r.installment,
        dueOn: r.due_on,
        createdAt: r.created_at,
      }
    : undefined;
}

/** Los pagos de un préstamo, por tipo (o todos), de más viejo a más nuevo. */
export function loanPayments(db: Db, loanId: string, kind?: PaymentKind): LoanPayment[] {
  const rows = db
    .prepare(
      `SELECT entry_id FROM loan_payments WHERE loan_id = ? AND (? IS NULL OR kind = ?)
       ORDER BY created_at, entry_id`,
    )
    .all(loanId, kind ?? null, kind ?? null) as Array<{ entry_id: string }>;
  return rows.flatMap((r) => {
    const p = paymentOf(db, r.entry_id);
    return p ? [p] : [];
  });
}

export function deletePayment(db: Db, entryId: string): void {
  db.prepare("DELETE FROM loan_payments WHERE entry_id = ?").run(entryId);
}

/** Las cuotas del cuadro que ya tienen su pago en el libro. */
export function paidInstallments(db: Db, loanId: string): Set<number> {
  const rows = db
    .prepare(
      "SELECT installment FROM loan_payments WHERE loan_id = ? AND kind = 'INSTALLMENT' AND installment IS NOT NULL",
    )
    .all(loanId) as Array<{ installment: number }>;
  return new Set(rows.map((r) => r.installment));
}

export type ReviewItemKind = "UNMATCHED" | "MISSED" | "RECLASSIFY";

export interface ReviewItemRow {
  id: string;
  loanId: string;
  entryId: string | null;
  kind: ReviewItemKind;
  dueOn: string | null;
  expectedCents: number | null;
  explanation: string;
  status: "OPEN" | "RESOLVED";
  /** JSON de lo que se hizo (para deshacerlo), o `null` si está abierto. */
  resolution: string | null;
  createdAt: string;
  decidedAt: string | null;
}

interface ItemSql {
  id: string;
  loan_id: string;
  entry_id: string | null;
  kind: ReviewItemKind;
  due_on: string | null;
  expected_cents: number | null;
  explanation: string;
  status: "OPEN" | "RESOLVED";
  resolution: string | null;
  created_at: string;
  decided_at: string | null;
}

const toItem = (r: ItemSql): ReviewItemRow => ({
  id: r.id,
  loanId: r.loan_id,
  entryId: r.entry_id,
  kind: r.kind,
  dueOn: r.due_on,
  expectedCents: r.expected_cents,
  explanation: r.explanation,
  status: r.status,
  resolution: r.resolution,
  createdAt: r.created_at,
  decidedAt: r.decided_at,
});

/** Un aviso abierto no se repite para el mismo cargo o la misma cuota. */
export function addReviewItem(
  db: Db,
  item: Omit<ReviewItemRow, "status" | "resolution" | "decidedAt">,
): boolean {
  const existing = db
    .prepare(
      `SELECT 1 FROM loan_review_items WHERE loan_id = ? AND kind = ?
         AND ((entry_id IS NOT NULL AND entry_id = ?) OR (entry_id IS NULL AND due_on = ?))`,
    )
    .get(item.loanId, item.kind, item.entryId, item.dueOn);
  if (existing !== undefined) return false;
  db.prepare(
    `INSERT INTO loan_review_items (id, loan_id, entry_id, kind, due_on, expected_cents, explanation,
       status, resolution, created_at, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN', NULL, ?, NULL)`,
  ).run(
    item.id,
    item.loanId,
    item.entryId,
    item.kind,
    item.dueOn,
    item.expectedCents,
    item.explanation,
    item.createdAt,
  );
  return true;
}

export function getReviewItem(db: Db, id: string): ReviewItemRow | undefined {
  const r = db.prepare("SELECT * FROM loan_review_items WHERE id = ?").get(id) as
    | ItemSql
    | undefined;
  return r ? toItem(r) : undefined;
}

/** Los avisos abiertos, por fecha de creación. */
export function openReviewItems(db: Db): ReviewItemRow[] {
  const rows = db
    .prepare("SELECT * FROM loan_review_items WHERE status = 'OPEN' ORDER BY created_at, id")
    .all() as unknown as ItemSql[];
  return rows.map(toItem);
}

export function resolveReviewItem(db: Db, id: string, resolution: string, now: string): void {
  db.prepare(
    "UPDATE loan_review_items SET status = 'RESOLVED', resolution = ?, decided_at = ? WHERE id = ?",
  ).run(resolution, now, id);
}

export function reopenReviewItem(db: Db, id: string): void {
  db.prepare(
    "UPDATE loan_review_items SET status = 'OPEN', resolution = NULL, decided_at = NULL WHERE id = ?",
  ).run(id);
}

/** Una cuota que ha llegado resuelve sola su aviso de «no ha llegado». */
export function autoResolveMissed(db: Db, loanId: string, dueOn: string, now: string): void {
  db.prepare(
    `UPDATE loan_review_items SET status = 'RESOLVED', resolution = '{"auto":"PAID"}', decided_at = ?
     WHERE loan_id = ? AND kind = 'MISSED' AND due_on = ? AND status = 'OPEN'`,
  ).run(now, loanId, dueOn);
}

/** Quita un evento (al deshacer una amortización). */
export function deleteLoanEventByEntry(db: Db, entryId: string): void {
  db.prepare("DELETE FROM loan_events WHERE entry_id = ?").run(entryId);
}
