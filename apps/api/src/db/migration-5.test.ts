/**
 * Criterio de salida de 4a: una base v4 con los fixtures inventados pasa a v5 y `--stats`, los
 * saldos de cada día y `--verify` no cambian.
 */
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { balances } from "@finanzas/ledger-engine";
import { describe, expect, it } from "vitest";
import { importStatement } from "../import/importer";
import { loadAccounts, loadEntries, stats } from "../import/ledger";
import { loadManifest } from "../import/manifest";
import { loadSaldos, verifyBalances } from "../import/verify";
import { migrate, openDb, schemaVersion } from "./db";
import { MIGRATIONS } from "./migrations";

const DIR = fileURLToPath(new URL("../../../../fixtures/inventados/", import.meta.url));
const manifest = loadManifest(`${DIR}manifest.json`);
const saldos = loadSaldos(`${DIR}saldos.json`);

function importAll(db: DatabaseSync) {
  for (const fileName of manifest.accounts.flatMap((a) => a.files)) {
    importStatement(db, {
      bytes: new Uint8Array(readFileSync(DIR + fileName)),
      fileName,
      manifest,
      now: "2026-11-05T10:00:00.000Z",
    });
  }
}

const daily = (db: DatabaseSync) => {
  const accounts = loadAccounts(db);
  const all = loadEntries(db);
  const days = [...new Set(all.map((e) => e.settledDate ?? e.occurredAt.slice(0, 10)))];
  return days.sort().map((day) => [day, [...balances(accounts, all, day)]]);
};

const columns = (db: DatabaseSync, table: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);

describe("migración 5 (Enable Banking)", () => {
  it("sobre una base v4 con los fixtures: mismos --stats, saldos por día y --verify", () => {
    const db = new DatabaseSync(":memory:");
    try {
      db.exec("PRAGMA foreign_keys = ON");
      migrate(
        db,
        MIGRATIONS.filter((m) => m.version <= 4),
      );
      expect(schemaVersion(db)).toBe(4);
      importAll(db);
      const before = { stats: stats(db), daily: daily(db) };
      expect(before.stats.entries).toBeGreaterThan(900);
      expect(verifyBalances(db, manifest, saldos).ok).toBe(true);

      migrate(
        db,
        MIGRATIONS.filter((m) => m.version <= 5),
      );
      expect(schemaVersion(db)).toBe(5);
      expect(stats(db)).toEqual(before.stats);
      expect(daily(db)).toEqual(before.daily);
      expect(verifyBalances(db, manifest, saldos).ok).toBe(true);
      expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      for (const t of ["bank_connections", "bank_auth_requests", "bank_sync_runs"]) {
        expect(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()).toEqual({ n: 0 });
      }

      // Importar otra vez después de migrar sigue sin crear nada.
      importAll(db);
      expect(stats(db)).toEqual(before.stats);
    } finally {
      db.close();
    }
  }, 30_000);

  it("crea las tablas del banco con sus columnas y el índice de external_id", () => {
    const db = openDb(":memory:");
    expect(columns(db, "bank_connections")).toEqual([
      "aspsp",
      "name",
      "country",
      "session_id",
      "valid_until",
      "status",
      "accounts_json",
      "last_error",
      "created_at",
      "updated_at",
      // 021: de quién es la conexión.
      "label",
    ]);
    expect(columns(db, "bank_auth_requests")).toEqual([
      "state",
      "aspsp",
      "client",
      "created_at",
      "used_at",
      // 021: el banco de una conexión que aún no existe.
      "bank_name",
      "bank_country",
      "label",
    ]);
    expect(columns(db, "bank_sync_runs")).toEqual([
      "id",
      "triggered_by",
      "started_at",
      "finished_at",
      "result",
      "new_count",
      "matched_count",
      "ignored_count",
      "accounts_json",
      "error",
    ]);
    const plan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT id FROM staging_events WHERE source = 'PSD2' AND account_id = ? AND external_id = ?",
      )
      .all("bbva-personal", "ref-1") as Array<{ detail: string }>;
    expect(plan.map((p) => p.detail).join(" ")).toMatch(/staging_events_psd2_external/);
    db.close();
  });

  it("las restricciones rechazan estados, clientes y contadores inválidos", () => {
    const db = openDb(":memory:");
    const now = "2026-11-05T07:00:00.000Z";
    const connection = (status: string, session: string) =>
      db
        .prepare(
          "INSERT INTO bank_connections (aspsp, name, country, session_id, valid_until, status, created_at, updated_at) VALUES (?, 'BBVA', 'ES', ?, ?, ?, ?, ?)",
        )
        .run(`b-${session}`, session, now, status, now, now);
    connection("ACTIVE", "s1");
    expect(() => connection("EXPIRING", "s2")).toThrow(/CHECK/);
    // Una sesión no puede estar en dos conexiones.
    expect(() =>
      db
        .prepare(
          "INSERT INTO bank_connections (aspsp, name, country, session_id, valid_until, created_at, updated_at) VALUES ('otro', 'X', 'ES', 's1', ?, ?, ?)",
        )
        .run(now, now, now),
    ).toThrow(/UNIQUE/);

    const auth = (state: string, client: string) =>
      db
        .prepare(
          "INSERT INTO bank_auth_requests (state, aspsp, client, created_at) VALUES (?, 'bbva', ?, ?)",
        )
        .run(state, client, now);
    auth("a".repeat(32), "MOBILE");
    expect(() => auth("b".repeat(32), "TABLET")).toThrow(/CHECK/);
    expect(() => auth("a".repeat(32), "WEB")).toThrow(/UNIQUE/);

    const run = (id: string, by: string, result: string, newCount: number) =>
      db
        .prepare(
          "INSERT INTO bank_sync_runs (id, triggered_by, started_at, result, new_count) VALUES (?, ?, ?, ?, ?)",
        )
        .run(id, by, now, result, newCount);
    run("r1", "SCHEDULED", "OK", 3);
    expect(() => run("r2", "CRON", "OK", 0)).toThrow(/CHECK/);
    expect(() => run("r3", "MANUAL", "BIEN", 0)).toThrow(/CHECK/);
    expect(() => run("r4", "MANUAL", "OK", -1)).toThrow(/CHECK/);
    db.close();
  });
});
