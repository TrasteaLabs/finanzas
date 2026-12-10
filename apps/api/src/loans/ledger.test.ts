/** Los asientos de un préstamo: apertura y ajuste del saldo (encargo 006, P2; regla 7). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listEntries } from "../books/entries";
import { type Db, openDb } from "../db/db";
import { computeBalances, loadEntries } from "../import/ledger";
import { createLoan } from "./create";
import { LOAN_EQUITY_ACCOUNT_ID, loanDebtCents, postBalanceSet } from "./ledger";
import { getLoan } from "./store";
import { addBank, addMovement, ctx, loanInput } from "./test-support";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
});
afterEach(() => db.close());

describe("ledger de préstamos", () => {
  it("la cuenta interna de contrapartida viene sembrada, archivada y de ingresos", () => {
    expect(
      db.prepare("SELECT type, archived FROM accounts WHERE id = ?").get(LOAN_EQUITY_ACCOUNT_ID),
    ).toEqual({
      type: "REVENUE",
      archived: 1,
    });
  });

  it("la deuda es el saldo de su cuenta cambiado de signo; sin asientos, 0", () => {
    expect(loanDebtCents(db, "loan-no-existe")).toBe(0);
    createLoan(db, loanInput(), ctx());
    expect(loanDebtCents(db, "loan-hipoteca-de-prueba")).toBe(710_806);
    expect(computeBalances(db).get("loan-hipoteca-de-prueba")).toBe(-710_806);
  });

  it("postBalanceSet: sube o baja la deuda hasta lo dicho y devuelve el asiento; 0 de diferencia, nada", () => {
    createLoan(db, loanInput(), ctx());
    const loan = getLoan(db, "hipoteca-de-prueba");
    if (!loan) throw new Error("falta el préstamo");
    const down = postBalanceSet(db, loan, { on: "2026-11-30", pendingCents: 600_000 }, ctx());
    expect(down).not.toBeNull();
    expect(loanDebtCents(db, loan.accountId, "2026-11-30")).toBe(600_000);
    const up = postBalanceSet(db, loan, { on: "2026-12-30", pendingCents: 650_000 }, ctx());
    expect(up).not.toBeNull();
    expect(loanDebtCents(db, loan.accountId, "2026-12-30")).toBe(650_000);
    expect(postBalanceSet(db, loan, { on: "2026-12-30", pendingCents: 650_000 }, ctx())).toBeNull();
    for (const e of loadEntries(db)) {
      expect(e.splits.reduce((a, s) => a + s.amountCents, 0)).toBe(0);
    }
  });

  it("los asientos internos (apertura y ajuste) no salen en el listado de movimientos (P8)", () => {
    createLoan(db, loanInput(), ctx());
    const loan = getLoan(db, "hipoteca-de-prueba");
    if (!loan) throw new Error("falta el préstamo");
    postBalanceSet(db, loan, { on: "2026-11-30", pendingCents: 600_000 }, ctx());
    expect(loadEntries(db).some((e) => e.description.startsWith("Ajuste del saldo"))).toBe(true);
    addMovement(db, { id: "m1", date: "2026-11-20", cents: -1_500, description: "Café" });
    const listed = listEntries(db, { limit: 50 }).entries;
    expect(listed.map((e) => e.id)).toContain("m1");
    expect(listed.map((e) => e.description)).not.toContain(
      "Ajuste del saldo de Hipoteca de prueba",
    );
    expect(listed.some((e) => /^(Apertura|Ajuste)/.test(e.description))).toBe(false);
    // La deuda sigue en su sitio: ocultar no es borrar.
    expect(loanDebtCents(db, loan.accountId, "2026-11-30")).toBe(600_000);
  });
});
