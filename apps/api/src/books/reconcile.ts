/**
 * Conciliación borrador (notificación) ↔ asiento del extracto (fase 3b, requisitos 7 y 8).
 *
 * - Candidatos: borradores (`DRAFT`, o `PENDING_REVIEW` sin pareja propuesta) frente a asientos
 *   `POSTED` del extracto de la misma cuenta y el mismo importe, sin pareja propuesta ni rechazada
 *   entre ellos. Decide `reconcileDraft` (ventana [−5, +1], MERGE con parecido ≥ 0,8).
 * - El parecido de un borrador con eventos de dos apps es el mayor de sus comercios.
 * - Uno a uno y determinista: primero los MERGE, por parecido descendente, luego menos días de
 *   diferencia, luego fecha e id.
 * - MERGE: se queda el asiento del banco (`RECONCILED`) con el `occurredAt` y los eventos del
 *   borrador; el borrador se borra. REVIEW: pareja `PROPOSED` y el borrador a `PENDING_REVIEW`.
 * - Huérfano: si el extracto de la cuenta ya pasa del día del borrador + 5 y sigue sin pareja, el
 *   borrador va a revisión con una explicación.
 *
 * `ledger-engine` no cambia: aquí solo se eligen parejas y se guardan, con `updateEntry` (R7).
 */
import { dayNumber, reconcileDraft } from "@finanzas/ledger-engine";
import { formatCents, type JournalEntry } from "@finanzas/schema";
import type { EntrySummary, ReviewMatch } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { getAccount, loadEntry, updateEntry } from "../import/ledger";
import { draftExplanation } from "../ingest/explain";
import {
  getEntrySummary,
  IN_PROPOSED_MATCH_SQL,
  NOTIFICATION_ORIGIN_SQL,
  withChanges,
} from "./entries";
import { conflict, notFound } from "./errors";

/** Días que el extracto tiene que pasar del borrador para darlo por huérfano (ventana + 1). */
const ORPHAN_DAYS = 6;

interface Pick {
  draft: JournalEntry;
  bank: JournalEntry;
  decision: "MERGE" | "REVIEW";
  similarity: number;
  dayOffset: number;
  explanation: string;
}

export interface ReconcileResult {
  /** Borrador fundido → asiento del banco. */
  merged: Map<string, string>;
  proposed: number;
}

const ids = (rows: unknown): string[] => (rows as Array<{ id: string }>).map((r) => r.id);

/** Borradores que pueden buscar pareja (sin una propuesta pendiente). */
function openDraftIds(db: Db, accountIds?: ReadonlySet<string>): string[] {
  const rows = ids(
    db
      .prepare(
        `SELECT e.id, s0.account_id FROM journal_entries e
         JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
         WHERE e.status IN ('DRAFT', 'PENDING_REVIEW') AND ${NOTIFICATION_ORIGIN_SQL}
           AND NOT ${IN_PROPOSED_MATCH_SQL}
         ORDER BY e.id`,
      )
      .all()
      .filter(
        (r) => accountIds === undefined || accountIds.has((r as { account_id: string }).account_id),
      ),
  );
  return rows;
}

/** Asientos del extracto libres con esa cuenta e importe. */
function bankCandidateIds(db: Db, accountId: string, amountCents: number): string[] {
  return ids(
    db
      .prepare(
        `SELECT e.id FROM journal_entries e
         JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
         WHERE s0.account_id = ? AND s0.amount_cents = ? AND e.status = 'POSTED'
           AND NOT ${NOTIFICATION_ORIGIN_SQL} AND NOT ${IN_PROPOSED_MATCH_SQL}
         ORDER BY e.id`,
      )
      .all(accountId, amountCents),
  );
}

/** Comercios del borrador: su descripción y la de cada notificación fundida en él. */
function draftDescriptions(db: Db, draft: JournalEntry): string[] {
  const rows = db
    .prepare(
      `SELECT se.description FROM entry_staging_events l
       JOIN staging_events se ON se.id = l.staging_event_id
       WHERE l.entry_id = ? AND se.description IS NOT NULL ORDER BY se.id`,
    )
    .all(draft.id) as unknown as Array<{ description: string }>;
  return [...new Set([draft.description, ...rows.map((r) => r.description)])];
}

function rejectedPairs(db: Db): Set<string> {
  const rows = db
    .prepare(
      "SELECT draft_entry_id AS d, bank_entry_id AS b FROM reconcile_candidates WHERE status = 'REJECTED'",
    )
    .all() as unknown as Array<{ d: string; b: string }>;
  return new Set(rows.map((r) => `${r.d}|${r.b}`));
}

const primary = (entry: JournalEntry) => entry.splits[0] as JournalEntry["splits"][number];
const bankDate = (entry: JournalEntry) => entry.settledDate ?? entry.occurredAt.slice(0, 10);

/** La mejor decisión entre un borrador y un asiento, probando cada comercio del borrador. */
function bestPick(draft: JournalEntry, descriptions: string[], bank: JournalEntry): Pick | null {
  let best: Pick | null = null;
  for (const description of descriptions) {
    const result = reconcileDraft({ ...draft, description }, bank);
    if (result.decision === "NONE") continue;
    const pick: Pick = {
      draft,
      bank,
      decision: result.decision,
      similarity: result.similarity ?? 0,
      dayOffset: result.dayOffset ?? 0,
      explanation: result.explanation,
    };
    if (best === null || comparePicks(pick, best) < 0) best = pick;
  }
  return best;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function comparePicks(a: Pick, b: Pick): number {
  return (
    (a.decision === b.decision ? 0 : a.decision === "MERGE" ? -1 : 1) ||
    b.similarity - a.similarity ||
    Math.abs(a.dayOffset) - Math.abs(b.dayOffset) ||
    cmp(a.draft.occurredAt, b.draft.occurredAt) ||
    cmp(a.draft.id, b.draft.id) ||
    cmp(bankDate(a.bank), bankDate(b.bank)) ||
    cmp(a.bank.id, b.bank.id)
  );
}

/**
 * Busca pareja a los borradores abiertos (de esas cuentas o de esos ids) y aplica MERGE o REVIEW.
 * Va dentro de la transacción de quien la llama.
 */
export function reconcile(
  db: Db,
  now: string,
  scope: { accountIds?: ReadonlySet<string>; draftIds?: ReadonlySet<string> } = {},
): ReconcileResult {
  const rejected = rejectedPairs(db);
  const picks: Pick[] = [];
  for (const draftId of openDraftIds(db, scope.accountIds)) {
    if (scope.draftIds !== undefined && !scope.draftIds.has(draftId)) continue;
    const draft = loadEntry(db, draftId);
    if (!draft) continue;
    const { accountId, amountCents } = primary(draft);
    const descriptions = draftDescriptions(db, draft);
    for (const bankId of bankCandidateIds(db, accountId, amountCents)) {
      if (rejected.has(`${draftId}|${bankId}`)) continue;
      const bank = loadEntry(db, bankId);
      if (!bank) continue;
      const pick = bestPick(draft, descriptions, bank);
      if (pick) picks.push(pick);
    }
  }
  picks.sort(comparePicks);

  const usedDrafts = new Set<string>();
  const usedBanks = new Set<string>();
  const merged = new Map<string, string>();
  let proposed = 0;
  for (const pick of picks) {
    if (usedDrafts.has(pick.draft.id) || usedBanks.has(pick.bank.id)) continue;
    usedDrafts.add(pick.draft.id);
    usedBanks.add(pick.bank.id);
    if (pick.decision === "MERGE") {
      mergeDraft(db, pick.draft.id, pick.bank.id);
      merged.set(pick.draft.id, pick.bank.id);
    } else {
      proposeMatch(db, pick, now);
      proposed++;
    }
  }
  return { merged, proposed };
}

function proposeMatch(db: Db, pick: Pick, now: string): void {
  const { draft, bank } = pick;
  db.prepare(
    `INSERT INTO reconcile_candidates (id, draft_entry_id, bank_entry_id, account_id, amount_cents,
       days_apart, similarity, explanation, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PROPOSED', ?)`,
  ).run(
    `rc_${draft.id}_${bank.id}`,
    draft.id,
    bank.id,
    primary(draft).accountId,
    primary(draft).amountCents,
    pick.dayOffset,
    pick.similarity,
    pick.explanation,
    now,
  );
  if (draft.status !== "PENDING_REVIEW") {
    updateEntry(db, withChanges(draft, { status: "PENDING_REVIEW" }));
  }
}

/**
 * Funde el borrador en el asiento del banco (decisión 4): manda el extracto (id, fecha de
 * liquidación, apuntes, descripción, categoría); del borrador se toman su `occurredAt` (R9), sus
 * eventos (`MATCHED`) y su categoría `MANUAL` si el banco no tiene. El borrador se borra.
 */
export function mergeDraft(db: Db, draftId: string, bankId: string): void {
  const draft = loadEntry(db, draftId);
  const bank = loadEntry(db, bankId);
  if (!draft || !bank) throw notFound("El borrador o el movimiento del banco ya no existen.");
  if (bank.status !== "POSTED") {
    throw conflict("El movimiento del banco ya está conciliado con otro pago.");
  }
  const manual =
    draft.categorySource === "MANUAL" && bank.categoryId === undefined && draft.categoryId
      ? { categoryId: draft.categoryId, categorySource: "MANUAL", ruleId: undefined }
      : {};
  updateEntry(
    db,
    withChanges(bank, { status: "RECONCILED", occurredAt: draft.occurredAt, ...manual }),
  );
  db.prepare("UPDATE entry_staging_events SET entry_id = ? WHERE entry_id = ?").run(
    bankId,
    draftId,
  );
  db.prepare(
    `UPDATE staging_events SET status = 'MATCHED', matched_entry_id = ?
     WHERE id IN (SELECT staging_event_id FROM entry_staging_events WHERE entry_id = ?)
       AND source = 'ANDROID'`,
  ).run(bankId, bankId);
  // Los apuntes del borrador se van con él (ON DELETE CASCADE).
  db.prepare("DELETE FROM journal_entries WHERE id = ?").run(draftId);
}

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Requisito 8: borradores que el extracto ya debería traer y no trae pasan a revisión. */
export function flagOrphans(db: Db, accountIds: ReadonlySet<string>): number {
  let flagged = 0;
  for (const accountId of accountIds) {
    const last = (
      db
        .prepare(
          `SELECT MAX(e.settled_date) AS d FROM journal_entries e
           JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
           WHERE s0.account_id = ? AND e.status IN ('POSTED', 'RECONCILED')
             AND NOT ${NOTIFICATION_ORIGIN_SQL}`,
        )
        .get(accountId) as { d: string | null }
    ).d;
    if (last === null) continue;
    const drafts = ids(
      db
        .prepare(
          `SELECT e.id FROM journal_entries e
           JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
           WHERE s0.account_id = ? AND e.status = 'DRAFT' AND ${NOTIFICATION_ORIGIN_SQL}
           ORDER BY e.id`,
        )
        .all(accountId),
    );
    const accountName = getAccount(db, accountId)?.name ?? accountId;
    for (const id of drafts) {
      const draft = loadEntry(db, id);
      if (!draft) continue;
      if (dayNumber(last) < dayNumber(draft.occurredAt.slice(0, 10)) + ORPHAN_DAYS) continue;
      const amount = formatCents(Math.abs(primary(draft).amountCents));
      updateEntry(
        db,
        withChanges(draft, {
          status: "PENDING_REVIEW",
          explanation: `El extracto de ${accountName} ya llega hasta ${dmy(last)} y no trae este pago de ${amount} en ${draft.description}. Si lo anulaste o era de otra cuenta, ignóralo.`,
        }),
      );
      flagged++;
    }
  }
  return flagged;
}

interface CandidateRow {
  id: string;
  draft_entry_id: string;
  bank_entry_id: string;
  days_apart: number;
  similarity: number;
  explanation: string;
  status: string;
  created_at: string;
}

function getCandidate(db: Db, id: string): CandidateRow {
  const row = db.prepare("SELECT * FROM reconcile_candidates WHERE id = ?").get(id) as
    | CandidateRow
    | undefined;
  if (!row) throw notFound(`No existe la pareja ${id}.`);
  if (row.status !== "PROPOSED") {
    throw conflict(
      `Esta pareja ya está ${row.status === "CONFIRMED" ? "confirmada" : "rechazada"}.`,
    );
  }
  return row;
}

/** Parejas propuestas, para la cola (`GET /api/review`). */
export function listMatches(db: Db): ReviewMatch[] {
  const rows = db
    .prepare("SELECT * FROM reconcile_candidates WHERE status = 'PROPOSED' ORDER BY created_at, id")
    .all() as unknown as CandidateRow[];
  return rows.map((r) => ({
    id: r.id,
    status: "PROPOSED",
    draft: getEntrySummary(db, r.draft_entry_id),
    bank: getEntrySummary(db, r.bank_entry_id),
    daysApart: r.days_apart,
    similarity: r.similarity,
    explanation: r.explanation,
    createdAt: r.created_at,
  }));
}

/** `POST /api/review/matches/:id/confirm`: funde como un MERGE. Devuelve el asiento del banco. */
export function confirmMatch(db: Db, id: string, now: string): EntrySummary {
  const row = getCandidate(db, id);
  db.prepare(
    "UPDATE reconcile_candidates SET status = 'CONFIRMED', decided_at = ? WHERE id = ?",
  ).run(now, id);
  mergeDraft(db, row.draft_entry_id, row.bank_entry_id);
  return getEntrySummary(db, row.bank_entry_id);
}

/**
 * `POST /api/review/matches/:id/reject`: el borrador vuelve a `DRAFT` y esa pareja no se vuelve a
 * proponer. Devuelve el borrador.
 */
export function rejectMatch(db: Db, id: string, now: string): EntrySummary {
  const row = getCandidate(db, id);
  db.prepare(
    "UPDATE reconcile_candidates SET status = 'REJECTED', decided_at = ? WHERE id = ?",
  ).run(now, id);
  const draft = loadEntry(db, row.draft_entry_id);
  if (!draft) throw notFound("El borrador ya no existe.");
  // Vuelve con su explicación de borrador (la de huérfano, si la tenía, ya no vale).
  const first = db
    .prepare(
      `SELECT se.package_name, se.raw_text FROM entry_staging_events l
       JOIN staging_events se ON se.id = l.staging_event_id
       WHERE l.entry_id = ? AND se.source = 'ANDROID' ORDER BY se.posted_at, se.id LIMIT 1`,
    )
    .get(draft.id) as { package_name: string; raw_text: string } | undefined;
  const explanation = first
    ? draftExplanation(first.package_name, draft.occurredAt, first.raw_text)
    : draft.explanation;
  updateEntry(db, withChanges(draft, { status: "DRAFT", explanation }));
  return getEntrySummary(db, draft.id);
}

/** Al borrar un borrador desde la cola, sus parejas pendientes desaparecen con él. */
export function dropDraftMatches(db: Db, draftId: string): void {
  db.prepare(
    "DELETE FROM reconcile_candidates WHERE draft_entry_id = ? AND status = 'PROPOSED'",
  ).run(draftId);
}
