import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inTransaction, migrate, openDb, SchemaVersionError, schemaVersion } from "./db";
import { DEFAULT_CATEGORIES, SCHEMA_VERSION } from "./migrations";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "finanzas-db-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const insertAccount = (db: DatabaseSync, id: string, cents = 0) =>
  db.exec(
    `INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date) VALUES ('${id}', 'A', 'ASSET', 'EUR', ${cents}, '2026-01-01')`,
  );
const count = (db: DatabaseSync, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("openDb y migraciones", () => {
  it("una base nueva queda en la última versión con WAL, claves ajenas y busy_timeout", () => {
    const db = openDb(join(dir, "data", "finanzas.sqlite"));
    // La última migración, sea cual sea: así una migración nueva no obliga a tocar este test.
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(db.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    expect((db.prepare("PRAGMA busy_timeout").get() as { timeout: number }).timeout).toBe(5000);
    db.close();
  });

  it("collapse_repeats está registrada como función SQL (011, H2)", () => {
    const db = openDb(":memory:");
    expect(db.prepare("SELECT collapse_repeats('a b a b') AS t").get()).toEqual({ t: "a b" });
    expect(db.prepare("SELECT collapse_repeats(NULL) AS t").get()).toEqual({ t: null });
    db.close();
  });

  it("siembra la cuenta puente y el árbol de categorías con color", () => {
    const db = openDb(":memory:");
    const bridge = db
      .prepare("SELECT type FROM accounts WHERE id = ?")
      .get(TRANSFER_BRIDGE_ACCOUNT_ID);
    expect(bridge).toEqual({ type: "ASSET" });
    const rows = db
      .prepare("SELECT id, name, kind, parent_id, color FROM categories ORDER BY position")
      .all() as Array<{ id: string; name: string; kind: string; parent_id: string | null }>;
    expect(rows.map((r) => r.name)).toEqual(DEFAULT_CATEGORIES.map((c) => c.name));
    expect(rows.length).toBe(DEFAULT_CATEGORIES.length);
    expect(rows.filter((r) => r.parent_id === "comida").map((r) => r.id)).toEqual([
      "supermercado",
      "restaurantes",
    ]);
    expect(rows.filter((r) => r.kind === "INCOME").map((r) => r.id)).toEqual([
      "nomina",
      "otros-ingresos",
    ]);
    db.close();
  });

  it("crea las columnas nuevas del asiento, las reglas, los pares de transferencia y los índices", () => {
    const db = openDb(":memory:");
    const columns = (table: string) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
    expect(columns("journal_entries")).toEqual(
      expect.arrayContaining(["category_source", "rule_id", "reviewed_at"]),
    );
    expect(columns("rules")).toEqual(expect.arrayContaining(["match_json", "action_json"]));
    expect(columns("transfer_candidates")).toEqual(
      expect.arrayContaining(["outgoing_entry_id", "incoming_entry_id", "status"]),
    );
    const indexes = (
      db.prepare("PRAGMA index_list(journal_entries)").all() as Array<{ name: string }>
    ).map((i) => i.name);
    expect(indexes).toEqual(
      expect.arrayContaining(["journal_entries_settled_date", "journal_entries_category"]),
    );
    expect(() =>
      db.exec(
        "INSERT INTO categories (id, name, kind, color) VALUES ('x', 'X', 'EXPENSE', 'rojo')",
      ),
    ).toThrow();
    db.close();
  });

  it("reabrir una base ya creada conserva los datos y no vuelve a migrar", () => {
    const path = join(dir, "f.sqlite");
    const db = openDb(path);
    insertAccount(db, "a", 5);
    db.close();
    const again = openDb(path);
    expect(count(again, "accounts")).toBe(3); // "a", la cuenta puente y `loan-equity` (migración 11)
    expect(count(again, "categories")).toBe(DEFAULT_CATEGORIES.length);
    again.close();
  });

  it("una base de la fase 1 (versión 1) se rechaza con un mensaje que pide borrarla", () => {
    const path = join(dir, "fase1.sqlite");
    const old = new DatabaseSync(path);
    old.exec("CREATE TABLE accounts (id TEXT PRIMARY KEY); PRAGMA user_version = 1");
    old.close();
    expect(() => openDb(path)).toThrow(SchemaVersionError);
    expect(() => openDb(path)).toThrow(/fase 1.*Bórrala y vuelve a importar/);
  });

  it("una base de una versión futura se rechaza", () => {
    const path = join(dir, "futura.sqlite");
    const db = openDb(path);
    db.exec("PRAGMA user_version = 99");
    db.close();
    expect(() => openDb(path)).toThrow(/versión de esquema 99, más nueva/);
  });

  it("una migración que falla a medias no deja nada aplicado", () => {
    const db = new DatabaseSync(":memory:");
    expect(() =>
      migrate(db, [
        { version: 2, name: "buena", sql: "CREATE TABLE uno (id TEXT);" },
        {
          version: 3,
          name: "rota",
          sql: "CREATE TABLE dos (id TEXT); INSERT INTO no_existe VALUES (1);",
        },
      ]),
    ).toThrow(/no_existe/);
    // La 2 quedó aplicada entera; de la 3, nada: ni la tabla ni la versión.
    expect(schemaVersion(db)).toBe(2);
    const tables = (
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as Array<{
        name: string;
      }>
    ).map((t) => t.name);
    expect(tables).toEqual(["uno"]);
    db.close();
  });

  it("si falla la primera migración, la base sigue vacía en la versión 0", () => {
    const db = new DatabaseSync(":memory:");
    expect(() =>
      migrate(db, [{ version: 2, name: "rota", sql: "CREATE TABLE a (id TEXT); SELEC 1;" }]),
    ).toThrow();
    expect(schemaVersion(db)).toBe(0);
    expect(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master").get()).toEqual({ n: 0 });
    db.close();
  });
});

describe("inTransaction", () => {
  it("confirma si todo va bien y revierte si algo lanza", () => {
    const db = openDb(":memory:");
    const before = count(db, "accounts");
    expect(inTransaction(db, () => insertAccount(db, "uno"))).toBeUndefined();
    expect(() =>
      inTransaction(db, () => {
        insertAccount(db, "dos");
        throw new Error("falla");
      }),
    ).toThrow("falla");
    expect(count(db, "accounts")).toBe(before + 1);
    db.close();
  });
});
