/**
 * El detalle del mes (encargo 014, bloque 6): las mismas cifras que el panel, las categorías de
 * mayor a menor con sus detalles y comercios, y las devoluciones a la vista. Datos inventados; hoy
 * es el 15 de noviembre de 2026.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { movement, NOW, openBillsDb, TODAY } from "../bills/test-support";
import { createReimbursement } from "../books/reimbursements";
import type { Db } from "../db/db";
import { monthDetail } from "./month-detail";
import { buildPanel } from "./panel";

let db: Db;
beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

describe("el detalle del mes", () => {
  it("coincide con el panel; de mayor a menor con sus detalles y comercios; sin clasificar al final", () => {
    movement(db, "2026-08-10", -9000, "SUPER INVENTADO", { category: "supermercado" });
    movement(db, "2026-10-10", -3000, "SUPER INVENTADO", { category: "supermercado" });
    movement(db, "2026-11-02", -3000, "SUPER INVENTADO SL", { category: "supermercado" });
    movement(db, "2026-11-05", -1200, "SUPER INVENTADO", { category: "supermercado" });
    movement(db, "2026-11-03", -2000, "BAR INVENTADO", { category: "restaurantes" });
    movement(db, "2026-11-06", -9900, "TIENDA INVENTADA", { category: "compras" });
    movement(db, "2026-11-04", -700, "RARO INVENTADO");
    movement(db, "2026-11-07", 150000, "NOMINA INVENTADA", { category: "nomina" });

    const d = monthDetail(db, TODAY);
    const panel = buildPanel(db, NOW).spending;
    expect(d.month).toBe("2026-11");
    expect(d.months).toEqual(panel?.year.months);
    expect(d.totalCents).toBe(panel?.totalCents);
    expect(d.normalCents).toBe(panel?.normalCents);
    expect(d.totalCents).toBe(9900 + 6200 + 700);

    expect(d.categories.map((c) => [c.categoryId, c.totalCents])).toEqual([
      ["compras", 9900],
      ["comida", 6200],
      [null, 700],
    ]);
    const comida = d.categories[1];
    expect(comida?.details.map((x) => [x.categoryId, x.totalCents])).toEqual([
      ["supermercado", 4200],
      ["restaurantes", 2000],
    ]);
    // El comercio legible junta «SUPER INVENTADO» y «SUPER INVENTADO SL».
    expect(comida?.merchants).toEqual([
      { name: "SUPER INVENTADO", totalCents: 4200, count: 2 },
      { name: "BAR INVENTADO", totalCents: 2000, count: 1 },
    ]);
    expect(comida?.entries.map((e) => e.date)).toEqual(["2026-11-05", "2026-11-03", "2026-11-02"]);
    expect(d.categories[2]?.name).toBe("Sin clasificar");
    // La nómina no es gasto.
    expect(d.incomeCents).toBe(150000);
  });

  it("una devolución enganchada: el gasto cuenta neto y enseña lo devuelto", () => {
    const cena = movement(db, "2026-11-08", -4000, "CENA INVENTADA", { category: "restaurantes" });
    const bizum = movement(db, "2026-11-09", 3000, "BIZUM DE MARTA");
    createReimbursement(db, { incomeEntryId: bizum, expenseEntryId: cena }, { id: "r1", now: NOW });
    const d = monthDetail(db, TODAY);
    const [entry] = d.categories.find((c) => c.categoryId === "comida")?.entries ?? [];
    expect(entry).toMatchObject({ id: cena, cents: 1000, refundedCents: 3000 });
    expect(d.totalCents).toBe(1000);
    expect(d.incomeCents).toBe(0);
  });

  it("otro mes de los 12: sus cifras y su media con los anteriores", () => {
    movement(db, "2026-07-10", -1000, "A", { category: "compras" });
    movement(db, "2026-08-10", -2000, "B", { category: "compras" });
    movement(db, "2026-09-10", -4000, "C", { category: "compras" });
    movement(db, "2026-10-10", -8000, "D", { category: "compras" });
    const d = monthDetail(db, TODAY, "2026-10");
    expect(d.month).toBe("2026-10");
    expect(d.period).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
    expect(d.totalCents).toBe(8000);
    // (10 + 20 + 40) / 3 = 23,33 €
    expect(d.normalCents).toBe(2333);
    expect(d.categories[0]?.normalCents).toBe(2333);
  });

  it("un mes fuera de los 12 se puede pedir igual; un libro vacío, sin categorías ni media", () => {
    movement(db, "2025-03-10", -1500, "VIEJO INVENTADO", { category: "compras" });
    const old = monthDetail(db, TODAY, "2025-03");
    expect(old.month).toBe("2025-03");
    expect(old.totalCents).toBe(1500);
    expect(old.normalCents).toBeNull();
    db.close();
    db = openBillsDb();
    const empty = monthDetail(db, TODAY);
    expect(empty).toMatchObject({ categories: [], totalCents: 0, normalCents: null });
  });
});
