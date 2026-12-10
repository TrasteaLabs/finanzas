/**
 * H6 (encargo 003, P2): el paso de datos que pasa las compras ya importadas a aportaciones, con
 * la base de los e2e (los extractos de `fixtures/inventados/`). Como el importador de hoy ya
 * clasifica las compras, el estado «de antes» se reconstruye devolviéndolas a gasto.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { balances } from "@finanzas/ledger-engine";
import type { JournalEntry } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withChanges } from "../books/entries";
import { type Db, openDb } from "../db/db";
import { UNCATEGORIZED_EXPENSE_ID } from "../import/bank-movements";
import { importStatement } from "../import/importer";
import { loadAccounts, loadEntries, loadEntry, stats, updateEntry } from "../import/ledger";
import { loadManifest } from "../import/manifest";
import { monthlyCloses } from "../panel/history";
import { FUND } from "./config";
import { isFundPurchase } from "./movements";
import { BACKUP_FILE, RECLASSIFY_STEP, reclassifyFundHistory } from "./reclassify";

const DIR = fileURLToPath(new URL("../../../../fixtures/inventados/", import.meta.url));
const manifest = loadManifest(`${DIR}manifest.json`);
const NOW = "2026-11-12T08:00:00.000Z";
const TODAY = "2026-11-12";

let db: Db;
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "finanzas-reclass-"));
  db = openDb(":memory:");
  for (const fileName of manifest.accounts.flatMap((a) => a.files)) {
    importStatement(db, {
      bytes: new Uint8Array(readFileSync(DIR + fileName)),
      fileName,
      manifest,
      now: "2026-11-01T10:00:00.000Z",
    });
  }
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Devuelve las aportaciones al fondo a su estado de antes del paso: un gasto sin categoría. */
function backToExpenses(): string[] {
  const fundIds = (
    db
      .prepare("SELECT entry_id AS id FROM splits WHERE account_id = ? ORDER BY entry_id")
      .all(FUND.accountId) as unknown as Array<{ id: string }>
  ).map((r) => r.id);
  for (const id of fundIds) {
    const e = loadEntry(db, id) as JournalEntry;
    updateEntry(
      db,
      withChanges(e, {
        type: "WITHDRAWAL",
        reviewedAt: undefined,
        explanation: undefined,
        splits: [
          e.splits[0],
          { accountId: UNCATEGORIZED_EXPENSE_ID, amountCents: -(e.splits[0]?.amountCents ?? 0) },
        ],
      }),
    );
  }
  return fundIds;
}

const purchasesNow = () =>
  loadEntries(db)
    .filter((e) => isFundPurchase(e))
    .map((e) => e.id);
const closes = () => monthlyCloses(db, TODAY, 24);

describe("reclassifyFundHistory (H6)", () => {
  it("las compras pasan a TRANSFER al fondo y los cierres solo cambian por lo reclasificado", () => {
    const fundIds = backToExpenses();
    expect(fundIds.length).toBeGreaterThan(20);
    expect(purchasesNow().sort()).toEqual(fundIds);
    const accountsBefore = balances(loadAccounts(db), loadEntries(db));
    const before = closes();
    const amounts = new Map(
      fundIds.map((id) => {
        const e = loadEntry(db, id) as JournalEntry;
        return [
          id,
          {
            date: e.settledDate ?? e.occurredAt.slice(0, 10),
            cents: -(e.splits[0]?.amountCents ?? 0),
          },
        ];
      }),
    );

    const result = reclassifyFundHistory(db, { backupDir: dir, now: NOW });
    expect(result).toEqual({ skipped: false, changed: fundIds.length, proposed: 0 });
    expect(purchasesNow()).toEqual([]);

    // La cuenta de efectivo no se mueve; el fondo guarda lo aportado.
    const accountsAfter = balances(loadAccounts(db), loadEntries(db));
    expect(accountsAfter.get(FUND.cashAccountId)).toBe(accountsBefore.get(FUND.cashAccountId));
    const contributed = [...amounts.values()].reduce((s, a) => s + a.cents, 0);
    expect(accountsAfter.get(FUND.accountId)).toBe(contributed);

    // Cada cierre mensual sube exactamente lo aportado hasta fin de ese mes (acumulado).
    const after = closes();
    expect(after.map((c) => c.month)).toEqual(before.map((c) => c.month));
    for (const [i, c] of after.entries()) {
      const upTo = [...amounts.values()]
        .filter((a) => a.date <= c.date)
        .reduce((s, a) => s + a.cents, 0);
      expect(c.closeCents - (before[i] as { closeCents: number }).closeCents).toBe(upTo);
    }

    const step = db
      .prepare("SELECT detail FROM data_steps WHERE name = ?")
      .get(RECLASSIFY_STEP) as {
      detail: string;
    };
    expect(JSON.parse(step.detail)).toEqual({ changed: fundIds.length, proposed: 0 });
  });

  it("la copia existe antes de tocar nada y guarda el estado de antes", () => {
    const fundIds = backToExpenses();
    const entriesBefore = stats(db).entries;
    reclassifyFundHistory(db, { backupDir: dir, now: NOW });
    const copy = new DatabaseSync(join(dir, BACKUP_FILE), { readOnly: true });
    const types = copy
      .prepare(
        "SELECT COUNT(*) AS n FROM journal_entries WHERE type = 'TRANSFER' AND id IN (SELECT entry_id FROM splits WHERE account_id = ?)",
      )
      .get(FUND.accountId) as { n: number };
    expect(types.n).toBe(0);
    expect(
      (copy.prepare("SELECT COUNT(*) AS n FROM journal_entries").get() as { n: number }).n,
    ).toBe(entriesBefore);
    expect(
      copy.prepare("SELECT 1 FROM data_steps WHERE name = ?").get(RECLASSIFY_STEP),
    ).toBeUndefined();
    copy.close();
    expect(fundIds.length).toBeGreaterThan(0);
  });

  it("una categoría puesta a mano no se pisa: va a la cola como propuesta", () => {
    const fundIds = backToExpenses();
    const manual = fundIds[0] as string;
    updateEntry(
      db,
      withChanges(loadEntry(db, manual) as JournalEntry, {
        categoryId: "compras",
        categorySource: "MANUAL",
        reviewedAt: NOW,
      }),
    );
    const result = reclassifyFundHistory(db, { backupDir: dir, now: NOW });
    expect(result).toEqual({ skipped: false, changed: fundIds.length - 1, proposed: 1 });
    expect(loadEntry(db, manual)).toMatchObject({
      type: "WITHDRAWAL",
      categoryId: "compras",
      categorySource: "MANUAL",
    });
    expect(
      db.prepare("SELECT status FROM fund_reclass_proposals WHERE entry_id = ?").get(manual),
    ).toEqual({ status: "PROPOSED" });
  });

  it("si la copia falla no cambia nada ni apunta el paso; el siguiente arranque lo reintenta", () => {
    backToExpenses();
    const before = JSON.stringify(loadEntries(db));
    const result = reclassifyFundHistory(db, { backupDir: join(dir, "no-existe"), now: NOW });
    expect(result).toMatchObject({ skipped: true, changed: 0, proposed: 0 });
    expect(result.error).toMatch(/copia/);
    expect(JSON.stringify(loadEntries(db))).toBe(before);
    expect(db.prepare("SELECT 1 FROM data_steps").get()).toBeUndefined();

    mkdirSync(join(dir, "no-existe"));
    expect(reclassifyFundHistory(db, { backupDir: join(dir, "no-existe"), now: NOW }).skipped).toBe(
      false,
    );
  });

  it("la segunda vez no hace nada", () => {
    backToExpenses();
    reclassifyFundHistory(db, { backupDir: dir, now: NOW });
    const after = JSON.stringify(loadEntries(db));
    expect(reclassifyFundHistory(db, { backupDir: dir, now: NOW })).toEqual({
      skipped: true,
      changed: 0,
      proposed: 0,
    });
    expect(JSON.stringify(loadEntries(db))).toBe(after);
  });

  it("con las compras ya clasificadas al importar, solo apunta el paso (sin copia)", () => {
    expect(purchasesNow()).toEqual([]);
    expect(reclassifyFundHistory(db, { backupDir: dir, now: NOW })).toEqual({
      skipped: false,
      changed: 0,
      proposed: 0,
    });
    expect(
      db.prepare("SELECT 1 FROM data_steps WHERE name = ?").get(RECLASSIFY_STEP),
    ).toBeDefined();
  });

  it("sin cuenta de MyInvestor no hay nada que hacer y no se apunta el paso", () => {
    const empty = openDb(":memory:");
    expect(reclassifyFundHistory(empty, { backupDir: dir, now: NOW }).skipped).toBe(true);
    expect(empty.prepare("SELECT 1 FROM data_steps").get()).toBeUndefined();
    empty.close();
  });
});
