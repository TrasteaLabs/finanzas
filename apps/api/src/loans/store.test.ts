/** Lectura y escritura de préstamos, tramos y eventos (encargo 006, P2). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { createLoan } from "./create";
import { addLoanEvent, feeTiers, getLoan, listLoans, loanAccountIds, loanEvents } from "./store";
import { addBank, counter, ctx, loanInput, NOW } from "./test-support";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
});
afterEach(() => db.close());

describe("store", () => {
  it("sin préstamos: nada", () => {
    expect(listLoans(db)).toEqual([]);
    expect(getLoan(db, "x")).toBeUndefined();
    expect(loanAccountIds(db).size).toBe(0);
    expect(feeTiers(db, "x")).toEqual([]);
    expect(loanEvents(db, "x")).toEqual([]);
  });

  it("lo guardado se lee igual, con las condiciones completas y los tramos en su orden", () => {
    createLoan(db, loanInput(), ctx());
    const loan = getLoan(db, "hipoteca-de-prueba");
    expect(loan?.terms).toEqual(loanInput().terms);
    expect(feeTiers(db, "hipoteca-de-prueba")).toEqual(loanInput().feeTiers);
    expect(loanAccountIds(db)).toEqual(new Set(["loan-hipoteca-de-prueba"]));
  });

  it("los préstamos salen por nombre", () => {
    createLoan(db, loanInput({ name: "Zeta" }), ctx());
    createLoan(db, loanInput({ name: "Alfa" }), {
      today: "2026-11-02",
      now: NOW,
      newId: counter("b"),
    });
    expect(listLoans(db).map((l) => l.id)).toEqual(["alfa", "zeta"]);
  });

  it("los eventos se leen por orden de creación y de los tres tipos", () => {
    createLoan(db, loanInput(), ctx());
    const base = { loanId: "hipoteca-de-prueba", entryId: null, createdAt: NOW };
    addLoanEvent(db, {
      ...base,
      id: "e1",
      effectiveOn: "2026-12-31",
      event: { kind: "RATE_CHANGE", fromInstallment: 12, rateE6: 20_000 },
    });
    addLoanEvent(db, {
      ...base,
      id: "e2",
      effectiveOn: "2027-01-31",
      event: { kind: "PREPAYMENT", on: "2027-01-31", amountCents: 100_000, mode: "REDUCE_TERM" },
    });
    expect(loanEvents(db, "hipoteca-de-prueba")).toEqual([
      { kind: "BALANCE_SET", on: "2026-10-31", pendingCents: 710_806 },
      { kind: "RATE_CHANGE", fromInstallment: 12, rateE6: 20_000 },
      { kind: "PREPAYMENT", on: "2027-01-31", amountCents: 100_000, mode: "REDUCE_TERM" },
    ]);
  });
});
