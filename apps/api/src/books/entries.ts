/**
 * Lectura de movimientos para la API: `GET /api/entries` (filtros y cursor) y el detalle.
 *
 * Un movimiento se ve desde su cuenta propia: el apunte de la posición 0 (el banco) y su
 * contrapartida (posición 1). La fecha efectiva es la de liquidación si existe; si no, el día de
 * `occurredAt` (regla 9).
 */
import type { CategorizeInput } from "@finanzas/categorizer";
import { JournalEntry } from "@finanzas/schema";
import {
  type EntriesQuery,
  EntryDetail,
  type EntrySourceEvent,
  EntrySummary,
} from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { UNCATEGORIZED_REVENUE_ID } from "../import/bank-movements";
import { invalid, notFound } from "./errors";

/** Fecha efectiva de un asiento en SQL (regla 9). Usa el alias `e` de `journal_entries`. */
export const EFFECTIVE_DATE_SQL = "COALESCE(e.settled_date, substr(e.occurred_at, 1, 10))";

/** El asiento está en una propuesta de transferencia aún sin decidir. */
export const IN_PROPOSED_PAIR_SQL = `EXISTS (SELECT 1 FROM transfer_candidates t
  WHERE t.status = 'PROPOSED' AND (t.outgoing_entry_id = e.id OR t.incoming_entry_id = e.id))`;

/** El asiento `e` tiene algún evento de la bandeja de entrada que cumple `cond` (alias `se`). */
const hasEvent = (cond: string) => `EXISTS (SELECT 1 FROM entry_staging_events l
  JOIN staging_events se ON se.id = l.staging_event_id WHERE l.entry_id = e.id AND ${cond})`;

/**
 * Borrador de una notificación (fase 3b): solo tiene eventos del móvil. Al fundirse con el
 * extracto el asiento pasa a tener también el del fichero y deja de serlo.
 */
export const NOTIFICATION_ORIGIN_SQL = `(${hasEvent("se.source = 'ANDROID'")} AND NOT ${hasEvent("se.source <> 'ANDROID'")})`;

/** El borrador `e` está en una pareja con el extracto aún sin decidir. */
export const IN_PROPOSED_MATCH_SQL = `EXISTS (SELECT 1 FROM reconcile_candidates c
  WHERE c.status = 'PROPOSED' AND (c.draft_entry_id = e.id OR c.bank_entry_id = e.id))`;

/**
 * Movimientos a los que una regla puede poner categoría (requisito 4): sin categoría, que no son
 * `TRANSFER` ni están en una propuesta de transferencia. Una categoría `MANUAL` nunca se pisa
 * porque ya tiene categoría. Los borradores de notificaciones tampoco (3b: fuera de alcance), ni
 * un ingreso atado como devolución (020): ya está decidido qué es y, al desatarlo, tiene que volver
 * a la cola tal como estaba.
 */
export const RULE_APPLICABLE_SQL = `e.category_id IS NULL AND e.type <> 'TRANSFER' AND NOT ${IN_PROPOSED_PAIR_SQL} AND NOT ${NOTIFICATION_ORIGIN_SQL}
  AND NOT EXISTS (SELECT 1 FROM reimbursements r WHERE r.income_entry_id = e.id)`;

/**
 * Cola "sin categoría" (decisión 5): asentados, sin categoría, sin revisar, que no son
 * `TRANSFER` ni están en una propuesta de transferencia, ni fuera del análisis (020).
 */
export const UNCATEGORIZED_SQL = `e.status IN ('POSTED', 'RECONCILED') AND e.reviewed_at IS NULL AND e.excluded_at IS NULL AND ${RULE_APPLICABLE_SQL}`;

/**
 * Encargo 020: el gasto del que un ingreso atado como devolución toma la categoría: el primero al
 * que se ató que tiene categoría. Se calcula al leer, así que sigue al gasto si cambia y, al
 * desatar, el ingreso vuelve solo a la suya (que nunca se toca). Solo si está atado entero: uno
 * atado en parte es, en lo que sobra, un ingreso de verdad, y lleva (y se le cambia) la suya.
 * Usa el alias `e`.
 */
export const CATEGORY_FROM_SQL = `(SELECT r.expense_entry_id FROM reimbursements r
  JOIN journal_entries x ON x.id = r.expense_entry_id
  WHERE r.income_entry_id = e.id AND x.category_id IS NOT NULL
    AND (SELECT SUM(r2.amount_cents) FROM reimbursements r2 WHERE r2.income_entry_id = e.id)
      >= (SELECT s.amount_cents FROM splits s WHERE s.entry_id = e.id AND s.position = 0)
  ORDER BY r.created_at, r.id LIMIT 1)`;

/** La categoría que se ve (y por la que se filtra): la heredada del gasto atado, o la suya. */
export const SHOWN_CATEGORY_SQL = `COALESCE((SELECT x.category_id FROM journal_entries x
  WHERE x.id = ${CATEGORY_FROM_SQL}), e.category_id)`;

const SUMMARY_SELECT = `
SELECT e.id, e.type, e.status, e.occurred_at, e.settled_date, e.description,
       ${SHOWN_CATEGORY_SQL} AS category_id, ${CATEGORY_FROM_SQL} AS category_from,
       e.excluded_at, e.category_source, e.rule_id, e.reviewed_at, e.explanation,
       ${EFFECTIVE_DATE_SQL} AS effective_date, ${IN_PROPOSED_PAIR_SQL} AS transfer_proposed,
       s0.account_id AS account_id, s0.amount_cents AS amount_cents,
       s1.account_id AS counterpart_account_id,
       (SELECT se.raw_text FROM entry_staging_events l
          JOIN staging_events se ON se.id = l.staging_event_id
          WHERE l.entry_id = e.id ORDER BY se.source = 'ANDROID', se.id LIMIT 1) AS raw_text,
       CASE WHEN ${NOTIFICATION_ORIGIN_SQL} THEN 'NOTIFICATION' ELSE 'FILE' END AS origin,
       (e.inferred_from_entry_id IS NOT NULL AND e.status = 'POSTED') AS inferred,
       (SELECT SUM(r.amount_cents) FROM reimbursements r
          WHERE r.expense_entry_id = e.id OR r.income_entry_id = e.id) AS reimbursed_cents
FROM journal_entries e
JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
JOIN splits s1 ON s1.entry_id = e.id AND s1.position = 1`;

export interface EntryRow {
  id: string;
  type: string;
  status: string;
  occurred_at: string;
  settled_date: string | null;
  description: string;
  category_id: string | null;
  category_source: string | null;
  rule_id: string | null;
  reviewed_at: string | null;
  explanation: string | null;
  effective_date: string;
  account_id: string;
  amount_cents: number;
  counterpart_account_id: string;
  raw_text: string | null;
  origin: "FILE" | "NOTIFICATION";
  /** 1 si la app dedujo el asiento (encargo 003) y ningún extracto lo ha confirmado aún. */
  inferred: number;
  /** Céntimos enganchados como devolución (encargo 014), o `null`. */
  reimbursed_cents: number | null;
  /** El gasto atado del que hereda la categoría (020), o `null`. */
  category_from: string | null;
  /** Cuándo se sacó del análisis (020), o `null`. */
  excluded_at: string | null;
  /** 1 si está en un traspaso propuesto sin decidir (023). */
  transfer_proposed: number;
}

/** Filas de movimientos que cumplen `where` (SQL con el alias `e`), en el orden indicado. */
export function selectEntryRows(
  db: Db,
  where: string,
  params: ReadonlyArray<string | number> = [],
  tail = `ORDER BY effective_date DESC, e.id DESC`,
): EntryRow[] {
  return db
    .prepare(`${SUMMARY_SELECT} WHERE ${where} ${tail}`)
    .all(...params) as unknown as EntryRow[];
}

export function toSummary(row: EntryRow): EntrySummary {
  return EntrySummary.parse({
    id: row.id,
    type: row.type,
    status: row.status,
    occurredAt: row.occurred_at,
    ...(row.settled_date === null ? {} : { settledDate: row.settled_date }),
    effectiveDate: row.effective_date,
    description: row.description,
    accountId: row.account_id,
    amountCents: row.amount_cents,
    counterpartAccountId: row.counterpart_account_id,
    categoryId: row.category_id,
    categorySource: row.category_source,
    ruleId: row.rule_id,
    reviewedAt: row.reviewed_at,
    ...(row.explanation === null ? {} : { explanation: row.explanation }),
    origin: row.origin,
    ...(row.inferred === 1 ? { inferred: true } : {}),
    ...(row.reimbursed_cents ? { reimbursedCents: row.reimbursed_cents } : {}),
    ...(row.category_from === null ? {} : { categoryFromEntryId: row.category_from }),
    ...(row.excluded_at === null ? {} : { excludedFromAnalysis: true }),
    ...(row.transfer_proposed === 1 ? { transferProposed: true } : {}),
  });
}

/** Lo que el categorizador necesita de un movimiento. */
export function toCategorizeInput(row: EntryRow): CategorizeInput {
  return {
    accountId: row.account_id,
    amountCents: row.amount_cents,
    description: row.description,
    rawText: row.raw_text ?? row.description,
  };
}

export function getEntryRow(db: Db, id: string): EntryRow {
  const row = selectEntryRows(db, "e.id = ?", [id])[0];
  if (!row) throw notFound(`No existe el movimiento ${id}.`);
  return row;
}

export function getEntrySummary(db: Db, id: string): EntrySummary {
  return toSummary(getEntryRow(db, id));
}

/** La categoría pedida y todas las que cuelgan de ella (`UNION` no repite: un ciclo no se cuelga). */
const WITH_DETAILS_SQL = `WITH RECURSIVE tree(id) AS (
  SELECT ? UNION SELECT c.id FROM categories c JOIN tree ON c.parent_id = tree.id)
  SELECT id FROM tree`;

const DEFAULT_LIMIT = 100;

interface Cursor {
  date: string;
  id: string;
}

const encodeCursor = (c: Cursor) =>
  Buffer.from(JSON.stringify([c.date, c.id])).toString("base64url");

function decodeCursor(text: string): Cursor | undefined {
  try {
    const value: unknown = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
    if (
      Array.isArray(value) &&
      value.length === 2 &&
      typeof value[0] === "string" &&
      typeof value[1] === "string"
    ) {
      return { date: value[0], id: value[1] };
    }
  } catch {
    // Cae al `undefined` de abajo.
  }
  return undefined;
}

/** Escapa `%`, `_` y `\` para usar el texto dentro de un `LIKE ... ESCAPE '\'`. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Lo que cuenta en ingresos y gastos, como `ledgerRows` (023): asentado, sin traspasos (tampoco los
 * propuestos), dentro del análisis y sin los ingresos atados enteros a un gasto, que suman cero.
 */
const COUNTED_SQL = `e.status IN ('POSTED', 'RECONCILED') AND e.type <> 'TRANSFER'
  AND e.excluded_at IS NULL AND NOT ${IN_PROPOSED_PAIR_SQL}
  AND NOT EXISTS (SELECT 1 FROM reimbursements r WHERE r.income_entry_id = e.id
    GROUP BY r.income_entry_id HAVING SUM(r.amount_cents) >= s0.amount_cents)`;

/** Gasto o ingreso: lo dice su categoría y, sin ella, la contrapartida (como en el panel). */
const KIND_SQL = `COALESCE((SELECT c.kind FROM categories c WHERE c.id = e.category_id),
  CASE WHEN s1.account_id = '${UNCATEGORIZED_REVENUE_ID}' THEN 'INCOME' ELSE 'EXPENSE' END)`;

/** Los filtros de `GET /api/entries` en SQL (alias `e`, `s0` y `s1`); el cursor, si viene, también. */
export function entriesWhere(query: Omit<EntriesQuery, "limit">): {
  where: string;
  params: Array<string | number>;
} {
  // Los asientos internos de los préstamos (apertura y ajustes de saldo, contra `loan-equity`) no
  // son movimientos del usuario: no salen en ningún listado.
  const where: string[] = [
    "NOT EXISTS (SELECT 1 FROM splits sx WHERE sx.entry_id = e.id AND sx.account_id = 'loan-equity')",
  ];
  const params: Array<string | number> = [];
  if (query.from !== undefined) {
    where.push(`${EFFECTIVE_DATE_SQL} >= ?`);
    params.push(query.from);
  }
  if (query.to !== undefined) {
    where.push(`${EFFECTIVE_DATE_SQL} <= ?`);
    params.push(query.to);
  }
  if (query.accountId !== undefined) {
    where.push("s0.account_id = ?");
    params.push(query.accountId);
  }
  if (query.categoryId === "none") {
    // Como «Sin categoría» del mes (022): un traspaso, confirmado o propuesto, no lleva categoría.
    where.push(
      `${SHOWN_CATEGORY_SQL} IS NULL AND e.type <> 'TRANSFER' AND NOT ${IN_PROPOSED_PAIR_SQL}`,
    );
  } else if (query.categoryId !== undefined) {
    // Un grupo trae también lo de sus categorías de detalle, como el detalle del mes (022).
    where.push(`${SHOWN_CATEGORY_SQL} IN (${WITH_DETAILS_SQL})`);
    params.push(query.categoryId);
  }
  if (query.q !== undefined) {
    where.push(`fold(e.description) LIKE '%' || fold(?) || '%' ESCAPE '\\'`);
    params.push(escapeLike(query.q));
  }
  if (query.status !== undefined) {
    where.push("e.status = ?");
    params.push(query.status);
  }
  if (query.excluded !== undefined) where.push("e.excluded_at IS NOT NULL");
  if (query.flow !== undefined) {
    where.push(`${COUNTED_SQL} AND ${KIND_SQL} = ?`);
    params.push(query.flow);
  }
  if (query.cursor !== undefined) {
    const cursor = decodeCursor(query.cursor);
    if (!cursor) throw invalid("El cursor no es válido.");
    where.push(`(${EFFECTIVE_DATE_SQL} < ? OR (${EFFECTIVE_DATE_SQL} = ? AND e.id < ?))`);
    params.push(cursor.date, cursor.date, cursor.id);
  }
  return { where: where.join(" AND "), params };
}

/**
 * `GET /api/entries`: del más reciente al más antiguo por fecha efectiva (y por id dentro del
 * día). `nextCursor` apunta al siguiente de la última fila devuelta.
 */
export function listEntries(
  db: Db,
  query: EntriesQuery,
): { entries: EntrySummary[]; nextCursor: string | null } {
  const { where, params } = entriesWhere(query);
  const limit = query.limit ?? DEFAULT_LIMIT;
  const rows = selectEntryRows(
    db,
    where,
    [...params, limit + 1],
    "ORDER BY effective_date DESC, e.id DESC LIMIT ?",
  );
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    entries: page.map(toSummary),
    nextCursor:
      rows.length > limit && last ? encodeCursor({ date: last.effective_date, id: last.id }) : null,
  };
}

interface SourceEventRow {
  id: string;
  source: string;
  raw_text: string;
  captured_at: string;
  booking_date: string | null;
  value_date: string | null;
  import_batch_id: string | null;
}

/** `GET /api/entries/:id`: el movimiento con sus apuntes y el texto original de sus eventos. */
export function getEntryDetail(db: Db, id: string): EntryDetail {
  const summary = getEntrySummary(db, id);
  const splits = db
    .prepare(
      "SELECT account_id, amount_cents, memo FROM splits WHERE entry_id = ? ORDER BY position",
    )
    .all(id) as unknown as Array<{ account_id: string; amount_cents: number; memo: string | null }>;
  const events = db
    .prepare(
      `SELECT se.id, se.source, se.raw_text, se.captured_at, se.booking_date, se.value_date,
              se.import_batch_id
       FROM entry_staging_events l JOIN staging_events se ON se.id = l.staging_event_id
       WHERE l.entry_id = ? ORDER BY se.id`,
    )
    .all(id) as unknown as SourceEventRow[];
  const links = db
    .prepare(
      `SELECT r.id, r.amount_cents AS cents,
              CASE WHEN r.income_entry_id = ? THEN r.expense_entry_id ELSE r.income_entry_id END AS other
       FROM reimbursements r WHERE r.income_entry_id = ? OR r.expense_entry_id = ? ORDER BY r.created_at, r.id`,
    )
    .all(id, id, id) as unknown as Array<{ id: string; cents: number; other: string }>;
  const linked = (otherId: string) => {
    const other = getEntrySummary(db, otherId);
    return {
      id: other.id,
      description: other.description,
      effectiveDate: other.effectiveDate,
      amountCents: other.amountCents,
      accountId: other.accountId,
    };
  };
  // Encargo 020: el par de traspaso en el que está (propuesto o confirmado), si lo hay.
  const pair = db
    .prepare(
      `SELECT id, status,
              CASE WHEN outgoing_entry_id = ? THEN incoming_entry_id ELSE outgoing_entry_id END AS other
       FROM transfer_candidates
       WHERE status IN ('PROPOSED', 'CONFIRMED') AND (outgoing_entry_id = ? OR incoming_entry_id = ?)`,
    )
    .get(id, id, id) as { id: string; status: string; other: string } | undefined;
  return EntryDetail.parse({
    ...summary,
    reimbursements: links.map((l) => ({ id: l.id, cents: l.cents, other: linked(l.other) })),
    ...(pair?.status === "PROPOSED"
      ? { pendingTransfer: { id: pair.id, other: linked(pair.other) } }
      : {}),
    ...(pair?.status === "CONFIRMED" ? { transferPair: { other: linked(pair.other) } } : {}),
    splits: splits.map((s) => ({
      accountId: s.account_id,
      amountCents: s.amount_cents,
      ...(s.memo === null ? {} : { memo: s.memo }),
    })),
    sourceEvents: events.map(
      (e): EntrySourceEvent => ({
        id: e.id,
        source: e.source as EntrySourceEvent["source"],
        rawText: e.raw_text,
        capturedAt: e.captured_at,
        ...(e.booking_date === null ? {} : { bookingDate: e.booking_date }),
        ...(e.value_date === null ? {} : { valueDate: e.value_date }),
        ...(e.import_batch_id === null ? {} : { importBatchId: e.import_batch_id }),
      }),
    ),
  });
}

/** Reconstruye un `JournalEntry` cambiando campos sin dejar claves con `undefined`. */
export function withChanges(
  entry: JournalEntry,
  changes: Partial<Record<keyof JournalEntry, unknown>>,
): JournalEntry {
  const merged: Record<string, unknown> = { ...entry, ...changes };
  for (const key of Object.keys(merged)) if (merged[key] === undefined) delete merged[key];
  return JournalEntry.parse(merged);
}
