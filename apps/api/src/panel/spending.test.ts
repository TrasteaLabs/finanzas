/**
 * El gasto del panel de escritorio (encargo 014, bloque 4): la serie de 12 meses, las tres fichas
 * y la categoría de los recibos. Datos inventados; hoy es el 15 de noviembre de 2026.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFromEntry, patchBill } from "../bills/actions";
import { loadContext, rowsFor } from "../bills/month";
import { movement, NOW, openBillsDb, TODAY } from "../bills/test-support";
import { dashboard } from "../books/dashboard";
import { createReimbursement } from "../books/reimbursements";
import type { Db } from "../db/db";
import { counter } from "../loans/test-support";
import { buildPanel } from "./panel";

let db: Db;
const newId = counter("b");
const ctx = { today: TODAY, now: NOW, newId };
beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

const spending = () => {
  const s = buildPanel(db, NOW).spending;
  if (!s) throw new Error("sin spending");
  return s;
};

describe("la gráfica del año", () => {
  it("12 meses hasta hoy; cada categoría de primer nivel suma sus detalles; sin clasificar al final", () => {
    movement(db, "2026-11-02", -3000, "SUPER INVENTADO", { category: "supermercado" });
    movement(db, "2026-11-03", -2000, "BAR INVENTADO", { category: "restaurantes" });
    movement(db, "2026-10-05", -10000, "TIENDA INVENTADA", { category: "compras" });
    movement(db, "2026-11-04", -700, "RARO INVENTADO");
    movement(db, "2026-11-05", 99999, "NOMINA INVENTADA", { category: "nomina" });
    const { year } = spending();
    expect(year.months[0]).toBe("2025-12");
    expect(year.months[11]).toBe("2026-11");
    expect(year.series.map((s) => [s.categoryId, s.name, s.cents[10], s.cents[11]])).toEqual([
      ["compras", "Compras", 10000, 0],
      ["comida", "Comida", 0, 5000],
      [null, "Sin categoría", 0, 700],
    ]);
    // El último mes suma lo mismo que la cifra del mes y que el dashboard.
    const last = year.series.reduce((n, s) => n + (s.cents[11] ?? 0), 0);
    expect(last).toBe(spending().totalCents);
    expect(last).toBe(dashboard(db, "2026-11").totals.expenseCents);
  });

  it("año incompleto: los meses antes del primero con datos no son ceros, se marcan", () => {
    movement(db, "2026-09-10", -1000, "SUPER INVENTADO", { category: "supermercado" });
    const { year } = spending();
    expect(year.firstMonth).toBe("2026-09");
    // Septiembre empezó el día 10: se pinta, pero la media cuenta desde octubre (022).
    expect(year.firstWholeMonth).toBe("2026-10");
    // Un mes con datos y sin gasto (octubre) sí es cero.
    expect(year.series[0]?.cents.slice(9)).toEqual([1000, 0, 0]);
  });

  it("libro vacío: sin series y sin primer mes", () => {
    const { year, normalCents, rest } = spending();
    expect(year.series).toEqual([]);
    expect(year.firstMonth).toBeNull();
    expect(year.firstWholeMonth).toBeNull();
    expect(normalCents).toBeNull();
    expect(rest).toEqual({ cents: 0, top: null });
  });

  it("neto de devoluciones: el gasto baja en su mes aunque el Bizum llegue después", () => {
    const cena = movement(db, "2026-10-28", -4000, "CENA INVENTADA", { category: "restaurantes" });
    const bizum = movement(db, "2026-11-02", 1000, "BIZUM DE MARTA");
    createReimbursement(db, { incomeEntryId: bizum, expenseEntryId: cena }, { id: "r1", now: NOW });
    const comida = spending().year.series.find((s) => s.categoryId === "comida");
    expect(comida?.cents[10]).toBe(3000);
  });

  it("«lo normal» es la media de los 3 meses anteriores con datos", () => {
    movement(db, "2026-08-02", -1000, "A", { category: "compras" });
    movement(db, "2026-09-10", -2000, "B", { category: "compras" });
    movement(db, "2026-10-10", -4000, "C", { category: "compras" });
    movement(db, "2026-11-10", -9000, "D", { category: "compras" });
    // (10 + 20 + 40) / 3 = 23,33 €
    expect(spending().normalCents).toBe(2333);
  });
});

describe("las tres fichas", () => {
  it("sin préstamos no hay ficha de préstamos; sin suscripciones, cero", () => {
    movement(db, "2026-11-02", -3000, "SUPER INVENTADO", { category: "supermercado" });
    const s = spending();
    expect(s.loans).toBeNull();
    expect(s.subscriptions).toEqual({ cents: 0, monthlyCents: 0, count: 0, proratedCount: 0 });
    expect(s.rest).toEqual({
      cents: 3000,
      top: { categoryId: "comida", name: "Comida", cents: 3000 },
    });
  });

  it("suscripciones: las de la categoría, con la anual prorrateada; el resto no las cuenta", () => {
    const tv = movement(db, "2026-11-03", -1299, "STREAMING INVENTADO", {
      category: "suscripciones",
    });
    const nube = movement(db, "2026-03-03", -11988, "NUBE INVENTADA", {
      category: "suscripciones",
    });
    const luz = movement(db, "2026-11-04", -6000, "LUZ INVENTADA", { category: "casa" });
    createFromEntry(db, tv, "MONTHLY", ctx);
    createFromEntry(db, nube, "ANNUAL", ctx);
    createFromEntry(db, luz, "MONTHLY", ctx);
    const s = spending();
    // 12,99 + 119,88 / 12 = 12,99 + 9,99
    // Este mes solo se ha cargado la mensual: la ficha es lo cargado y las tres suman el mes (022).
    expect(s.subscriptions).toEqual({
      cents: 1299,
      monthlyCents: 2298,
      count: 2,
      proratedCount: 1,
    });
    expect((s.loans?.cents ?? 0) + (s.subscriptions.cents ?? 0) + s.rest.cents).toBe(s.totalCents);
    expect(s.rest).toEqual({ cents: 6000, top: { categoryId: "casa", name: "Casa", cents: 6000 } });
  });

  it("un recibo parado no cuenta", () => {
    const tv = movement(db, "2026-11-03", -1299, "STREAMING INVENTADO", {
      category: "suscripciones",
    });
    const id = createFromEntry(db, tv, "MONTHLY", ctx);
    patchBill(db, id, { paused: true }, ctx);
    expect(spending().subscriptions.count).toBe(0);
  });
});

describe("la categoría de un recibo", () => {
  const billRow = (id: string) => {
    const c = loadContext(db, TODAY);
    return rowsFor(c, "2026-11").bills.find((r) => r.id === id);
  };

  it("sale de sus últimos cargos y se puede poner a mano; `null` vuelve a la automática", () => {
    movement(db, "2026-09-03", -1299, "STREAMING INVENTADO", { category: "ocio-viajes" });
    movement(db, "2026-10-03", -1299, "STREAMING INVENTADO", { category: "suscripciones" });
    const last = movement(db, "2026-11-03", -1299, "STREAMING INVENTADO", {
      category: "suscripciones",
    });
    const id = createFromEntry(db, last, "MONTHLY", ctx);
    expect(billRow(id)).toMatchObject({
      categoryId: "suscripciones",
      categoryManual: false,
      subscription: true,
    });
    patchBill(db, id, { categoryId: "ocio-viajes" }, ctx);
    expect(billRow(id)).toMatchObject({
      categoryId: "ocio-viajes",
      categoryManual: true,
      subscription: false,
    });
    patchBill(db, id, { categoryId: null }, ctx);
    expect(billRow(id)).toMatchObject({ categoryId: "suscripciones", categoryManual: false });
  });

  it("a igualdad entre sus 3 últimos cargos, la del más reciente; sin ninguna, null", () => {
    movement(db, "2026-09-03", -500, "APP INVENTADA", { category: "compras" });
    const last = movement(db, "2026-10-03", -500, "APP INVENTADA", { category: "suscripciones" });
    const id = createFromEntry(db, last, "MONTHLY", ctx);
    expect(billRow(id)?.categoryId).toBe("suscripciones");
    const bare = movement(db, "2026-11-01", -700, "SIN NADA INVENTADO");
    const other = createFromEntry(db, bare, "MONTHLY", ctx);
    expect(billRow(other)).toMatchObject({ categoryId: null, subscription: false });
  });

  it("solo una categoría de gasto que exista", () => {
    const tv = movement(db, "2026-11-03", -1299, "STREAMING INVENTADO");
    const id = createFromEntry(db, tv, "MONTHLY", ctx);
    expect(() => patchBill(db, id, { categoryId: "nomina" }, ctx)).toThrow(/de gasto/);
    expect(() => patchBill(db, id, { categoryId: "no-existe" }, ctx)).toThrow(/No existe/);
  });
});
