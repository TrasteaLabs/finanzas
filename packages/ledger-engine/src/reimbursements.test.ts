import { describe, expect, it } from "vitest";
import {
  netOfReimbursements,
  reimbursementCandidates,
  reimbursementProblem,
} from "./reimbursements";

const rows = [
  { entryId: "comida", amount: -4000, month: "2026-10" },
  { entryId: "bizum1", amount: 1000, month: "2026-10" },
  { entryId: "bizum2", amount: 1000, month: "2026-11" },
  { entryId: "nomina", amount: 200000, month: "2026-10" },
];

describe("netOfReimbursements", () => {
  it("sin enganches, todo igual", () => {
    expect(netOfReimbursements(rows, [])).toEqual(rows);
  });

  it("varias devoluciones bajan el gasto y anulan los ingresos enganchados", () => {
    const net = netOfReimbursements(rows, [
      { incomeEntryId: "bizum1", expenseEntryId: "comida", cents: 1000 },
      { incomeEntryId: "bizum2", expenseEntryId: "comida", cents: 1000 },
    ]);
    expect(net.map((r) => r.amount)).toEqual([-2000, 0, 0, 200000]);
    // La de noviembre baja el gasto de octubre (el mes del gasto) y se va de noviembre.
    expect(net[0]?.month).toBe("2026-10");
    expect(net[3]).toBe(rows[3]);
  });

  it("parcial: solo cuenta la parte enganchada", () => {
    const net = netOfReimbursements(rows, [
      { incomeEntryId: "bizum1", expenseEntryId: "comida", cents: 600 },
    ]);
    expect(net.map((r) => r.amount)).toEqual([-3400, 400, 1000, 200000]);
  });

  it("un enganche cuyo gasto o ingreso no está entre las filas no cambia nada más", () => {
    const net = netOfReimbursements(rows, [
      { incomeEntryId: "fuera", expenseEntryId: "otro", cents: 500 },
    ]);
    expect(net.map((r) => r.amount)).toEqual(rows.map((r) => r.amount));
  });
});

describe("reimbursementProblem", () => {
  const base = {
    expenseCents: 4000,
    incomeCents: 1000,
    linkedToExpenseCents: 0,
    linkedFromIncomeCents: 0,
  };
  it("vale si cabe", () => {
    expect(reimbursementProblem({ ...base, cents: 1000 })).toBeNull();
  });
  it("0, negativo o decimal: no", () => {
    expect(reimbursementProblem({ ...base, cents: 0 })).toMatch(/más de 0/);
    expect(reimbursementProblem({ ...base, cents: -5 })).toMatch(/más de 0/);
    expect(reimbursementProblem({ ...base, cents: 1.5 })).toMatch(/más de 0/);
  });
  it("la suma no pasa del gasto", () => {
    expect(reimbursementProblem({ ...base, linkedToExpenseCents: 3500, cents: 1000 })).toMatch(
      /pasaría del gasto/,
    );
  });
  it("ni del ingreso", () => {
    expect(reimbursementProblem({ ...base, linkedFromIncomeCents: 500, cents: 600 })).toMatch(
      /más de lo que entró/,
    );
  });
});

describe("reimbursementCandidates", () => {
  const income = { date: "2026-10-20", cents: 1000 };
  const e = (entryId: string, date: string, cents: number, linkedCents = 0) => ({
    entryId,
    date,
    cents,
    linkedCents,
  });

  it("primero las partes exactas (medio, tercio, cuarto), luego por cercanía", () => {
    const ranked = reimbursementCandidates(income, [
      e("cerca", "2026-10-19", 2500),
      e("tercio", "2026-10-01", 3000),
      e("medio", "2026-10-10", 2000),
      e("cuarto", "2026-10-15", 4000),
      e("igual", "2026-10-20", 1000),
    ]);
    expect(ranked.map((r) => [r.entryId, r.share])).toEqual([
      ["cuarto", "QUARTER"],
      ["medio", "HALF"],
      ["tercio", "THIRD"],
      ["igual", null],
      ["cerca", null],
    ]);
  });

  it("un tercio con redondeo (13,33 de 40,00) cuenta como tercio", () => {
    const [first] = reimbursementCandidates({ date: "2026-10-20", cents: 1333 }, [
      e("comida", "2026-10-18", 4000),
    ]);
    expect(first?.share).toBe("THIRD");
  });

  it("fuera de plazo, posterior, más pequeño o ya devuelto: fuera", () => {
    expect(
      reimbursementCandidates(income, [
        e("viejo", "2026-09-04", 3000),
        e("despues", "2026-10-21", 3000),
        e("pequeno", "2026-10-19", 900),
        e("devuelto", "2026-10-19", 3000, 2500),
      ]),
    ).toEqual([]);
  });

  it("el día 45 sí entra; a igualdad, el de menor importe y luego por id", () => {
    const ranked = reimbursementCandidates(income, [
      e("b", "2026-09-05", 1500),
      e("a", "2026-09-05", 1500),
      e("c", "2026-09-05", 1200),
    ]);
    expect(ranked.map((r) => r.entryId)).toEqual(["c", "a", "b"]);
    expect(ranked[0]?.daysBefore).toBe(45);
  });

  it("sin gastos: ninguno", () => {
    expect(reimbursementCandidates(income, [])).toEqual([]);
  });
});
