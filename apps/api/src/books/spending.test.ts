/** Gasto por categoría en un periodo libre (encargo 001, P3), con asientos sembrados a mano. */
import { JournalEntry } from "@finanzas/schema";
import { DashboardResponse, SpendingResponse } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { saveEntry } from "../import/ledger";
import { apiClient, myInvestorCsv, testManifest } from "../server/test-support";

const manifest = testManifest({ a: ["a.csv"], b: ["b.csv"] });

let db: Db;
let api: ReturnType<typeof apiClient>;
let n = 0;

function seed(
  amountCents: number,
  settledDate: string,
  extra: Partial<JournalEntry> & { occurredAt?: string } = {},
): void {
  const counterpart =
    extra.type === "TRANSFER"
      ? "transferencias-internas"
      : amountCents < 0
        ? "sin-categoria-gastos"
        : "sin-categoria-ingresos";
  saveEntry(
    db,
    JournalEntry.parse({
      id: `je_${++n}`,
      type: amountCents < 0 ? "WITHDRAWAL" : "DEPOSIT",
      status: "POSTED",
      occurredAt: `${settledDate}T10:00:00.000Z`,
      settledDate,
      description: "X",
      splits: [
        { accountId: "a", amountCents },
        { accountId: counterpart, amountCents: -amountCents },
      ],
      ...extra,
    }),
  );
}

beforeEach(async () => {
  db = openDb(":memory:");
  api = apiClient(db, manifest);
  await api.upload("a.csv", myInvestorCsv([["01/01/2026", "INICIO", "1,00"]]));
});
afterEach(() => db.close());

const get = async (query: string) => {
  const res = await api.get(`/api/reports/spending?${query}`);
  return { status: res.status, body: res.body };
};
const spendingOf = async (from: string, to: string) =>
  SpendingResponse.parse((await get(`from=${from}&to=${to}`)).body);

describe("GET /api/reports/spending", () => {
  it("periodo libre: suma por categoría, el detalle dentro del grupo, ambos días incluidos", async () => {
    seed(-5000, "2026-10-01", { categoryId: "supermercado" });
    seed(-2000, "2026-10-31", { categoryId: "restaurantes" });
    seed(500, "2026-10-15", { categoryId: "supermercado" }); // devolución
    seed(-1000, "2026-10-13"); // sin categoría
    seed(250000, "2026-10-25", { categoryId: "nomina" });
    // No cuentan: pendiente, transferencia y fuera del periodo.
    seed(-7777, "2026-10-14", { categoryId: "ocio-viajes", status: "PENDING_REVIEW" });
    seed(-8888, "2026-10-15", { type: "TRANSFER" });
    seed(-6666, "2026-11-01", { categoryId: "supermercado" });
    seed(-6666, "2026-09-30", { categoryId: "supermercado" });

    const report = await spendingOf("2026-10-01", "2026-10-31");
    const row = (id: string | null, kind = "EXPENSE") =>
      report.categories.find((c) => c.categoryId === id && c.kind === kind);
    expect(row("supermercado")).toMatchObject({ totalCents: 4500, parentId: "comida" });
    expect(row("restaurantes")?.totalCents).toBe(2000);
    expect(row("comida")).toMatchObject({ totalCents: 6500, parentId: null });
    expect(row(null)).toMatchObject({ name: "Sin categoría", totalCents: 1000 });
    expect(row("nomina", "INCOME")?.totalCents).toBe(250000);
    expect(row("ocio-viajes")).toBeUndefined();
    expect(report.totals).toEqual({ expenseCents: 7500, incomeCents: 250000 });
    // Gastos primero, de mayor a menor.
    expect(report.categories.at(-1)?.kind).toBe("INCOME");
    expect(report.categories[0]?.categoryId).toBe("comida");
  });

  it("un mes da la misma cifra que el dashboard de ese mes (H13)", async () => {
    seed(-5000, "2026-10-01", { categoryId: "supermercado" });
    seed(-1234, "2026-10-20", { categoryId: "supermercado" });
    seed(-999, "2026-09-20", { categoryId: "supermercado" });
    const report = await spendingOf("2026-10-01", "2026-10-31");
    const dash = DashboardResponse.parse((await api.get("/api/dashboard?month=2026-10")).body);
    const fromDash = dash.categories.find((c) => c.categoryId === "supermercado")?.totalCents;
    const fromReport = report.categories.find((c) => c.categoryId === "supermercado")?.totalCents;
    expect(fromReport).toBe(6234);
    expect(fromReport).toBe(fromDash);
  });

  it("un periodo que cruza meses suma los dos tramos", async () => {
    seed(-1000, "2026-09-28", { categoryId: "supermercado" });
    seed(-2000, "2026-10-03", { categoryId: "supermercado" });
    seed(-4000, "2026-10-04", { categoryId: "supermercado" });
    const report = await spendingOf("2026-09-25", "2026-10-03");
    expect(report.categories.find((c) => c.categoryId === "supermercado")?.totalCents).toBe(3000);
  });

  it("un periodo vacío devuelve cero y ninguna categoría", async () => {
    seed(-1000, "2026-09-28", { categoryId: "supermercado" });
    const report = await spendingOf("2030-01-01", "2030-01-31");
    expect(report).toEqual({
      from: "2030-01-01",
      to: "2030-01-31",
      categories: [],
      totals: { expenseCents: 0, incomeCents: 0 },
    });
  });

  it("valida el periodo: fechas, orden y como mucho 3 años", async () => {
    for (const query of [
      "",
      "from=2026-10-01",
      "from=2026-13-01&to=2026-10-31",
      "from=2026-10-31&to=2026-10-01",
      "from=2020-01-01&to=2026-01-01",
    ]) {
      const res = await get(query);
      expect(res.status).toBe(400);
    }
  });
});
