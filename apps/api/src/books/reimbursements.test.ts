/** Devoluciones enganchadas a un gasto (encargo 014, bloque 2). Datos inventados. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { addBank, addMovement } from "../loans/test-support";
import { buildPanel } from "../panel/panel";
import { dashboard } from "./dashboard";
import { getEntryDetail, getEntrySummary, selectEntryRows, UNCATEGORIZED_SQL } from "./entries";
import { candidatesFor, createReimbursement, deleteReimbursement } from "./reimbursements";
import { results } from "./results";
import { spending } from "./spending";

let db: Db;
let n = 0;
const ctx = () => ({ id: `r_${++n}`, now: "2026-11-02T09:00:00.000Z" });

beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
  // 40 € de comida en octubre; tres Bizum de 10 € (dos en octubre, uno en noviembre).
  addMovement(db, {
    id: "comida",
    date: "2026-10-10",
    cents: -4000,
    description: "RESTAURANTE INVENTADO",
    manualCategory: "restaurantes",
  });
  addMovement(db, { id: "b1", date: "2026-10-11", cents: 1000, description: "BIZUM DE MARTA" });
  addMovement(db, { id: "b2", date: "2026-10-12", cents: 1000, description: "BIZUM DE LUIS" });
  addMovement(db, { id: "b3", date: "2026-11-01", cents: 1000, description: "BIZUM DE EVA" });
  addMovement(db, {
    id: "super",
    date: "2026-10-05",
    cents: -2000,
    description: "SUPER INVENTADO",
    manualCategory: "supermercado",
  });
});
afterEach(() => db.close());

const link = (income: string, expense = "comida", cents?: number) =>
  createReimbursement(
    db,
    { incomeEntryId: income, expenseEntryId: expense, ...(cents ? { cents } : {}) },
    ctx(),
  );

const restaurantes = (month: string) =>
  dashboard(db, month).categories.find((c) => c.categoryId === "restaurantes")?.totalCents ?? 0;

describe("enganchar una devolución", () => {
  it("una: el gasto baja en su categoría y el ingreso no cuenta", () => {
    const before = dashboard(db, "2026-10").totals;
    expect(link("b1").cents).toBe(1000);
    expect(restaurantes("2026-10")).toBe(3000);
    const after = dashboard(db, "2026-10").totals;
    expect(after.expenseCents).toBe(before.expenseCents - 1000);
    expect(after.incomeCents).toBe(before.incomeCents - 1000);
  });

  it("tres, una en otro mes: el gasto baja en el mes del gasto; noviembre pierde el ingreso", () => {
    link("b1");
    link("b2");
    link("b3");
    expect(restaurantes("2026-10")).toBe(1000);
    expect(dashboard(db, "2026-11").totals.incomeCents).toBe(0);
    // La madre (Comida) también baja.
    expect(
      dashboard(db, "2026-10").categories.find((c) => c.categoryId === "comida")?.totalCents,
    ).toBe(3000);
  });

  it("parcial: solo la parte enganchada; lo que sobra del ingreso sigue siendo ingreso", () => {
    link("b1", "comida", 400);
    expect(restaurantes("2026-10")).toBe(3600);
    expect(dashboard(db, "2026-10").totals.incomeCents).toBe(1600);
  });

  it("la suma no puede pasar del gasto ni del ingreso", () => {
    addMovement(db, { id: "grande", date: "2026-10-12", cents: 5000, description: "BIZUM" });
    expect(() => link("grande")).not.toThrow(); // engancha lo que cabe: 40 €
    expect(getEntrySummary(db, "comida").reimbursedCents).toBe(4000);
    expect(() => link("b1")).toThrow(/devuelto entero/);
    expect(() => link("b1", "comida", 100)).toThrow(/pasaría del gasto/);
    expect(() => link("b2", "super", 1500)).toThrow(/más de lo que entró/);
  });

  it("no se repite, ni con un gasto como devolución, ni con un ingreso como gasto", () => {
    link("b1", "comida", 100);
    expect(() => link("b1", "comida", 100)).toThrow(/ya está enganchado/);
    expect(() => link("super", "comida")).toThrow(/tiene que ser un ingreso/);
    expect(() => link("b2", "b1")).toThrow(/Solo se engancha a un gasto/);
  });

  it("desenganchar devuelve las cifras y el ingreso vuelve a la cola", () => {
    const uncategorized = () => selectEntryRows(db, UNCATEGORIZED_SQL).map((r) => r.id);
    expect(uncategorized()).toContain("b1");
    const r = link("b1");
    expect(uncategorized()).not.toContain("b1");
    expect(getEntryDetail(db, "b1").reimbursements).toEqual([
      {
        id: r.id,
        cents: 1000,
        other: {
          id: "comida",
          description: "RESTAURANTE INVENTADO",
          effectiveDate: "2026-10-10",
          amountCents: -4000,
          accountId: "banco",
        },
      },
    ]);
    deleteReimbursement(db, r.id);
    expect(restaurantes("2026-10")).toBe(4000);
    expect(uncategorized()).toContain("b1");
    expect(getEntryDetail(db, "comida").reimbursements).toEqual([]);
    expect(() => deleteReimbursement(db, r.id)).toThrow(/no existe/);
  });

  it("desenganchar no devuelve a Revisión un ingreso que ya se había ignorado", () => {
    const uncategorized = () => selectEntryRows(db, UNCATEGORIZED_SQL).map((r) => r.id);
    db.prepare(
      "UPDATE journal_entries SET reviewed_at = '2026-10-20T08:00:00.000Z' WHERE id = 'b1'",
    ).run();
    expect(uncategorized()).not.toContain("b1");
    const r = link("b1");
    deleteReimbursement(db, r.id);
    expect(uncategorized()).not.toContain("b1");
  });

  it("con dos enganches, vuelve a Revisión al quitar el último, en cualquier orden", () => {
    const uncategorized = () => selectEntryRows(db, UNCATEGORIZED_SQL).map((r) => r.id);
    const a = createReimbursement(
      db,
      { incomeEntryId: "b1", expenseEntryId: "comida", cents: 500 },
      { id: "ra", now: "2026-11-02T09:00:00.000Z" },
    );
    const b = createReimbursement(
      db,
      { incomeEntryId: "b1", expenseEntryId: "super", cents: 500 },
      { id: "rb", now: "2026-11-03T09:00:00.000Z" },
    );
    deleteReimbursement(db, a.id);
    expect(uncategorized()).not.toContain("b1");
    deleteReimbursement(db, b.id);
    expect(uncategorized()).toContain("b1");
  });

  it("un gasto sin categoría también baja (en «Sin categoría»)", () => {
    addMovement(db, { id: "sin", date: "2026-10-15", cents: -3000, description: "CENA" });
    link("b1", "sin");
    const none = dashboard(db, "2026-10").categories.find(
      (c) => c.categoryId === null && c.kind === "EXPENSE",
    );
    expect(none?.totalCents).toBe(2000);
  });

  it("el saldo de la cuenta no cambia", () => {
    const balance = () =>
      (
        db
          .prepare("SELECT SUM(amount_cents) AS s FROM splits WHERE account_id = 'banco'")
          .get() as {
          s: number;
        }
      ).s;
    const before = balance();
    link("b1");
    expect(balance()).toBe(before);
  });

  it("panel, resultados, gasto por categoría y dashboard dan la misma cifra neta", () => {
    link("b1");
    link("b3");
    const month = dashboard(db, "2026-10").totals;
    const spent = spending(db, "2026-10-01", "2026-10-31").totals;
    const res = results(db, { from: "2026-10", compare: "previous" }, "2026-11-02").totals;
    const panel = buildPanel(db, "2026-10-31T12:00:00.000Z").incomeExpense;
    expect(spent).toEqual(month);
    expect([res.expenseCents, res.incomeCents]).toEqual([month.expenseCents, month.incomeCents]);
    expect([panel.expenseCents, panel.incomeCents]).toEqual([
      month.expenseCents,
      month.incomeCents,
    ]);
    expect(month.expenseCents).toBe(4000);
  });
});

describe("candidatos", () => {
  it("primero el gasto que el Bizum divide en partes; nada fuera de los 45 días", () => {
    addMovement(db, { id: "viejo", date: "2026-08-01", cents: -3000, description: "VIEJO" });
    const { candidates, remainingCents } = candidatesFor(db, "b2");
    expect(remainingCents).toBe(1000);
    expect(candidates.map((c) => [c.entry.id, c.share])).toEqual([
      ["comida", "QUARTER"],
      ["super", "HALF"],
    ]);
  });

  it("lo ya devuelto cuenta: si al gasto no le queda, no sale", () => {
    addMovement(db, { id: "grande", date: "2026-10-12", cents: 5000, description: "BIZUM" });
    link("grande", "comida", 3500);
    expect(candidatesFor(db, "b2").candidates.map((c) => c.entry.id)).toEqual(["super"]);
  });

  it("un ingreso ya enganchado entero no tiene candidatos; un gasto no es una devolución", () => {
    link("b1");
    expect(candidatesFor(db, "b1")).toEqual({ remainingCents: 0, candidates: [] });
    expect(() => candidatesFor(db, "comida")).toThrow(/Solo un ingreso/);
  });
});
