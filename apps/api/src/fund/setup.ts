/**
 * Alta del fondo en el libro (encargo 003, P1): la cuenta `myinvestor-fondo` (a precio de coste) y
 * la fila de `funds`. Solo existen si la cuenta de efectivo de MyInvestor ya existe: sin ella no
 * hay nada que invertir. Idempotente: se llama en cada arranque.
 */
import { Account } from "@finanzas/schema";
import type { Db } from "../db/db";
import { getAccount, saveAccount } from "../import/ledger";
import { FUND } from "./config";

/** `true` si el fondo está dado de alta (ya estaba o se acaba de crear). */
export function ensureFundAccount(db: Db): boolean {
  const cash = getAccount(db, FUND.cashAccountId);
  if (cash === undefined) return false;
  if (getAccount(db, FUND.accountId) === undefined) {
    saveAccount(
      db,
      Account.parse({
        id: FUND.accountId,
        name: "MyInvestor fondo",
        type: "ASSET",
        openingBalanceCents: 0,
        openingDate: cash.openingDate,
        institution: "MyInvestor",
      }),
    );
  }
  db.prepare(
    `INSERT INTO funds (id, isin, name, account_id, cash_account_id) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (id) DO NOTHING`,
  ).run(FUND.id, FUND.isin, FUND.name, FUND.accountId, FUND.cashAccountId);
  return true;
}
