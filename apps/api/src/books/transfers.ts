/**
 * Transferencias entre cuentas propias (regla 11, decisión 7 y requisito 3 de 2c).
 *
 * - Proponer: `detectTransfers` sobre los asientos asentados de cuentas propias que no son
 *   `TRANSFER`, sin categoría `MANUAL` y que no están en ningún par (propuesto, confirmado o
 *   rechazado). Así una pata nunca está en dos propuestas y un par rechazado no vuelve.
 * - Confirmar: cada pata conserva su asiento y su fecha; su contrapartida pasa a la cuenta puente
 *   y su tipo a `TRANSFER` (pasa por `assertBalanced`). Con el par completo el puente suma cero.
 * - Rechazar: el par queda `REJECTED` y sus patas se categorizan como cualquier otro movimiento.
 */
import { detectTransfers } from "@finanzas/ledger-engine";
import { TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import type { TransferProposal, TransferStatus } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { loadAccounts, loadEntries, loadEntry, updateEntry } from "../import/ledger";
import { getEntrySummary, withChanges } from "./entries";
import { conflict, notFound } from "./errors";
import { applyRules, listRules } from "./rules";

interface CandidateRow {
  id: string;
  outgoing_entry_id: string;
  incoming_entry_id: string;
  amount_cents: number;
  business_days_apart: number;
  status: string;
  created_at: string;
  decided_at: string | null;
  kind: "PAIR";
}

/** La nota de cada pata de un par propuesto que se confirma. */
export const CONFIRMED_PAIR_NOTE = "Transferencia entre cuentas propias, confirmada a mano.";

/** ¿Tiene una devolución enganchada (como ingreso o como gasto)? Entonces no es un traspaso. */
export function hasReimbursement(db: Db, entryId: string): boolean {
  const table = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'reimbursements'")
    .get();
  if (table === undefined) return false; // bases anteriores a la migración 20 (pruebas de migración)
  return (
    db
      .prepare(
        "SELECT 1 FROM reimbursements WHERE income_entry_id = ? OR expense_entry_id = ? LIMIT 1",
      )
      .get(entryId, entryId) !== undefined
  );
}

/** Los asientos fuera del análisis (020); vacío en una base anterior a la migración 23. */
function excludedIds(db: Db): Set<string> {
  const column = db
    .prepare("SELECT 1 FROM pragma_table_info('journal_entries') WHERE name = 'excluded_at'")
    .get();
  if (column === undefined) return new Set();
  return new Set(
    (
      db.prepare("SELECT id FROM journal_entries WHERE excluded_at IS NOT NULL").all() as Array<{
        id: string;
      }>
    ).map((r) => r.id),
  );
}

/** Id de una propuesta: una pata está como mucho en un par, así que basta con la salida. */
const candidateId = (outgoingEntryId: string) => `tc_${outgoingEntryId}`;

/** Busca transferencias nuevas y las guarda como `PROPOSED`. Devuelve cuántas. */
export function proposeTransfers(db: Db, now: string): number {
  const paired = new Set(
    (
      db
        .prepare("SELECT outgoing_entry_id AS a, incoming_entry_id AS b FROM transfer_candidates")
        .all() as unknown as Array<{ a: string; b: string }>
    ).flatMap((r) => [r.a, r.b]),
  );
  // Con una devolución enganchada no es un traspaso: confirmarlo dejaría el enganche huérfano. Uno
  // fuera del análisis (020) ya está decidido a mano: tampoco se propone.
  const excluded = excludedIds(db);
  const eligible = loadEntries(db).filter(
    (e) =>
      e.categorySource !== "MANUAL" &&
      !paired.has(e.id) &&
      !excluded.has(e.id) &&
      !hasReimbursement(db, e.id),
  );
  const pairs = detectTransfers(eligible, { accounts: loadAccounts(db) });
  const insert = db.prepare(
    `INSERT INTO transfer_candidates (id, outgoing_entry_id, incoming_entry_id, from_account_id,
       to_account_id, amount_cents, business_days_apart, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'PROPOSED', ?)`,
  );
  for (const p of pairs) {
    insert.run(
      candidateId(p.outgoingEntryId),
      p.outgoingEntryId,
      p.incomingEntryId,
      p.fromAccountId,
      p.toAccountId,
      p.amountCents,
      p.businessDaysApart,
      now,
    );
  }
  return pairs.length;
}

function toProposal(db: Db, r: CandidateRow): TransferProposal {
  return {
    id: r.id,
    status: r.status as TransferStatus,
    amountCents: r.amount_cents,
    businessDaysApart: r.business_days_apart,
    outgoing: getEntrySummary(db, r.outgoing_entry_id),
    incoming: getEntrySummary(db, r.incoming_entry_id),
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  };
}

/** Propuestas con ese estado, de la más reciente a la más antigua (fecha de la salida). */
export function listTransfers(db: Db, status: TransferStatus): TransferProposal[] {
  const rows = db
    .prepare(
      `SELECT t.* FROM transfer_candidates t
       JOIN journal_entries e ON e.id = t.outgoing_entry_id
       WHERE t.status = ?
       ORDER BY COALESCE(e.settled_date, substr(e.occurred_at, 1, 10)) DESC, t.id DESC`,
    )
    .all(status) as unknown as CandidateRow[];
  return rows.map((r) => toProposal(db, r));
}

function getCandidate(db: Db, id: string): CandidateRow {
  const row = db.prepare("SELECT * FROM transfer_candidates WHERE id = ?").get(id) as
    | CandidateRow
    | undefined;
  if (!row) throw notFound(`No existe la propuesta de transferencia ${id}.`);
  if (row.status !== "PROPOSED") {
    throw conflict(
      `Esta transferencia ya está ${row.status === "CONFIRMED" ? "confirmada" : "rechazada"}.`,
    );
  }
  return row;
}

function decide(db: Db, id: string, status: TransferStatus, now: string): TransferProposal {
  db.prepare("UPDATE transfer_candidates SET status = ?, decided_at = ? WHERE id = ?").run(
    status,
    now,
    id,
  );
  return toProposal(
    db,
    db.prepare("SELECT * FROM transfer_candidates WHERE id = ?").get(id) as unknown as CandidateRow,
  );
}

/** Confirma el par: cada pata pasa a `TRANSFER` contra la cuenta puente, con su misma fecha. */
export function confirmTransfer(db: Db, id: string, now: string): TransferProposal {
  const row = getCandidate(db, id);
  for (const entryId of [row.outgoing_entry_id, row.incoming_entry_id]) {
    const entry = loadEntry(db, entryId);
    if (!entry || (entry.status !== "POSTED" && entry.status !== "RECONCILED")) {
      throw conflict(`El movimiento ${entryId} ya no está asentado: no se puede confirmar.`);
    }
    const [own, counterpart, ...rest] = entry.splits;
    if (!own || !counterpart || rest.length > 0) {
      throw conflict(`El movimiento ${entryId} tiene más de una contrapartida.`);
    }
    if (hasReimbursement(db, entryId)) {
      throw conflict(`El movimiento ${entryId} tiene una devolución enganchada: quítala antes.`);
    }
    updateEntry(
      db,
      withChanges(entry, {
        type: "TRANSFER",
        categoryId: undefined,
        categorySource: undefined,
        ruleId: undefined,
        reviewedAt: now,
        explanation: CONFIRMED_PAIR_NOTE,
        splits: [own, { ...counterpart, accountId: TRANSFER_BRIDGE_ACCOUNT_ID }],
      }),
    );
  }
  return decide(db, id, "CONFIRMED", now);
}

/** Rechaza el par; sus patas pasan por las reglas como cualquier otro movimiento. */
export function rejectTransfer(db: Db, id: string, now: string): TransferProposal {
  const row = getCandidate(db, id);
  db.prepare("UPDATE transfer_candidates SET status = 'REJECTED', decided_at = ? WHERE id = ?").run(
    now,
    id,
  );
  applyRules(db, listRules(db), new Set([row.outgoing_entry_id, row.incoming_entry_id]));
  return decide(db, id, "REJECTED", now);
}
