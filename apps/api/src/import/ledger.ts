/**
 * Lectura y escritura del libro en SQLite. Toda escritura de un asiento pasa por
 * `assertBalanced` (constitución, regla 7): `saveEntry` es la única puerta.
 */
import { assertBalanced, balances } from "@finanzas/ledger-engine";
import {
  Account,
  type Cents,
  ImportBatch,
  JournalEntry,
  type StagingEvent,
} from "@finanzas/schema";
import type { Db } from "../db/db";

interface AccountRow {
  id: string;
  name: string;
  type: string;
  currency: string;
  opening_balance_cents: number;
  opening_date: string;
  iban: string | null;
  institution: string | null;
  import_config_id: string | null;
  archived: number;
  /** Desde la migración 23; `null` en una cuenta nueva (va al final). */
  position?: number | null;
}

const orUndefined = <T>(value: T | null): T | undefined => (value === null ? undefined : value);

export function saveAccount(db: Db, account: Account): void {
  db.prepare(
    `INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date, iban,
       institution, import_config_id, archived)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    account.id,
    account.name,
    account.type,
    account.currency,
    account.openingBalanceCents,
    account.openingDate,
    account.iban ?? null,
    account.institution ?? null,
    account.importConfigId ?? null,
    account.archived ? 1 : 0,
  );
}

function toAccount(row: AccountRow): Account {
  return Account.parse({
    id: row.id,
    name: row.name,
    type: row.type,
    currency: row.currency,
    openingBalanceCents: row.opening_balance_cents,
    openingDate: row.opening_date,
    iban: orUndefined(row.iban),
    institution: orUndefined(row.institution),
    importConfigId: orUndefined(row.import_config_id),
    archived: row.archived === 1,
  });
}

export function getAccount(db: Db, id: string): Account | undefined {
  const row = db.prepare("SELECT * FROM accounts WHERE id = ?").get(id) as AccountRow | undefined;
  return row ? toAccount(row) : undefined;
}

export function loadAccounts(db: Db): Account[] {
  const rows = db.prepare("SELECT * FROM accounts ORDER BY id").all() as unknown as AccountRow[];
  return rows.sort(byPosition).map(toAccount);
}

/**
 * El orden de las cuentas (encargo 020): por su posición y, sin ella (una cuenta nueva, o una base
 * anterior a la migración 23), al final por id. Todo lo que devuelve cuentas sale de aquí.
 */
function byPosition(a: AccountRow, b: AccountRow): number {
  const pa = a.position ?? Number.POSITIVE_INFINITY;
  const pb = b.position ?? Number.POSITIVE_INFINITY;
  if (pa !== pb) return pa < pb ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * `PUT /api/accounts/order` (encargo 020): las cuentas de `ids` pasan a ese orden y las demás (las
 * que no se ven: archivadas, de préstamos, la puente) van detrás conservando el suyo.
 */
export function saveAccountOrder(db: Db, ids: readonly string[]): void {
  const rest = loadAccounts(db)
    .map((a) => a.id)
    .filter((id) => !ids.includes(id));
  const update = db.prepare("UPDATE accounts SET position = ? WHERE id = ?");
  [...ids, ...rest].forEach((id, i) => {
    update.run(i, id);
  });
}

export function fingerprintExists(db: Db, fingerprint: string): boolean {
  const row = db.prepare("SELECT 1 FROM staging_events WHERE fingerprint = ?").get(fingerprint);
  return row !== undefined;
}

export function saveStagingEvent(db: Db, e: StagingEvent): void {
  db.prepare(
    `INSERT INTO staging_events (id, source, account_id, external_id, fingerprint, raw_text,
       captured_at, occurred_at, booking_date, value_date, description, amount_cents,
       balance_after_cents, import_batch_id, confidence, status, matched_entry_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    e.id,
    e.source,
    e.accountId ?? null,
    e.externalId ?? null,
    e.fingerprint,
    e.rawText,
    e.capturedAt,
    e.occurredAt ?? null,
    e.bookingDate ?? null,
    e.valueDate ?? null,
    e.description ?? null,
    e.amountCents ?? null,
    e.balanceAfterCents ?? null,
    e.importBatchId ?? null,
    e.confidence ?? null,
    e.status,
    e.matchedEntryId ?? null,
  );
}

export function markStagingPosted(db: Db, eventId: string, entryId: string): void {
  db.prepare("UPDATE staging_events SET status = 'POSTED', matched_entry_id = ? WHERE id = ?").run(
    entryId,
    eventId,
  );
}

/** Puerta de escritura al libro: valida la partida doble y guarda asiento, apuntes y vínculos. */
export function saveEntry(db: Db, entry: JournalEntry): void {
  assertBalanced(entry);
  db.prepare(
    `INSERT INTO journal_entries (id, type, status, occurred_at, settled_date, description,
       payee_id, category_id, category_source, rule_id, reviewed_at, explanation)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.id,
    entry.type,
    entry.status,
    entry.occurredAt,
    entry.settledDate ?? null,
    entry.description,
    entry.payeeId ?? null,
    entry.categoryId ?? null,
    entry.categorySource ?? null,
    entry.ruleId ?? null,
    entry.reviewedAt ?? null,
    entry.explanation ?? null,
  );
  const insertSplit = db.prepare(
    "INSERT INTO splits (entry_id, position, account_id, amount_cents, memo) VALUES (?, ?, ?, ?, ?)",
  );
  entry.splits.forEach((s, i) => {
    insertSplit.run(entry.id, i, s.accountId, s.amountCents, s.memo ?? null);
  });
  const link = db.prepare(
    "INSERT INTO entry_staging_events (entry_id, staging_event_id) VALUES (?, ?)",
  );
  for (const eventId of entry.stagingEventIds) link.run(entry.id, eventId);
}

/**
 * Reescribe un asiento ya guardado (categoría, revisión, estado, tipo o contrapartida). Es la
 * función hermana de `saveEntry`: vuelve a pasar por `assertBalanced` (regla 7) y sustituye sus
 * apuntes. Los vínculos con la bandeja de entrada no cambian.
 */
export function updateEntry(db: Db, entry: JournalEntry): void {
  assertBalanced(entry);
  const result = db
    .prepare(
      `UPDATE journal_entries SET type = ?, status = ?, occurred_at = ?, settled_date = ?,
         description = ?, payee_id = ?, category_id = ?, category_source = ?, rule_id = ?,
         reviewed_at = ?, explanation = ?
       WHERE id = ?`,
    )
    .run(
      entry.type,
      entry.status,
      entry.occurredAt,
      entry.settledDate ?? null,
      entry.description,
      entry.payeeId ?? null,
      entry.categoryId ?? null,
      entry.categorySource ?? null,
      entry.ruleId ?? null,
      entry.reviewedAt ?? null,
      entry.explanation ?? null,
      entry.id,
    );
  if (Number(result.changes) !== 1) throw new Error(`No existe el asiento ${entry.id}`);
  db.prepare("DELETE FROM splits WHERE entry_id = ?").run(entry.id);
  const insertSplit = db.prepare(
    "INSERT INTO splits (entry_id, position, account_id, amount_cents, memo) VALUES (?, ?, ?, ?, ?)",
  );
  entry.splits.forEach((s, i) => {
    insertSplit.run(entry.id, i, s.accountId, s.amountCents, s.memo ?? null);
  });
}

/** Guarda el lote; si ya existía (mismo fichero y cuenta) no lo toca y devuelve `false`. */
export function saveImportBatch(db: Db, b: ImportBatch): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO import_batches (id, account_id, file_name, file_sha256, parser_id,
         imported_at, movement_count, new_count, duplicate_count, ignored_count, first_date,
         last_date, warnings)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      b.id,
      b.accountId,
      b.fileName,
      b.fileSha256,
      b.parserId,
      b.importedAt,
      b.movementCount,
      b.newCount,
      b.duplicateCount,
      b.ignoredCount,
      b.firstDate ?? null,
      b.lastDate ?? null,
      JSON.stringify(b.warnings),
    );
  return Number(result.changes) > 0;
}

/** Lotes importados, del más reciente al más antiguo. */
export function loadImportBatches(db: Db): ImportBatch[] {
  const rows = db
    .prepare("SELECT * FROM import_batches ORDER BY imported_at DESC, id")
    .all() as unknown as Array<Record<string, string | number | null>>;
  return rows.map((r) =>
    ImportBatch.parse({
      id: r.id,
      accountId: r.account_id,
      fileName: r.file_name,
      fileSha256: r.file_sha256,
      parserId: r.parser_id,
      importedAt: r.imported_at,
      movementCount: r.movement_count,
      newCount: r.new_count,
      duplicateCount: r.duplicate_count,
      ignoredCount: r.ignored_count,
      firstDate: orUndefined(r.first_date),
      lastDate: orUndefined(r.last_date),
      warnings: JSON.parse(String(r.warnings)),
    }),
  );
}

export function loadEntries(db: Db): JournalEntry[] {
  return readEntries(db);
}

/** Un asiento por id, o `undefined` si no existe. */
export function loadEntry(db: Db, id: string): JournalEntry | undefined {
  return readEntries(db, id)[0];
}

function readEntries(db: Db, id?: string): JournalEntry[] {
  const one = id !== undefined;
  const args = one ? [id] : [];
  const entries = db
    .prepare(`SELECT * FROM journal_entries ${one ? "WHERE id = ?" : ""} ORDER BY id`)
    .all(...args) as unknown as Array<Record<string, string | null>>;
  const splits = db
    .prepare(`SELECT * FROM splits ${one ? "WHERE entry_id = ?" : ""} ORDER BY entry_id, position`)
    .all(...args) as unknown as Array<{
    entry_id: string;
    account_id: string;
    amount_cents: number;
    memo: string | null;
  }>;
  const links = db
    .prepare(
      `SELECT * FROM entry_staging_events ${one ? "WHERE entry_id = ?" : ""} ORDER BY entry_id, staging_event_id`,
    )
    .all(...args) as unknown as Array<{ entry_id: string; staging_event_id: string }>;

  const splitsOf = new Map<string, JournalEntry["splits"]>();
  for (const s of splits) {
    const list = splitsOf.get(s.entry_id) ?? [];
    list.push({
      accountId: s.account_id,
      amountCents: s.amount_cents,
      ...(s.memo === null ? {} : { memo: s.memo }),
    });
    splitsOf.set(s.entry_id, list);
  }
  const eventsOf = new Map<string, string[]>();
  for (const l of links) {
    const list = eventsOf.get(l.entry_id) ?? [];
    list.push(l.staging_event_id);
    eventsOf.set(l.entry_id, list);
  }

  return entries.map((e) =>
    JournalEntry.parse({
      id: e.id,
      type: e.type,
      status: e.status,
      occurredAt: e.occurred_at,
      settledDate: orUndefined(e.settled_date),
      description: e.description,
      payeeId: orUndefined(e.payee_id),
      categoryId: orUndefined(e.category_id),
      categorySource: orUndefined(e.category_source),
      ruleId: orUndefined(e.rule_id),
      reviewedAt: orUndefined(e.reviewed_at),
      explanation: orUndefined(e.explanation),
      stagingEventIds: eventsOf.get(e.id as string) ?? [],
      splits: splitsOf.get(e.id as string) ?? [],
    }),
  );
}

/** Saldo por cuenta con todo lo asentado, o hasta `asOf` (YYYY-MM-DD). */
export function computeBalances(db: Db, asOf?: string): Map<string, Cents> {
  return balances(loadAccounts(db), loadEntries(db), asOf);
}

export interface Stats {
  accounts: number;
  stagingEvents: number;
  entries: number;
  batches: number;
  /** Asientos por cuenta propia (la de la posición 0 del asiento, la del banco). */
  entriesByAccount: Array<{ accountId: string; entries: number }>;
}

export function stats(db: Db): Stats {
  const count = (table: string): number =>
    (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return {
    accounts: count("accounts"),
    stagingEvents: count("staging_events"),
    entries: count("journal_entries"),
    batches: count("import_batches"),
    entriesByAccount: db
      .prepare(
        `SELECT account_id AS accountId, COUNT(*) AS entries FROM splits
         WHERE position = 0 GROUP BY account_id ORDER BY account_id`,
      )
      .all() as unknown as Array<{ accountId: string; entries: number }>,
  };
}
