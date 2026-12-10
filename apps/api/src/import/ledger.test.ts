import { Account, JournalEntry } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import { openDb } from "../db/db";
import { loadEntries, saveAccount, saveEntry } from "./ledger";

const entry = (over: Partial<JournalEntry> = {}) =>
  JournalEntry.parse({
    id: "je_1",
    type: "WITHDRAWAL",
    status: "POSTED",
    occurredAt: "2026-01-10T00:00:00.000Z",
    settledDate: "2026-01-10",
    description: "MERCADONA",
    splits: [
      { accountId: "banco", amountCents: -1000 },
      { accountId: "gasto", amountCents: 1000 },
    ],
    ...over,
  });

function setup() {
  const db = openDb(":memory:");
  saveAccount(
    db,
    Account.parse({ id: "banco", name: "Banco", type: "ASSET", openingDate: "2026-01-01" }),
  );
  saveAccount(
    db,
    Account.parse({ id: "gasto", name: "Gasto", type: "EXPENSE", openingDate: "2026-01-01" }),
  );
  db.exec(
    `INSERT INTO rules (id, priority, match_json, action_json, origin, created_at)
     VALUES ('r1', 0, '{}', '{"categoryId":"supermercado"}', 'CORRECTION', '2026-01-01T00:00:00.000Z')`,
  );
  return db;
}

describe("libro v2", () => {
  it("guarda y lee la categoría, su origen, la regla y la fecha de revisión", () => {
    const db = setup();
    const e = entry({
      categoryId: "supermercado",
      categorySource: "RULE",
      ruleId: "r1",
      reviewedAt: "2026-01-11T09:00:00.000Z",
      explanation: 'Regla: el comercio es "MERCADONA"',
    });
    saveEntry(db, e);
    expect(loadEntries(db)).toEqual([e]);
    db.close();
  });

  it("sin categoría, los campos nuevos quedan sin valor", () => {
    const db = setup();
    saveEntry(db, entry());
    const [loaded] = loadEntries(db);
    expect(loaded?.categoryId).toBeUndefined();
    expect(loaded?.categorySource).toBeUndefined();
    expect(loaded?.ruleId).toBeUndefined();
    expect(loaded?.reviewedAt).toBeUndefined();
    db.close();
  });

  it("una categoría o una regla que no existen no se pueden guardar (claves ajenas)", () => {
    const db = setup();
    expect(() => saveEntry(db, entry({ categoryId: "no-existe" }))).toThrow(/FOREIGN KEY/);
    expect(() => saveEntry(db, entry({ id: "je_2", ruleId: "r-no" }))).toThrow(/FOREIGN KEY/);
    db.close();
  });
});
