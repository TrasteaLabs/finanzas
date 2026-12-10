/**
 * Criterio de salida de la fase 1 contra los extractos inventados: importar todos los ficheros
 * del manifiesto y que `--verify` cuadre al céntimo; repetirlo no cambia nada.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openDb } from "../db/db";
import { importStatement } from "./importer";
import { stats } from "./ledger";
import { loadManifest } from "./manifest";
import { loadSaldos, verifyBalances } from "./verify";

const DIR = fileURLToPath(new URL("../../../../fixtures/inventados/", import.meta.url));
const manifest = loadManifest(`${DIR}manifest.json`);
const saldos = loadSaldos(`${DIR}saldos.json`);
const files = manifest.accounts.flatMap((a) => a.files);

function importAll(db: ReturnType<typeof openDb>) {
  for (const fileName of files) {
    importStatement(db, {
      bytes: new Uint8Array(readFileSync(DIR + fileName)),
      fileName,
      manifest,
      now: "2026-11-01T10:00:00.000Z",
    });
  }
}

describe("importación de fixtures/inventados", () => {
  const db = openDb(":memory:");
  importAll(db);
  const first = stats(db);

  it("todos los saldos coinciden al céntimo con saldos.json", () => {
    const report = verifyBalances(db, manifest, saldos);
    const failures = report.lines.filter((l) => !l.ok);
    expect(failures).toEqual([]);
    expect(report.missingReference).toEqual([]);
    // Solo el PIAS queda fuera de la verificación, con su motivo (ver ESTADO.md).
    expect(report.excluded.map((e) => e.accountId)).toEqual(["bbva-pias", "efectivo"]);
    expect(report.lines.map((l) => l.accountId).sort()).toEqual([
      "bbva-ahorro",
      "bbva-personal",
      "myinvestor-cuenta",
    ]);
    expect(report.ok).toBe(true);
  });

  it("no se ignora ningún movimiento: todos los del extracto entran en el libro", () => {
    const ignored = db.prepare("SELECT SUM(ignored_count) AS n FROM import_batches").get() as {
      n: number;
    };
    expect(ignored.n).toBe(0);
    expect(first.entries).toBe(first.stagingEvents);
    expect(first.entries).toBeGreaterThan(900);
  });

  it("repetir la importación no cambia el número de asientos ni los saldos", () => {
    importAll(db);
    expect(stats(db)).toEqual(first);
    expect(verifyBalances(db, manifest, saldos).ok).toBe(true);
  });
});

describe("PIAS al día solos con los extractos inventados (encargo 006, P4; H11)", () => {
  /** Importa primero el extracto de los PIAS (así existe su cuenta) y después el resto. */
  function importPiasFirst(db: ReturnType<typeof openDb>) {
    const ordered = [...manifest.accounts].sort((a, b) =>
      a.id === "bbva-pias" ? -1 : b.id === "bbva-pias" ? 1 : 0,
    );
    for (const fileName of ordered.flatMap((a) => a.files)) {
      importStatement(db, {
        bytes: new Uint8Array(readFileSync(DIR + fileName)),
        fileName,
        manifest,
        now: "2026-11-01T10:00:00.000Z",
      });
    }
  }
  const piasTransfers = (db: ReturnType<typeof openDb>) =>
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM journal_entries e JOIN splits s ON s.entry_id = e.id AND s.position = 0
         WHERE s.account_id = 'bbva-pias' AND e.type = 'TRANSFER'`,
      )
      .get() as { n: number };

  it("con la regla activa, cada aportación del extracto se casa con su «Cuotas sucesivas» de BBVA: ni gasto ni ingreso, sin duplicar", () => {
    const off = openDb(":memory:");
    importPiasFirst(off);
    const plain = { entries: stats(off).entries, pias: piasTransfers(off).n };
    expect(plain.pias).toBe(0);

    const on = openDb(":memory:");
    on.prepare("UPDATE transfer_rules SET active = 1 WHERE id = 'tr_pias'").run();
    importPiasFirst(on);
    // Cada aportación del extracto pasó a transferencia, y ninguna pata se inventó: el mismo número de asientos.
    expect(piasTransfers(on).n).toBeGreaterThan(0);
    expect(
      on
        .prepare(
          "SELECT COUNT(*) AS n FROM journal_entries WHERE inferred_from_entry_id IS NOT NULL",
        )
        .get(),
    ).toEqual({ n: 0 });
    expect(stats(on).entries).toBe(plain.entries);
    // El saldo de los PIAS no cambia, y las salidas de BBVA que casaron ya no son gasto.
    const balance = (db: ReturnType<typeof openDb>) =>
      db
        .prepare("SELECT SUM(s.amount_cents) AS c FROM splits s WHERE s.account_id = 'bbva-pias'")
        .get();
    expect(balance(on)).toEqual(balance(off));
    const expenses = (db: ReturnType<typeof openDb>) =>
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM journal_entries WHERE type = 'WITHDRAWAL' AND lower(description) LIKE '%cuotas sucesivas%'",
        )
        .get() as { n: number };
    expect(expenses(on).n).toBe(expenses(off).n - piasTransfers(on).n);
    // Repetir la importación no cambia nada.
    const before = stats(on);
    importPiasFirst(on);
    expect(stats(on)).toEqual(before);
    off.close();
    on.close();
  });
});
