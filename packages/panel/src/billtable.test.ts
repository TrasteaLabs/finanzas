/** La tabla de recibos del panel de escritorio (encargo 014). Datos inventados. */
import { describe, expect, it } from "vitest";
import { type BillTableInput, billTable, initialOf } from "./billtable";
import { formatCents } from "./format";

const row = (over: Partial<BillTableInput>): BillTableInput => ({
  id: "x",
  name: "Recibo",
  period: "MONTHLY",
  status: "PENDING",
  dueOn: "2026-11-20",
  paidOn: null,
  paidCents: null,
  expectedCents: 1299,
  variable: false,
  change: null,
  subscription: false,
  categoryId: null,
  ...over,
});

describe("billTable", () => {
  it("retrasados, pendientes por fecha, pasados (el último arriba) y otro mes; los parados fuera", () => {
    const view = billTable([
      row({ id: "p2", status: "PAID", paidOn: "2026-11-03", paidCents: 500 }),
      row({ id: "n", status: "NOT_THIS_MONTH", dueOn: null, period: "ANNUAL" }),
      row({ id: "e2", dueOn: "2026-11-28" }),
      row({ id: "s", status: "STOPPED" }),
      row({ id: "l", status: "LATE", dueOn: "2026-11-08" }),
      row({ id: "e1", dueOn: "2026-11-20" }),
      row({ id: "p1", status: "PAID", paidOn: "2026-11-10", paidCents: 600 }),
    ]);
    expect(view.rows.map((r) => r.id)).toEqual(["l", "e1", "e2", "p1", "p2", "n"]);
    expect(view.rows.map((r) => [r.status, r.tone, r.date])).toEqual([
      ["Retrasado", "late", "8 nov"],
      ["Pendiente", "pending", "20 nov"],
      ["Pendiente", "pending", "28 nov"],
      ["Pasado", "paid", "10 nov"],
      ["Pasado", "paid", "3 nov"],
      ["No toca este mes", "later", "—"],
    ]);
    expect(view.rows[3]?.amount).toBe(formatCents(600));
    expect(view.rows[5]?.period).toBe("Anual");
    expect(view).toMatchObject({ hidden: 0, empty: false });
  });

  it("a igual estado y fecha, por nombre; lo que no cabe se cuenta", () => {
    const view = billTable(
      [row({ id: "b", name: "Beta" }), row({ id: "a", name: "Alfa" }), row({ id: "c" })],
      2,
    );
    expect(view.rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(view.hidden).toBe(1);
  });

  it("«ha subido», variable con «unos» y la etiqueta para el lector", () => {
    const [r] = billTable([
      row({ name: "luz", variable: true, expectedCents: 6150, change: { direction: "UP" } }),
    ]).rows;
    expect(r).toMatchObject({ up: true, initial: "L" });
    expect(r?.amount).toMatch(/^unos 61\s€$/u);
    expect(r?.label).toMatch(/^luz, mensual: Pendiente el 20 nov, unos 61.+Ha subido$/);
    const [paidNoAmount] = billTable([row({ status: "PAID", paidOn: null, paidCents: null })]).rows;
    expect(paidNoAmount?.date).toBe("—");
    expect(paidNoAmount?.label).not.toContain(" el ");
    const [down] = billTable([row({ change: { direction: "DOWN" } })]).rows;
    expect(down?.up).toBe(false);
  });

  it("sin recibos activos, vacía", () => {
    expect(billTable([row({ status: "STOPPED" })])).toEqual({ rows: [], hidden: 0, empty: true });
  });

  it("la inicial: la primera letra o cifra; «?» sin ninguna", () => {
    expect(initialOf("  ñu tv")).toBe("Ñ");
    expect(initialOf("*** 3M")).toBe("3");
    expect(initialOf("--")).toBe("?");
  });
});
