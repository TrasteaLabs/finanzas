/**
 * Un periodo y una media (encargo 022, B): el panel, el detalle del mes y los resultados del
 * asistente dicen lo mismo, con el mes natural y con el de nómina. Datos inventados.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { movement, openBillsDb } from "../bills/test-support";
import { results } from "../books/results";
import type { Db } from "../db/db";
import { putAppSettings } from "../plan/settings";
import { monthDetail } from "./month-detail";
import { buildPanel } from "./panel";

const TODAY = "2026-11-12";
const NOW = `${TODAY}T08:00:00.000Z`;

let db: Db;
beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

const spend = (date: string, cents: number, category = "compras") =>
  movement(db, date, -cents, `GASTO DEL ${date}`, { category });

describe("la media con pocos meses", () => {
  const medias = () => {
    const p = buildPanel(db, NOW);
    const mes = monthDetail(db, TODAY);
    const grupo = p.groups.find((g) => g.categoryId === "compras");
    const categoria = mes.categories.find((c) => c.categoryId === "compras");
    return {
      panel: p.spending?.normalCents,
      mes: mes.normalCents,
      grupo: grupo?.averagePrevious3Cents ?? null,
      categoria: categoria?.normalCents ?? 0,
    };
  };

  it("0 meses de historia: no hay media, ni total ni por categoría", () => {
    spend("2026-11-02", 5000);
    expect(medias()).toEqual({ panel: null, mes: null, grupo: null, categoria: 0 });
  });

  it("1, 2 y 3 meses: se divide entre los que haya, no siempre entre 3", () => {
    spend("2026-11-02", 5000);
    spend("2026-10-02", 1000);
    expect(medias()).toEqual({ panel: 1000, mes: 1000, grupo: 1000, categoria: 1000 });
    spend("2026-09-02", 2000);
    expect(medias()).toEqual({ panel: 1500, mes: 1500, grupo: 1500, categoria: 1500 });
    spend("2026-08-02", 4001);
    expect(medias()).toEqual({ panel: 2334, mes: 2334, grupo: 2334, categoria: 2334 });
    // Un cuarto mes, más viejo, ya no entra.
    spend("2026-07-02", 99_900);
    expect(medias()).toEqual({ panel: 2334, mes: 2334, grupo: 2334, categoria: 2334 });
  });

  it("un primer mes a medias no cuenta como entero: pide el 90 % de sus días", () => {
    // Un libro que empieza el 28 de octubre tiene 4 días de octubre: no son «lo normal».
    spend("2026-10-28", 1000);
    spend("2026-11-02", 5000);
    expect(medias()).toEqual({ panel: null, mes: null, grupo: null, categoria: 0 });
    // Desde el 5 de octubre, 27 de 31 días (87 %); desde el 4, 28 (90,3 %).
    spend("2026-10-05", 1000);
    expect(medias().panel).toBeNull();
    spend("2026-10-04", 1000);
    expect(medias()).toEqual({ panel: 3000, mes: 3000, grupo: 3000, categoria: 3000 });
  });

  it("un mes con historia y sin gasto sí cuenta (como 0)", () => {
    spend("2026-08-02", 3000);
    spend("2026-11-02", 5000);
    expect(medias()).toEqual({ panel: 1000, mes: 1000, grupo: 1000, categoria: 1000 });
  });
});

describe("el mes de nómina", () => {
  beforeEach(() => {
    for (const d of ["2026-08-31", "2026-09-30", "2026-10-30"]) {
      movement(db, d, 200_000, "TRANSFERENCIA DE EMPRESA GAMMA SL NOMINA", { category: "nomina" });
    }
    putAppSettings(db, { monthStart: "PAYDAY" }, NOW);
    spend("2026-08-02", 700); // agosto natural, antes del primer cobro
    spend("2026-09-05", 1000); // septiembre: 31 ago – 29 sep
    spend("2026-09-30", 2000); // octubre: 30 sep – 29 oct
    spend("2026-10-31", 4000); // noviembre: 30 oct – …
    spend("2026-11-03", 8000);
  });

  it("panel, detalle y resultados cuentan los mismos días y dan la misma cifra", () => {
    const p = buildPanel(db, NOW);
    const mes = monthDetail(db, TODAY);
    const r = results(db, { from: "2026-11", compare: "previous" }, TODAY);
    expect(p.period).toMatchObject({ kind: "PAYDAY", from: "2026-10-30" });
    expect(p.spending?.totalCents).toBe(12_000);
    expect(mes.totalCents).toBe(12_000);
    expect(r).toMatchObject({ from: "2026-10-30", to: TODAY, partial: true });
    expect(r.totals.expenseCents).toBe(12_000);
    // El anterior, cortado tras los mismos días (30 sep + 13), no el 12 de octubre natural.
    expect(r.compare?.periods).toEqual([{ from: "2026-09-30", to: "2026-10-13" }]);
    expect(r.compare?.totals.expenseCents).toBe(2000);
  });

  it("con la nómina retrasada, el mes de hoy es el periodo abierto: ningún día cuenta dos veces", () => {
    const late = "2026-12-05";
    spend("2026-12-02", 500);
    const nov = results(db, { from: "2026-11", compare: "previous" }, late);
    expect(nov).toMatchObject({ from: "2026-10-30", to: late, partial: true });
    expect(nov.totals.expenseCents).toBe(12_500);
    // Diciembre aún no ha empezado: es el mismo periodo, y no se compara consigo mismo.
    expect(results(db, { from: "2026-12", compare: "previous" }, late)).toEqual(nov);
    expect(monthDetail(db, late, "2026-12")).toEqual(monthDetail(db, late, "2026-11"));
    // De noviembre a diciembre, los días una sola vez.
    expect(
      results(db, { from: "2026-11", to: "2026-12", compare: "previous" }, late).totals,
    ).toEqual(nov.totals);
    expect(results(db, { from: "2026-12", compare: "avg3" }, late).compare?.periods).toHaveLength(
      3,
    );
  });

  it("medio mes natural antes de la primera nómina no es un mes entero", () => {
    const mid = openBillsDb();
    for (const d of ["2026-08-18", "2026-09-18", "2026-10-19"]) {
      movement(mid, d, 200_000, "TRANSFERENCIA DE EMPRESA GAMMA SL NOMINA", { category: "nomina" });
    }
    putAppSettings(mid, { monthStart: "PAYDAY" }, NOW);
    // 100 en la primera mitad de agosto; 1000 y 2000 en los dos periodos de nómina acabados.
    for (const [d, c] of [
      ["2026-08-01", 100],
      ["2026-09-01", 1000],
      ["2026-10-01", 2000],
    ] as const) {
      movement(mid, d, -c, `GASTO DEL ${d}`, { category: "compras" });
    }
    const s = buildPanel(mid, NOW).spending;
    expect(s?.normalMonths?.map((m) => m.cents)).toEqual([1000, 2000]);
    expect(s?.normalCents).toBe(1500);
    mid.close();
  });

  it("un mes sin nómina no hace contar días dos veces en la media de un rango", () => {
    const gap = openBillsDb();
    for (const d of ["2026-03-31", "2026-04-30", "2026-05-29", "2026-07-31", "2026-08-31"]) {
      movement(gap, d, 200_000, "TRANSFERENCIA DE EMPRESA GAMMA SL NOMINA", { category: "nomina" });
    }
    for (const d of ["2026-09-30", "2026-10-30"]) {
      movement(gap, d, 200_000, "TRANSFERENCIA DE EMPRESA GAMMA SL NOMINA", { category: "nomina" });
    }
    putAppSettings(gap, { monthStart: "PAYDAY" }, NOW);
    const r = results(gap, { from: "2026-09", to: "2026-10", compare: "avg3" }, TODAY);
    const ranges = r.compare?.periods ?? [];
    expect(ranges.length).toBeGreaterThan(0);
    expect(ranges.every((p, i) => p.to < (ranges[i - 1]?.from ?? r.from))).toBe(true);
    gap.close();
  });

  it("un mes acabado va entero, y la media de 3 sale de los mismos periodos que «lo normal»", () => {
    expect(results(db, { from: "2026-10", compare: "previous" }, TODAY)).toMatchObject({
      from: "2026-09-30",
      to: "2026-10-29",
      partial: false,
      totals: { expenseCents: 2000 },
      compare: { periods: [{ from: "2026-08-31", to: "2026-09-29" }] },
    });
    // Agosto, sin nómina propia, es el natural hasta la víspera del primer cobro.
    expect(monthDetail(db, TODAY, "2026-08").period).toMatchObject({ to: "2026-08-30" });
    expect(results(db, { from: "2026-08", compare: "previous" }, TODAY)).toMatchObject({
      from: "2026-08-01",
      to: "2026-08-30",
      totals: { expenseCents: 700 },
      compare: null,
      note: "No hay datos de julio de 2026 para comparar.",
    });
    // (700 + 1000 + 2000) / 3, en el total y en la categoría.
    const p = buildPanel(db, NOW);
    expect(p.spending?.normalCents).toBe(1233);
    expect(p.groups.find((g) => g.categoryId === "compras")?.averagePrevious3Cents).toBe(1233);
  });
});
