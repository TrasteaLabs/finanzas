import { Account } from "@finanzas/schema";
import { afterEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { saveAccount } from "../import/ledger";
import { FUND } from "./config";
import { ensureFundAccount } from "./setup";

let db: Db;
afterEach(() => db.close());

const addCash = () =>
  saveAccount(
    db,
    Account.parse({
      id: FUND.cashAccountId,
      name: "MyInvestor cuenta",
      type: "ASSET",
      openingBalanceCents: 419,
      openingDate: "2025-09-02",
    }),
  );

describe("ensureFundAccount", () => {
  it("sin la cuenta de efectivo no crea nada", () => {
    db = openDb(":memory:");
    expect(ensureFundAccount(db)).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM funds").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT id FROM accounts WHERE id = ?").get(FUND.accountId)).toBeUndefined();
  });

  it("con ella crea la cuenta del fondo (a cero, misma apertura) y la fila de funds", () => {
    db = openDb(":memory:");
    addCash();
    expect(ensureFundAccount(db)).toBe(true);
    expect(
      db
        .prepare(
          "SELECT type, opening_balance_cents AS cents, opening_date AS date FROM accounts WHERE id = ?",
        )
        .get(FUND.accountId),
    ).toEqual({ type: "ASSET", cents: 0, date: "2025-09-02" });
    expect(db.prepare("SELECT * FROM funds").all()).toEqual([
      {
        id: FUND.id,
        isin: "IE00BYX5NX33",
        name: FUND.name,
        account_id: "myinvestor-fondo",
        cash_account_id: "myinvestor-cuenta",
      },
    ]);
  });

  it("es idempotente: llamarla otra vez no duplica ni falla", () => {
    db = openDb(":memory:");
    addCash();
    ensureFundAccount(db);
    expect(ensureFundAccount(db)).toBe(true);
    expect(db.prepare("SELECT COUNT(*) AS n FROM funds").get()).toEqual({ n: 1 });
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE id = ?").get(FUND.accountId),
    ).toEqual({ n: 1 });
  });

  it("si la cuenta del fondo ya existía (a mano), no la toca y da de alta la fila", () => {
    db = openDb(":memory:");
    addCash();
    saveAccount(
      db,
      Account.parse({
        id: FUND.accountId,
        name: "Otro nombre",
        type: "ASSET",
        openingDate: "2025-10-01",
      }),
    );
    expect(ensureFundAccount(db)).toBe(true);
    expect(db.prepare("SELECT name FROM accounts WHERE id = ?").get(FUND.accountId)).toEqual({
      name: "Otro nombre",
    });
    expect(db.prepare("SELECT COUNT(*) AS n FROM funds").get()).toEqual({ n: 1 });
  });
});
