/**
 * Lectura y escritura de las plantillas de recibos, sus claves, lo descartado y la nómina elegida
 * (encargo 007, P2). Solo SQL: la matemática vive en `@finanzas/ledger-engine` (`bills.ts`) y nada
 * de esto toca `journal_entries` ni `splits` (un recibo no es un asiento).
 */
import type { BillDef } from "@finanzas/ledger-engine";
import type { BillPeriod } from "@finanzas/schema";
import type { Db } from "../db/db";

export interface BillKey {
  key: string;
  bandCents: number;
}

/** Un recibo guardado. */
export interface BillRecord {
  id: string;
  name: string;
  kind: "BILL" | "OWN_TRANSFER";
  accountId: string;
  period: BillPeriod;
  anchorOn: string;
  amountCents: number;
  variable: boolean;
  origin: "DETECTED" | "MANUAL";
  pausedOn: string | null;
  createdAt: string;
  keys: BillKey[];
  /** La categoría puesta a mano (encargo 014); `null` = la de sus últimos cargos. */
  categoryId: string | null;
}

interface Row {
  id: string;
  name: string;
  kind: BillRecord["kind"];
  account_id: string;
  period: BillPeriod;
  anchor_on: string;
  amount_cents: number;
  variable: number;
  origin: BillRecord["origin"];
  paused_on: string | null;
  created_at: string;
  category_id: string | null;
}

function toRecord(r: Row, keys: BillKey[]): BillRecord {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    accountId: r.account_id,
    period: r.period,
    anchorOn: r.anchor_on,
    amountCents: r.amount_cents,
    variable: r.variable === 1,
    origin: r.origin,
    pausedOn: r.paused_on,
    createdAt: r.created_at,
    keys,
    categoryId: r.category_id,
  };
}

function keysOf(db: Db, id: string): BillKey[] {
  return db
    .prepare(
      "SELECT key, band_cents AS bandCents FROM bill_keys WHERE bill_id = ? ORDER BY key, band_cents",
    )
    .all(id) as unknown as BillKey[];
}

/** Todos los recibos, por nombre. */
export function listBills(db: Db): BillRecord[] {
  const rows = db.prepare("SELECT * FROM bills ORDER BY name, id").all() as unknown as Row[];
  return rows.map((r) => toRecord(r, keysOf(db, r.id)));
}

export function getBill(db: Db, id: string): BillRecord | undefined {
  const row = db.prepare("SELECT * FROM bills WHERE id = ?").get(id) as unknown as Row | undefined;
  return row ? toRecord(row, keysOf(db, id)) : undefined;
}

/** La plantilla tal como la lee el motor. */
export function toDef(b: BillRecord): BillDef {
  return {
    id: b.id,
    keys: b.keys,
    period: b.period,
    anchorOn: b.anchorOn,
    amountCents: b.amountCents,
    variable: b.variable,
    pausedOn: b.pausedOn,
    createdAt: b.createdAt,
  };
}

export function insertBill(db: Db, b: BillRecord): void {
  db.prepare(
    `INSERT INTO bills (id, name, kind, account_id, period, anchor_on, amount_cents, variable, origin, paused_on, created_at, category_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    b.id,
    b.name,
    b.kind,
    b.accountId,
    b.period,
    b.anchorOn,
    b.amountCents,
    b.variable ? 1 : 0,
    b.origin,
    b.pausedOn,
    b.createdAt,
    b.categoryId,
  );
  addBillKeys(db, b.id, b.keys);
}

/**
 * Cambia el nombre, el periodo, la fecha en que se paró (`null` = en marcha) o la categoría
 * (`null` = la de sus últimos cargos).
 */
export function updateBill(
  db: Db,
  id: string,
  change: {
    name?: string;
    period?: BillPeriod;
    pausedOn?: string | null;
    categoryId?: string | null;
  },
): void {
  if (change.categoryId !== undefined) {
    db.prepare("UPDATE bills SET category_id = ? WHERE id = ?").run(change.categoryId, id);
  }
  if (change.name !== undefined) {
    db.prepare("UPDATE bills SET name = ? WHERE id = ?").run(change.name, id);
  }
  if (change.period !== undefined) {
    db.prepare("UPDATE bills SET period = ? WHERE id = ?").run(change.period, id);
  }
  if (change.pausedOn !== undefined) {
    db.prepare("UPDATE bills SET paused_on = ? WHERE id = ?").run(change.pausedOn, id);
  }
}

export function deleteBill(db: Db, id: string): void {
  db.prepare("DELETE FROM bills WHERE id = ?").run(id);
}

export function addBillKeys(db: Db, id: string, keys: readonly BillKey[]): void {
  const insert = db.prepare(
    "INSERT OR IGNORE INTO bill_keys (bill_id, key, band_cents) VALUES (?, ?, ?)",
  );
  for (const k of keys) insert.run(id, k.key, k.bandCents);
}

export function listDismissals(db: Db): BillKey[] {
  return db
    .prepare("SELECT key, band_cents AS bandCents FROM bill_dismissals ORDER BY key, band_cents")
    .all() as unknown as BillKey[];
}

export function addDismissal(db: Db, key: string, bandCents: number, at: string): void {
  db.prepare(
    "INSERT OR IGNORE INTO bill_dismissals (key, band_cents, created_at) VALUES (?, ?, ?)",
  ).run(key, bandCents, at);
}

export function removeDismissal(db: Db, key: string, bandCents: number): void {
  db.prepare("DELETE FROM bill_dismissals WHERE key = ? AND band_cents = ?").run(key, bandCents);
}

/** La nómina que el usuario eligió a mano, o `null` si manda la automática. */
export function getPayday(db: Db): string | null {
  const row = db.prepare("SELECT key FROM bill_payday WHERE id = 1").get() as
    | { key: string }
    | undefined;
  return row?.key ?? null;
}

export function setPayday(db: Db, key: string, at: string): void {
  db.prepare(
    `INSERT INTO bill_payday (id, key, chosen_at) VALUES (1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET key = excluded.key, chosen_at = excluded.chosen_at`,
  ).run(key, at);
}

export function clearPayday(db: Db): void {
  db.prepare("DELETE FROM bill_payday WHERE id = 1").run();
}
