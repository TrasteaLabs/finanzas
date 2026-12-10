/**
 * CLI del modo ensayo (`pnpm run bank-sync --dry-run`): base en un fichero temporal, API de Enable
 * Banking falsa y el fixture sintético de 4b. La base no cambia.
 */
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EnableBankingConnector } from "../bank/enable-banking";
import { FakeEnableBanking } from "../bank/fake-enable-banking";
import { openDb } from "../db/db";
import { importStatement } from "../import/importer";
import { loadManifest } from "../import/manifest";
import { FIXTURES, fixture } from "../server/test-support";
import { main } from "./bank-sync";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const MANIFEST = `${FIXTURES}manifest.json`;
const XLSX = "Movimientos cuenta personal ES0099990001000000000001.xlsx";
const NOW = "2026-10-31T09:00:00.000Z";

let dir: string;
let dbPath: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "finanzas-bank-sync-"));
  dbPath = join(dir, "finanzas.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function prepareDb(withConnection = true) {
  const db = openDb(dbPath);
  importStatement(db, {
    bytes: fixture(XLSX),
    fileName: XLSX,
    manifest: loadManifest(MANIFEST),
    now: NOW,
  });
  if (withConnection) {
    db.prepare(
      `INSERT INTO bank_connections (aspsp, name, country, session_id, valid_until, status,
         accounts_json, created_at, updated_at)
       VALUES ('bbva', 'BBVA', 'ES', 'sesion-secreta', '2027-05-01T00:00:00.000Z', 'ACTIVE', ?, ?, ?)`,
    ).run(
      JSON.stringify([
        { uid: "uid-personal", accountId: "bbva-personal", ibanLast4: "6378", name: "P" },
      ]),
      NOW,
      NOW,
    );
  }
  db.close();
}

function io(transactions: unknown[]) {
  const api = new FakeEnableBanking();
  api.accounts = [
    { uid: "uid-personal", iban: "ES0099990001000000000001", name: "P", pages: [transactions] },
  ];
  const out: string[] = [];
  const err: string[] = [];
  return {
    api,
    out,
    err,
    io: {
      out: (line: string) => out.push(line),
      err: (line: string) => err.push(line),
      now: () => NOW,
      env: {},
      connector: new EnableBankingConnector({
        appId: "app-id",
        privateKey,
        fetch: api.fetch,
        nowMs: () => Date.parse(NOW),
      }),
    },
  };
}

const fileHash = () => createHash("sha256").update(readFileSync(dbPath)).digest("hex");
const transactions = () =>
  (
    JSON.parse(readFileSync(`${FIXTURES}enable-banking/bbva-personal-con-saldo.json`, "utf8")) as {
      transactions: unknown[];
    }
  ).transactions;

describe("bank-sync --dry-run", () => {
  it("todo con pareja: código 0 y la base no cambia", async () => {
    prepareDb();
    const before = fileHash();
    const t = io(transactions());
    const args = ["--dry-run", "--days", "60", "--db", dbPath, "--manifest", MANIFEST];
    expect(await main(args, t.io)).toBe(0);
    expect(fileHash()).toBe(before);
    expect(t.out.join("\n")).toContain(
      "OK        bbva-personal (desde 2026-09-01): 110 del banco, 0 nuevos, 110 ya estaban, 0 ignorados",
    );
    expect(t.api.callsTo("GET", "/accounts/uid-personal/transactions")[0]?.query.date_from).toBe(
      "2026-09-01",
    );
  });

  it("algo sin pareja: código 1 y lo dice", async () => {
    prepareDb();
    const t = io(transactions().slice(1));
    expect(await main(["--dry-run", "--days", "60", "--db", dbPath], t.io)).toBe(1);
    expect(t.out.join("\n")).toMatch(/SIN PAREJA bbva-personal/);
    expect(t.out.join("\n")).toMatch(/0 del banco sin pareja en el libro, 1 del libro sin pareja/);
  });

  it("nuevos del último día del fichero: código 0 y lo dice aparte", async () => {
    prepareDb();
    // Como si el fichero se hubiera bajado el 30 de octubre, con ese día aún a medias.
    const db = openDb(dbPath);
    db.prepare("UPDATE import_batches SET last_date = '2026-10-30'").run();
    db.close();
    const all = transactions() as Array<Record<string, unknown>>;
    const lastDay = all.find((x) => x.booking_date === "2026-10-30");
    const { balance_after_transaction: _, ...late } = lastDay ?? {};
    const t = io([
      ...all,
      {
        ...late,
        entry_reference: "TARDE",
        transaction_id: "TARDE",
        transaction_amount: { currency: "EUR", amount: "12.34" },
      },
    ]);
    expect(await main(["--dry-run", "--days", "60", "--db", dbPath], t.io)).toBe(0);
    const out = t.out.join("\n");
    expect(out).toContain("OK        bbva-personal (desde 2026-09-01): 111 del banco, 1 nuevos");
    expect(out).toContain("1 nuevos del último día de un fichero: se apuntaron después");
    expect(out).toContain("Todo lo que ya estaba por fichero encuentra pareja.");
  });

  it("sin conexión con el banco: código 1", async () => {
    prepareDb(false);
    const t = io([]);
    expect(await main(["--dry-run", "--db", dbPath], t.io)).toBe(1);
    expect(t.err.join("\n")).toMatch(/No hay ninguna cuenta conectada/);
  });

  it("uso incorrecto: código 2", async () => {
    const t = io([]);
    expect(await main([], t.io)).toBe(2);
    expect(t.err[0]).toMatch(/Solo hay modo ensayo/);
    expect(await main(["--dry-run", "--days", "0"], t.io)).toBe(2);
    expect(await main(["--dry-run", "--otra"], t.io)).toBe(2);
  });

  it("sin Enable Banking configurado: código 1", async () => {
    const t = io([]);
    const { connector: _, ...noConnector } = t.io;
    expect(await main(["--dry-run", "--db", dbPath], noConnector)).toBe(1);
    expect(t.err[0]).toMatch(/Enable Banking sin configurar/);
  });
});
