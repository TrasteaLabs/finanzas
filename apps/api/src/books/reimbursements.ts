/**
 * Devoluciones enganchadas a un gasto (encargo 014, bloque 2): «me devolvieron mi parte por Bizum».
 *
 * - `POST /api/reimbursements`: engancha un ingreso a un gasto. Los dos asentados (`POSTED` o
 *   `RECONCILED`), ninguno una transferencia entre cuentas propias. La suma no pasa del gasto ni
 *   del ingreso (`reimbursementProblem`). No crea asientos ni cambia importes: es una relación. El
 *   ingreso sin categoría queda revisado (sale de la cola). No crea regla: el siguiente Bizum de
 *   esa persona puede ser de otra cosa (la única excepción a «una corrección crea una regla»).
 * - `DELETE /api/reimbursements/:id`: lo desengancha; un ingreso sin categoría y sin más enganches
 *   vuelve a la cola.
 * - `GET /api/entries/:id/reimbursement-candidates`: los gastos candidatos de un ingreso.
 *
 * Las cifras netas (gasto e ingreso) se calculan en un solo sitio: `ledgerRows` de `dashboard.ts`.
 */
import {
  type Reimbursement,
  reimbursementCandidates,
  reimbursementProblem,
} from "@finanzas/ledger-engine";
import type {
  CreateReimbursementRequest,
  ReimbursementCandidatesResponse,
  ReimbursementResponse,
} from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { loadEntry, updateEntry } from "../import/ledger";
import {
  EFFECTIVE_DATE_SQL,
  getEntryRow,
  IN_PROPOSED_PAIR_SQL,
  selectEntryRows,
  toSummary,
  withChanges,
} from "./entries";
import { conflict, invalid, notFound } from "./errors";

/** Todos los enganches (para el cálculo neto). */
/** La marca que deja el enganche en el ingreso que saca de Revisión. */
const LINK_NOTE = "Devolución enganchada a un gasto.";

export function allReimbursements(db: Db): Reimbursement[] {
  return db
    .prepare(
      "SELECT income_entry_id AS incomeEntryId, expense_entry_id AS expenseEntryId, amount_cents AS cents FROM reimbursements",
    )
    .all() as unknown as Reimbursement[];
}

const linkedSum = (db: Db, column: "income_entry_id" | "expense_entry_id", id: string) =>
  (
    db
      .prepare(`SELECT COALESCE(SUM(amount_cents), 0) AS n FROM reimbursements WHERE ${column} = ?`)
      .get(id) as { n: number }
  ).n;

/** Asiento que puede llevar un enganche: asentado, no transferencia ni parte de una propuesta. */
function usable(db: Db, id: string, role: "ingreso" | "gasto") {
  const row = getEntryRow(db, id);
  if (row.status !== "POSTED" && row.status !== "RECONCILED") {
    throw conflict(`El ${role} aún no está asentado: revísalo primero.`);
  }
  if (row.type === "TRANSFER") {
    throw conflict("Es una transferencia entre cuentas propias: no se engancha como devolución.");
  }
  if (selectEntryRows(db, `e.id = ? AND ${IN_PROPOSED_PAIR_SQL}`, [id]).length > 0) {
    throw conflict("Está en una transferencia propuesta: confírmala o recházala primero.");
  }
  if (row.excluded_at !== null) {
    throw conflict(`El ${role} está fuera del análisis: vuelve a meterlo antes de atarlo.`);
  }
  return row;
}

export function createReimbursement(
  db: Db,
  request: CreateReimbursementRequest,
  ctx: { id: string; now: string },
): ReimbursementResponse {
  const income = usable(db, request.incomeEntryId, "ingreso");
  const expense = usable(db, request.expenseEntryId, "gasto");
  if (income.amount_cents <= 0) throw invalid("La devolución tiene que ser un ingreso.");
  if (expense.amount_cents >= 0) throw invalid("Solo se engancha a un gasto.");
  const exists = db
    .prepare("SELECT 1 FROM reimbursements WHERE income_entry_id = ? AND expense_entry_id = ?")
    .get(income.id, expense.id);
  if (exists) throw conflict("Ese ingreso ya está enganchado a ese gasto.");

  const incomeCents = income.amount_cents;
  const expenseCents = -expense.amount_cents;
  const linkedFromIncomeCents = linkedSum(db, "income_entry_id", income.id);
  const linkedToExpenseCents = linkedSum(db, "expense_entry_id", expense.id);
  if (request.cents === undefined && linkedToExpenseCents >= expenseCents) {
    throw conflict("Ese gasto ya está devuelto entero.");
  }
  const cents =
    request.cents ??
    Math.min(incomeCents - linkedFromIncomeCents, expenseCents - linkedToExpenseCents);
  const problem = reimbursementProblem({
    expenseCents,
    incomeCents,
    linkedToExpenseCents,
    linkedFromIncomeCents,
    cents,
  });
  if (problem !== null) throw invalid(problem);

  db.prepare(
    "INSERT INTO reimbursements (id, income_entry_id, expense_entry_id, amount_cents, created_at) VALUES (?, ?, ?, ?, ?)",
  ).run(ctx.id, income.id, expense.id, cents, ctx.now);

  // El ingreso sin categoría sale de la cola: ya está decidido qué es.
  if (income.category_id === null && income.reviewed_at === null) {
    const entry = loadEntry(db, income.id);
    if (entry) updateEntry(db, withChanges(entry, { reviewedAt: ctx.now, explanation: LINK_NOTE }));
    db.prepare(
      "UPDATE category_proposals SET status = 'REJECTED', resolved_at = ? WHERE entry_id = ? AND status = 'PENDING'",
    ).run(ctx.now, income.id);
  }
  return { id: ctx.id, incomeEntryId: income.id, expenseEntryId: expense.id, cents };
}

export function deleteReimbursement(db: Db, id: string): void {
  const link = db
    .prepare("SELECT income_entry_id AS income FROM reimbursements WHERE id = ?")
    .get(id) as { income: string } | undefined;
  if (!link) throw notFound("Ese enganche no existe.");
  db.prepare("DELETE FROM reimbursements WHERE id = ?").run(id);
  if (linkedSum(db, "income_entry_id", link.income) > 0) return;
  // Vuelve a Revisión solo si fue un enganche quien lo sacó (lleva su marca): uno que ya se había
  // ignorado antes de engancharlo sigue fuera.
  const entry = loadEntry(db, link.income);
  if (entry && entry.categoryId === undefined && entry.explanation === LINK_NOTE) {
    updateEntry(db, withChanges(entry, { reviewedAt: undefined, explanation: undefined }));
  }
}

/** Cuántos gastos candidatos se devuelven como mucho. */
const MAX_CANDIDATES = 8;

export function candidatesFor(db: Db, incomeId: string): ReimbursementCandidatesResponse {
  const income = getEntryRow(db, incomeId);
  if (income.amount_cents <= 0) throw invalid("Solo un ingreso puede ser una devolución.");
  const remainingCents = income.amount_cents - linkedSum(db, "income_entry_id", income.id);
  if (remainingCents <= 0) return { remainingCents: 0, candidates: [] };
  const rows = selectEntryRows(
    db,
    `e.status IN ('POSTED', 'RECONCILED') AND e.type <> 'TRANSFER' AND s0.amount_cents < 0
       AND e.excluded_at IS NULL AND NOT ${IN_PROPOSED_PAIR_SQL}
       AND ${EFFECTIVE_DATE_SQL} <= ? AND ${EFFECTIVE_DATE_SQL} >= date(?, '-45 days')`,
    [income.effective_date, income.effective_date],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ranked = reimbursementCandidates(
    { date: income.effective_date, cents: remainingCents },
    rows.map((r) => ({
      entryId: r.id,
      date: r.effective_date,
      cents: -r.amount_cents,
      linkedCents: r.reimbursed_cents ?? 0,
    })),
  );
  return {
    remainingCents,
    candidates: ranked.slice(0, MAX_CANDIDATES).map((c) => ({
      entry: toSummary(byId.get(c.entryId) as NonNullable<ReturnType<typeof byId.get>>),
      share: c.share,
      remainingCents: c.cents - c.linkedCents,
    })),
  };
}
