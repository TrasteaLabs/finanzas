/** Resultados de un periodo con comparación (encargo 009, H3), con asientos inventados. */
import { JournalEntry } from "@finanzas/schema";
import { ResultsResponse } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { saveEntry } from "../import/ledger";
import { apiClient, myInvestorCsv, testManifest } from "../server/test-support";
import { averageOfThree } from "./dashboard";
import { results } from "./results";
import { spending } from "./spending";

const manifest = testManifest({ a: ["a.csv"], b: ["b.csv"] });

let db: Db;
let n = 0;

/** Gasto (cents > 0) o ingreso (cents < 0) de la cuenta `a` en una fecha, con su categoría. */
function seed(cents: number, date: string, categoryId?: string): void {
  const amountCents = -cents;
  saveEntry(
    db,
    JournalEntry.parse({
      id: `je_${++n}`,
      type: amountCents < 0 ? "WITHDRAWAL" : "DEPOSIT",
      status: "POSTED",
      occurredAt: `${date}T10:00:00.000Z`,
      settledDate: date,
      description: "X",
      ...(categoryId === undefined ? {} : { categoryId }),
      splits: [
        { accountId: "a", amountCents },
        {
          accountId: amountCents < 0 ? "sin-categoria-gastos" : "sin-categoria-ingresos",
          amountCents: -amountCents,
        },
      ],
    }),
  );
}
const income = (cents: number, date: string) => seed(-cents, date, "nomina");

beforeEach(async () => {
  db = openDb(":memory:");
  // Crea la cuenta `a` y las de «Sin categoría».
  await apiClient(db, manifest).upload("a.csv", myInvestorCsv([["01/01/2026", "INICIO", "1,00"]]));
});
afterEach(() => db.close());

const run = (
  query: { from: string; to?: string; compare?: "previous" | "last_year" | "avg3" },
  today: string,
) => ResultsResponse.parse(results(db, { compare: "previous", ...query }, today));

describe("results", () => {
  it("mes cerrado frente al anterior: cifras y grupos iguales a spending() del mismo rango", () => {
    seed(10_000, "2026-09-10", "supermercado");
    income(200_000, "2026-09-25");
    seed(20_000, "2026-10-05", "supermercado");
    seed(5_000, "2026-10-06", "ocio-viajes");
    income(250_000, "2026-10-25");
    const r = run({ from: "2026-10" }, "2026-11-10");
    const oct = spending(db, "2026-10-01", "2026-10-31");
    const sep = spending(db, "2026-09-01", "2026-09-30");
    expect(r).toMatchObject({ from: "2026-10-01", to: "2026-10-31", partial: false, note: null });
    expect(r.totals).toEqual({
      incomeCents: oct.totals.incomeCents,
      expenseCents: oct.totals.expenseCents,
      savingsCents: 225_000,
      savingsRatePct: 90,
    });
    expect(r.compare?.periods).toEqual([{ from: "2026-09-01", to: "2026-09-30" }]);
    expect(r.compare?.totals.expenseCents).toBe(sep.totals.expenseCents);
    expect(r.compare?.diff).toMatchObject({
      incomeCents: 50_000,
      expenseCents: 15_000,
      expensePct: 150,
      incomePct: 25,
    });
    const groups = oct.categories.filter((c) => c.parentId === null);
    expect(r.groups.map((g) => [g.name, g.totalCents])).toEqual(
      groups.map((g) => [g.name, g.totalCents]),
    );
    const comida = r.groups.find((g) => g.categoryId === "comida");
    expect(comida).toMatchObject({ compareCents: 10_000, diffCents: 10_000, diffPct: 100 });
    // Gasto primero, de mayor a menor; luego ingreso.
    expect(r.groups.map((g) => g.kind)).toEqual(["EXPENSE", "EXPENSE", "INCOME"]);
  });

  it("mes en curso el día 15: hasta hoy frente al anterior cortado el 15", () => {
    seed(1_000, "2026-10-10", "comida");
    seed(2_000, "2026-10-15", "comida");
    seed(4_000, "2026-10-16", "comida"); // fuera del corte
    seed(3_000, "2026-11-10", "comida");
    seed(9_000, "2026-11-20", "comida"); // futuro: fuera de «hoy»
    const r = run({ from: "2026-11" }, "2026-11-15");
    expect(r).toMatchObject({ from: "2026-11-01", to: "2026-11-15", partial: true });
    expect(r.totals.expenseCents).toBe(3_000);
    expect(r.compare?.periods).toEqual([{ from: "2026-10-01", to: "2026-10-15" }]);
    expect(r.compare?.totals.expenseCents).toBe(3_000);
  });

  it("el día 31 se compara con febrero cortado el 28 (y el 29 en bisiesto)", () => {
    seed(1_000, "2026-02-28", "comida");
    seed(500, "2026-03-01", "comida"); // marzo: no entra en febrero
    seed(7_000, "2026-03-31", "comida");
    const r = run({ from: "2026-03" }, "2026-03-31");
    expect(r.compare?.periods).toEqual([{ from: "2026-02-01", to: "2026-02-28" }]);
    expect(r.compare?.totals.expenseCents).toBe(1_000);
    seed(300, "2028-02-29", "comida");
    const leap = run({ from: "2028-03" }, "2028-03-31");
    expect(leap.compare?.periods).toEqual([{ from: "2028-02-01", to: "2028-02-29" }]);
    expect(leap.compare?.totals.expenseCents).toBe(300);
  });

  it("mes en curso el día 1", () => {
    seed(800, "2026-10-01", "comida");
    seed(900, "2026-10-02", "comida");
    seed(100, "2026-11-01", "comida");
    const r = run({ from: "2026-11" }, "2026-11-01");
    expect(r).toMatchObject({ from: "2026-11-01", to: "2026-11-01", partial: true });
    expect(r.totals.expenseCents).toBe(100);
    expect(r.compare?.periods).toEqual([{ from: "2026-10-01", to: "2026-10-01" }]);
    expect(r.compare?.totals.expenseCents).toBe(800);
  });

  it("last_year compara con los mismos meses de hace 12", () => {
    seed(100, "2025-09-01", "comida"); // el libro empieza antes
    seed(6_000, "2025-10-12", "comida");
    seed(1_000, "2026-09-12", "comida");
    seed(2_000, "2026-10-12", "comida");
    const r = run({ from: "2026-10", compare: "last_year" }, "2026-11-10");
    expect(r.compare?.mode).toBe("last_year");
    expect(r.compare?.periods).toEqual([{ from: "2025-10-01", to: "2025-10-31" }]);
    expect(r.compare?.totals.expenseCents).toBe(6_000);
    expect(r.compare?.diff.expenseCents).toBe(-4_000);
  });

  it("avg3 es la media (averageOfThree) de los 3 bloques anteriores", () => {
    seed(100, "2026-02-01", "comida"); // el libro empieza antes
    seed(3_000, "2026-07-10", "comida");
    seed(6_000, "2026-08-10", "comida");
    seed(10_000, "2026-09-10", "comida");
    seed(1_000, "2026-10-10", "comida");
    const r = run({ from: "2026-10", compare: "avg3" }, "2026-11-10");
    expect(r.compare?.periods).toHaveLength(3);
    expect(r.compare?.totals.expenseCents).toBe(averageOfThree(19_000));
    expect(r.groups[0]).toMatchObject({ compareCents: averageOfThree(19_000) });
  });

  it("avg3 con menos de 3 bloques con datos usa los que hay y lo dice", () => {
    seed(2_000, "2026-01-10", "comida");
    // El libro empieza el 2026-01-01: con from = 2026-02 solo cabe el bloque de enero.
    const short = run({ from: "2026-02", compare: "avg3" }, "2026-11-10");
    expect(short.compare?.periods).toEqual([{ from: "2026-01-01", to: "2026-01-31" }]);
    expect(short.compare?.totals.expenseCents).toBe(2_000);
    expect(short.note).toBe("Solo hay datos de 1 de los 3 periodos de comparación.");
  });

  it("un año entero (12 meses) y un rango de 24", () => {
    seed(100, "2024-11-01", "comida");
    seed(5_000, "2025-03-10", "comida");
    seed(7_000, "2026-03-10", "comida");
    const year = run({ from: "2025-11", to: "2026-10" }, "2026-11-10");
    expect(year.totals.expenseCents).toBe(
      spending(db, "2025-11-01", "2026-10-31").totals.expenseCents,
    );
    expect(year.compare?.periods).toEqual([{ from: "2024-11-01", to: "2025-10-31" }]);
    expect(year.compare?.totals.expenseCents).toBe(5_100);
    const two = run({ from: "2024-11", to: "2026-10" }, "2026-11-10");
    expect(two.totals.expenseCents).toBe(12_100);
    expect(two.compare).toBeNull(); // el bloque anterior empieza en 2022
  });

  it("sin datos para comparar: compare null y el mes en palabras", () => {
    seed(1_000, "2026-01-10", "comida");
    const r = run({ from: "2026-01" }, "2026-11-10");
    expect(r.compare).toBeNull();
    expect(r.note).toBe("No hay datos de diciembre de 2025 para comparar.");
    expect(r.groups[0]).toMatchObject({ compareCents: null, diffCents: null, diffPct: null });
    expect(r.dataFrom).toBe("2026-01-01");
  });

  it("libro vacío: ceros y «Aún no hay movimientos.»", () => {
    const empty = openDb(":memory:");
    const r = ResultsResponse.parse(
      results(empty, { from: "2026-10", compare: "previous" }, "2026-11-10"),
    );
    empty.close();
    expect(r).toMatchObject({
      totals: { incomeCents: 0, expenseCents: 0, savingsCents: 0, savingsRatePct: null },
      groups: [],
      compare: null,
      note: "Aún no hay movimientos.",
      dataFrom: null,
    });
  });

  it("ingreso 0: tasa null; base 0: diffPct null; un grupo que solo estaba antes sale con 0", () => {
    seed(1_000, "2026-09-10", "comida");
    seed(500, "2026-10-10", "ocio-viajes");
    const r = run({ from: "2026-10" }, "2026-11-10");
    expect(r.totals.savingsRatePct).toBeNull();
    expect(r.compare?.diff.incomePct).toBeNull();
    expect(r.compare?.diff.savingsRatePoints).toBeNull();
    const ocio = r.groups.find((g) => g.categoryId === "ocio-viajes");
    expect(ocio).toMatchObject({ compareCents: 0, diffCents: 500, diffPct: null });
    const comida = r.groups.find((g) => g.categoryId === "comida");
    expect(comida).toMatchObject({ totalCents: 0, compareCents: 1_000, diffPct: -100 });
  });

  it("puntos de tasa de ahorro frente a la comparación", () => {
    income(100_000, "2026-09-05");
    seed(50_000, "2026-09-06", "comida");
    income(100_000, "2026-10-05");
    seed(20_000, "2026-10-06", "comida");
    const r = run({ from: "2026-10" }, "2026-11-10");
    expect(r.totals.savingsRatePct).toBe(80);
    expect(r.compare?.totals.savingsRatePct).toBe(50);
    expect(r.compare?.diff.savingsRatePoints).toBe(30);
  });
});

describe("results: el primer mes del libro a medias (011, H4)", () => {
  /** El libro empieza en `date` (mueve el único asiento de apertura). */
  function startAt(date: string): void {
    db.prepare(
      "UPDATE journal_entries SET settled_date = ?, occurred_at = ? WHERE id = (SELECT id FROM journal_entries ORDER BY occurred_at LIMIT 1)",
    ).run(date, `${date}T10:00:00.000Z`);
  }

  it("empieza el día 1: como hoy, sin nota", () => {
    startAt("2026-01-01");
    seed(3_000, "2026-01-10", "comida");
    seed(100, "2026-02-10", "comida");
    const r = run({ from: "2026-02" }, "2026-11-10");
    expect(r.compare?.periods).toEqual([{ from: "2026-01-01", to: "2026-01-31" }]);
    expect(r.note).toBeNull();
  });

  it("empieza el día 3: el bloque cuenta y lleva la nota", () => {
    startAt("2026-01-03");
    seed(3_000, "2026-01-10", "comida");
    const r = run({ from: "2026-02" }, "2026-11-10");
    expect(r.compare?.periods).toEqual([{ from: "2026-01-01", to: "2026-01-31" }]);
    expect(r.compare?.totals.expenseCents).toBe(3_000);
    expect(r.note).toBe("Hay datos desde el 3 de enero.");
  });

  it("empieza el día 10: el bloque no cuenta y la nota es la de hoy", () => {
    startAt("2026-01-10");
    seed(3_000, "2026-01-12", "comida");
    const r = run({ from: "2026-02" }, "2026-11-10");
    expect(r.compare).toBeNull();
    expect(r.note).toBe("No hay datos de enero de 2026 para comparar.");
  });

  it("el corte del 90 % usa los días reales: febrero de 28 días (día 3 sí, día 4 no)", () => {
    // 26/28 = 92,9 % cuenta; 25/28 = 89,3 % no.
    startAt("2026-02-03");
    seed(1_000, "2026-02-10", "comida");
    expect(run({ from: "2026-03" }, "2026-11-10").compare?.periods).toEqual([
      { from: "2026-02-01", to: "2026-02-28" },
    ]);
    startAt("2026-02-04");
    expect(run({ from: "2026-03" }, "2026-11-10").compare).toBeNull();
  });

  it("el corte del 90 % usa los días reales: febrero de 29 días (día 3 sí, día 4 no)", () => {
    // 27/29 = 93,1 % cuenta; 26/29 = 89,7 % no.
    startAt("2028-02-03");
    seed(1_000, "2028-02-10", "comida");
    expect(run({ from: "2028-03" }, "2028-11-10").compare?.periods).toEqual([
      { from: "2028-02-01", to: "2028-02-29" },
    ]);
    startAt("2028-02-04");
    expect(run({ from: "2028-03" }, "2028-11-10").compare).toBeNull();
  });

  it("las dos frases juntas: faltan bloques y el primero está a medias", () => {
    startAt("2026-01-03");
    seed(3_000, "2026-01-10", "comida");
    const r = run({ from: "2026-02", compare: "avg3" }, "2026-11-10");
    expect(r.compare?.periods).toEqual([{ from: "2026-01-01", to: "2026-01-31" }]);
    expect(r.note).toBe(
      "Solo hay datos de 1 de los 3 periodos de comparación. Hay datos desde el 3 de enero.",
    );
  });
});
