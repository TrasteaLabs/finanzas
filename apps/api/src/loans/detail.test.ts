/** La ficha y el resumen de un préstamo (encargo 006, P2; H9 y H13). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { changeRate, createLoan } from "./create";
import { listLoanSummaries, loanDetail, simulateLoan } from "./detail";
import { addBank, counter, ctx, loanInput, NOW, TODAY } from "./test-support";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
});
afterEach(() => db.close());

describe("detail", () => {
  it("un préstamo que no existe: 404", () => {
    expect(() => loanDetail(db, "nada", TODAY)).toThrow(/No existe/);
  });

  it("la cuota y el tipo que se enseñan son los de la próxima cuota", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    changeRate(db, id, { rateE6: 20_000, fromInstallment: 12, confirm: true }, ctx());
    const before = loanDetail(db, id, TODAY);
    expect(before.rateE6).toBe(30_000);
    expect(before.paymentCents).toBe(before.rows[10]?.paymentCents);
    const later = loanDetail(db, id, "2026-12-31");
    expect(later.rateE6).toBe(20_000);
    expect(later.paymentCents).toBe(later.rows[12]?.paymentCents);
  });

  it("acabado el cuadro, la cuota es 0 y quedan 0 cuotas", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const end = loanDetail(db, id, "2028-01-31");
    expect(end).toMatchObject({ installmentsLeft: 0, paymentCents: 0, endsOn: "2027-12-31" });
  });

  it("el resumen de la lista sale ordenado por nombre", () => {
    createLoan(db, loanInput({ name: "Zeta" }), ctx());
    createLoan(db, loanInput({ name: "Alfa" }), { today: TODAY, now: NOW, newId: counter("b") });
    expect(listLoanSummaries(db, TODAY).map((s) => s.id)).toEqual(["alfa", "zeta"]);
    expect(listLoanSummaries(db, TODAY)[0]).not.toHaveProperty("rows");
  });
});

describe("el estado de cada fila del cuadro", () => {
  it("pagada es lo cubierto por el saldo puesto o con pago en el libro; «la que toca» es la primera sin pagar", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const detail = loanDetail(db, id, TODAY);
    expect(detail.rows.filter((r) => r.paid).map((r) => r.n)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    expect(detail.rows.filter((r) => r.next).map((r) => r.n)).toEqual([11]);
    expect(detail.compensation).toBeNull();
  });

  it("con todo pagado no hay «la que toca»", () => {
    const { id } = createLoan(
      db,
      loanInput({ statedPending: { on: "2027-12-31", cents: 0 } }),
      ctx(),
    );
    const detail = loanDetail(db, id, TODAY);
    expect(detail.rows.every((r) => r.paid && !r.next)).toBe(true);
  });

  it("los intereses pagados y por pagar salen de las filas pagadas y las que faltan", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const d = loanDetail(db, id, TODAY);
    const sum = (rs: typeof d.rows) => rs.reduce((a, r) => a + r.interestCents, 0);
    expect(d.interestPaidCents).toBe(sum(d.rows.filter((r) => r.paid)));
    expect(d.interestLeftCents).toBe(sum(d.rows.filter((r) => !r.paid)));
  });
});

describe("el simulador (H10): solo calcula, no apunta nada", () => {
  const entries = () =>
    (db.prepare("SELECT COUNT(*) AS n FROM journal_entries").get() as { n: number }).n;
  const events = () =>
    (db.prepare("SELECT COUNT(*) AS n FROM loan_events").get() as { n: number }).n;

  it("amortizar ahorra intereses y la comisión sale de los tramos de la ficha, como máximo", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const before = [entries(), events()];
    const r = simulateLoan(db, id, { amountCents: 200_000, on: "2026-11-30", mode: "REDUCE_TERM" });
    expect(r.paysOff).toBe(false);
    expect(r.after).not.toBeNull();
    expect(r.savedInterestCents).toBeGreaterThan(0);
    expect(r.installmentsSaved).toBeGreaterThan(0);
    expect(r.feeIsMax).toBe(true);
    expect(r.feeCents).toBeGreaterThan(0);
    expect([entries(), events()]).toEqual(before);
  });

  it("bajar la cuota deja el mismo final y una cuota menor", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const r = simulateLoan(db, id, {
      amountCents: 200_000,
      on: "2026-11-30",
      mode: "REDUCE_PAYMENT",
    });
    expect(r.after?.endsOn).toBe(r.before.endsOn);
    expect(r.after?.paymentCents).toBeLessThan(r.before.paymentCents);
  });

  it("importe 0: sin resultado; mayor que lo que debes: queda pagado", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const zero = simulateLoan(db, id, { amountCents: 0, on: "2026-11-30", mode: "REDUCE_TERM" });
    expect(zero.after).toBeNull();
    expect(zero.savedInterestCents).toBe(0);
    const all = simulateLoan(db, id, {
      amountCents: 9_999_999,
      on: "2026-11-30",
      mode: "REDUCE_TERM",
    });
    expect(all.paysOff).toBe(true);
    expect(all.after).toBeNull();
  });

  it("un préstamo que no existe: 404", () => {
    expect(() =>
      simulateLoan(db, "nada", { amountCents: 1, on: TODAY, mode: "REDUCE_TERM" }),
    ).toThrow(/No existe/);
  });
});

describe("sin saldo puesto: se debe «nada sabido», no 0 €", () => {
  it("un préstamo sin ningún apunte en su cuenta no sabe lo que se debe", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    db.exec("PRAGMA foreign_keys = OFF");
    const ids = db
      .prepare("SELECT entry_id AS id FROM splits WHERE account_id = ?")
      .all(`loan-${id}`) as Array<{ id: string }>;
    for (const e of ids) {
      db.prepare("DELETE FROM loan_payments WHERE entry_id = ?").run(e.id);
      db.prepare("DELETE FROM loan_events WHERE entry_id = ?").run(e.id);
      db.prepare("DELETE FROM splits WHERE entry_id = ?").run(e.id);
      db.prepare("DELETE FROM journal_entries WHERE id = ?").run(e.id);
    }
    db.exec("PRAGMA foreign_keys = ON");
    expect(loanDetail(db, id, TODAY)).toMatchObject({
      pendingCents: null,
      myPendingCents: null,
      paidPct: 0,
    });
  });
});
