/** «Adónde fue el dinero» (encargo 010, P4; H17-H18) con un libro inventado. */
import { JournalEntry } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BANK, movement, openBillsDb, SAVINGS, transfer } from "../bills/test-support";
import type { Db } from "../db/db";
import { saveEntry } from "../import/ledger";
import { buildPanel } from "../panel/panel";
import { createCategory } from "./categories";
import { flow } from "./flow";
import { periodFor } from "./period";

let db: Db;
const TODAY = "2026-11-20";
beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

const sum = (nodes: readonly { cents: number }[]) => nodes.reduce((n, x) => n + x.cents, 0);
const pay = () =>
  movement(db, "2026-11-01", 200_000, "TRANSFERENCIA EMPRESA NOMINA", { category: "nomina" });

/** Un traspaso del ahorro al banco (el de `transfer` va al revés). */
function withdraw(date: string, cents: number) {
  saveEntry(
    db,
    JournalEntry.parse({
      id: `w-${date}-${cents}`,
      type: "TRANSFER",
      status: "POSTED",
      occurredAt: `${date}T10:00:00.000Z`,
      settledDate: date,
      description: "RETIRADA",
      splits: [
        { accountId: SAVINGS, amountCents: -cents },
        { accountId: BANK, amountCents: cents },
      ],
    }),
  );
}

describe("flow", () => {
  it("mes vacío: empty y sin bloques", () => {
    const f = flow(db, TODAY, "2026-11");
    expect(f).toMatchObject({ empty: true, sources: [], uses: [], incomeCents: 0 });
  });

  it("nómina, otros ingresos, gasto y traspaso: cada lado suma lo mismo al céntimo", () => {
    pay();
    movement(db, "2026-11-03", 30_001, "INTERESES", { category: "otros-ingresos" });
    movement(db, "2026-11-04", -30_001, "COMPRA", { category: "supermercado" });
    transfer(db, "2026-11-05", 50_000, "A AHORRO");
    const f = flow(db, TODAY, "2026-11");
    expect(sum(f.sources)).toBe(sum(f.uses));
    expect(f.incomeCents).toBe(230_001);
    expect(f.sources.find((n) => n.kind === "PAYROLL")?.cents).toBe(200_000);
    expect(f.sources.find((n) => n.kind === "INCOME")?.cents).toBe(30_001);
    expect(f.uses.find((n) => n.kind === "OWN")?.cents).toBe(50_000);
    expect(f.uses.find((n) => n.kind === "LEFT")?.cents).toBe(230_001 - 30_001 - 50_000);
    expect(f.empty).toBe(false);
  });

  it("sin nómina, los ingresos se llaman «Ingresos»", () => {
    movement(db, "2026-11-03", 10_000, "INTERESES", { category: "otros-ingresos" });
    const f = flow(db, TODAY, "2026-11");
    expect(f.sources.map((n) => n.label)).toEqual(["Ingresos"]);
  });

  it("las transferencias entre cuentas propias no son gasto", () => {
    pay();
    transfer(db, "2026-11-05", 80_000, "A AHORRO");
    const f = flow(db, TODAY, "2026-11");
    expect(f.uses.filter((n) => n.kind === "GROUP")).toEqual([]);
    expect(f.uses.find((n) => n.kind === "OWN")?.cents).toBe(80_000);
  });

  it("lo que vuelve del ahorro resta de «A tus cuentas»", () => {
    pay();
    transfer(db, "2026-11-05", 80_000, "A AHORRO");
    withdraw("2026-11-07", 30_000);
    const f = flow(db, TODAY, "2026-11");
    expect(f.uses.find((n) => n.kind === "OWN")?.cents).toBe(50_000);
    expect(sum(f.sources)).toBe(sum(f.uses));
  });

  it("si vuelve más de lo que salió, la diferencia es «De tus ahorros»", () => {
    pay();
    withdraw("2026-11-07", 40_000);
    const f = flow(db, TODAY, "2026-11");
    expect(f.uses.find((n) => n.kind === "OWN")).toBeUndefined();
    expect(f.sources.find((n) => n.kind === "SAVINGS_DRAW")?.cents).toBe(40_000);
    expect(f.incomeCents).toBe(200_000);
    expect(sum(f.sources)).toBe(sum(f.uses));
  });

  it("gasta más de lo que entra: «De tus ahorros» y «Te quedan» no sale", () => {
    pay();
    movement(db, "2026-11-03", -250_000, "COMPRA GRANDE", { category: "supermercado" });
    const f = flow(db, TODAY, "2026-11");
    expect(f.sources.find((n) => n.kind === "SAVINGS_DRAW")?.cents).toBe(50_000);
    expect(f.uses.find((n) => n.kind === "LEFT")).toBeUndefined();
    expect(sum(f.sources)).toBe(sum(f.uses));
  });

  it("mes sin ingresos pero con gasto: todo sale de los ahorros", () => {
    movement(db, "2026-11-03", -10_000, "COMPRA", { category: "supermercado" });
    const f = flow(db, TODAY, "2026-11");
    expect(f.incomeCents).toBe(0);
    expect(f.sources).toHaveLength(1);
    expect(f.sources[0]).toMatchObject({ kind: "SAVINGS_DRAW", cents: 10_000, pct: 100 });
  });

  it("las cuotas de préstamo van aparte de los grupos", () => {
    pay();
    movement(db, "2026-11-03", -40_000, "CUOTA", { category: "prestamos" });
    const f = flow(db, TODAY, "2026-11");
    expect(f.uses.find((n) => n.kind === "LOANS")?.cents).toBe(40_000);
    expect(f.uses.filter((n) => n.kind === "GROUP")).toEqual([]);
    expect(sum(f.sources)).toBe(sum(f.uses));
  });

  it("10 grupos de gasto: 8 grupos y «Otros» con el resto", () => {
    pay();
    for (let i = 0; i < 10; i++) {
      const c = createCategory(db, { name: `Grupo ${i}`, kind: "EXPENSE", color: "#112233" });
      movement(db, "2026-11-02", -(1_000 * (i + 1)), `GASTO ${i}`, { category: c.id });
    }
    const f = flow(db, TODAY, "2026-11");
    const groups = f.uses.filter((n) => n.kind === "GROUP");
    expect(groups).toHaveLength(8);
    expect(groups[0]?.label).toBe("Grupo 9");
    expect(f.uses.find((n) => n.kind === "OTHER")?.cents).toBe(1_000 + 2_000);
    expect(sum(f.sources)).toBe(sum(f.uses));
  });

  it("una devolución mayor que el gasto de los grupos pequeños resta del grupo mayor", () => {
    pay();
    movement(db, "2026-11-02", -10_000, "COMPRA", { category: "supermercado" });
    const refund = createCategory(db, { name: "Devos", kind: "EXPENSE", color: "#112233" });
    movement(db, "2026-11-03", 3_000, "DEVOLUCION", { category: refund.id });
    const f = flow(db, TODAY, "2026-11");
    expect(f.uses.filter((n) => n.kind === "GROUP")).toHaveLength(1);
    expect(f.uses.find((n) => n.kind === "GROUP")?.cents).toBe(7_000);
    expect(f.uses.find((n) => n.kind === "OTHER")).toBeUndefined();
    expect(sum(f.sources)).toBe(sum(f.uses));
  });

  it("devoluciones mayores que todo el gasto: los lados siguen cuadrando", () => {
    pay();
    movement(db, "2026-11-02", -1_000, "COMPRA", { category: "supermercado" });
    movement(db, "2026-11-03", 5_000, "DEVOLUCION", { category: "supermercado" });
    const f = flow(db, TODAY, "2026-11");
    expect(f.uses.filter((n) => n.cents <= 0)).toEqual([]);
    expect(sum(f.sources)).toBe(sum(f.uses));
  });

  it("devolución de cuota de préstamo: resta y los lados cuadran", () => {
    pay();
    movement(db, "2026-11-03", 4_000, "DEVOLUCION CUOTA", { category: "prestamos" });
    const f = flow(db, TODAY, "2026-11");
    expect(sum(f.sources)).toBe(sum(f.uses));
    expect(f.uses.find((n) => n.kind === "LOANS")).toBeUndefined();
  });

  it("el gasto por grupos es el mismo que el del panel del mismo periodo", () => {
    pay();
    movement(db, "2026-11-03", -12_345, "COMPRA", { category: "supermercado" });
    movement(db, "2026-11-04", -6_789, "OTRA", { category: "ocio-viajes" });
    const f = flow(db, TODAY, "2026-11");
    const panel = buildPanel(db, `${TODAY}T10:00:00.000Z`);
    const spent = f.uses
      .filter((n) => n.kind === "GROUP" || n.kind === "OTHER")
      .reduce((n, x) => n + x.cents, 0);
    const panelSpent = panel.groups
      .filter((g) => g.section === "CURRENT" && g.categoryId !== "prestamos")
      .reduce((n, g) => n + g.totalCents, 0);
    expect(spent).toBe(panelSpent);
  });

  it("cada bloque lleva su porcentaje entero", () => {
    pay();
    movement(db, "2026-11-03", -50_000, "COMPRA", { category: "supermercado" });
    const f = flow(db, TODAY, "2026-11");
    expect(f.sources[0]?.pct).toBe(100);
    expect(f.uses.map((n) => n.pct).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("devuelve el periodo pedido", () => {
    pay();
    expect(flow(db, TODAY, "2026-11").period).toEqual(periodFor(db, TODAY, "2026-11"));
  });
});
