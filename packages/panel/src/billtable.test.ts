/** «Próximos recibos» de Inicio (encargos 014 y 024). Datos inventados. */
import { describe, expect, it } from "vitest";
import { BILL_TABLE_TEXTS, type BillTableInput, initialOf, nextBills } from "./billtable";
import { formatCents } from "./format";

const row = (over: Partial<BillTableInput>): BillTableInput => ({
  id: "x",
  name: "Recibo",
  period: "MONTHLY",
  status: "PENDING",
  dueOn: "2026-11-20",
  expectedCents: 1299,
  variable: false,
  change: null,
  subscription: false,
  categoryId: null,
  ...over,
});

/** Un mes con solo recibos. */
const only = (bills: BillTableInput[]) => ({ bills, loans: [], upcoming: [] });

describe("nextBills", () => {
  it("solo lo que falta: retrasados y por fecha, con cuotas y lo que cae antes de la nómina", () => {
    const view = nextBills({
      bills: [
        row({ id: "p", status: "PAID" }),
        row({ id: "n", status: "NOT_THIS_MONTH", dueOn: null }),
        row({ id: "s", status: "STOPPED" }),
        row({ id: "e2", dueOn: "2026-11-28" }),
        row({ id: "l", status: "LATE", dueOn: "2026-11-08" }),
      ],
      loans: [row({ id: "cuota", kind: "LOAN", dueOn: "2026-11-20", period: "ANNUAL" })],
      upcoming: [
        row({ id: "dic", dueOn: "2026-12-02" }),
        row({ id: "ahorro", kind: "OWN_TRANSFER", dueOn: "2026-12-01" }),
      ],
    });
    expect(view.rows.map((r) => [r.id, r.status, r.tone, r.date])).toEqual([
      ["l", "Retrasado", "late", "8 nov"],
      ["cuota", "Pendiente", "pending", "20 nov"],
      ["e2", "Pendiente", "pending", "28 nov"],
      ["dic", "Pendiente", "pending", "2 dic"],
    ]);
    expect(view.rows[1]?.period).toBe("Anual");
    expect(view).toMatchObject({ hidden: 0, empty: null });
  });

  it("a igual estado y fecha, por nombre; lo que no cabe se cuenta", () => {
    const view = nextBills(
      only([row({ id: "b", name: "Beta" }), row({ id: "a", name: "Alfa" }), row({ id: "c" })]),
      2,
    );
    expect(view.rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(view.hidden).toBe(1);
  });

  it("los que aún no tienen fecha van al final", () => {
    const sin = row({ id: "sin", dueOn: null });
    const con = row({ id: "con" });
    for (const bills of [
      [sin, con],
      [con, sin],
    ]) {
      expect(nextBills(only(bills)).rows.map((r) => r.id)).toEqual(["con", "sin"]);
    }
  });

  it("«ha subido», variable con «unos» y la etiqueta para el lector", () => {
    const [r] = nextBills(
      only([
        row({ name: "luz", variable: true, expectedCents: 6150, change: { direction: "UP" } }),
      ]),
    ).rows;
    expect(r).toMatchObject({ up: true, initial: "L" });
    expect(r?.amount).toMatch(/^unos 61\s€$/u);
    expect(r?.label).toMatch(/^luz, mensual: Pendiente el 20 nov, unos 61.+Ha subido$/);
    const [undated] = nextBills(only([row({ dueOn: null })])).rows;
    expect(undated?.date).toBe("—");
    expect(undated?.label).not.toContain(" el ");
    const [down] = nextBills(only([row({ change: { direction: "DOWN" } })])).rows;
    expect(down?.up).toBe(false);
  });

  it("sin nada por pasar dice si es que ya está todo o si aún no hay recibos", () => {
    const paid = nextBills(only([row({ status: "PAID" })]));
    expect(paid).toEqual({ rows: [], hidden: 0, empty: BILL_TABLE_TEXTS.allPaid });
    expect(nextBills(only([])).empty).toBe(BILL_TABLE_TEXTS.empty);
  });

  it("la inicial: la primera letra o cifra; «?» sin ninguna", () => {
    expect(initialOf("  ñu tv")).toBe("Ñ");
    expect(initialOf("*** 3M")).toBe("3");
    expect(initialOf("--")).toBe("?");
  });
});
