/** Dashboard (requisito 5 de 2c), con asientos sembrados a mano. */
import { Account, JournalEntry } from "@finanzas/schema";
import { DashboardResponse } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { LOAN_GROUP } from "../db/migrations";
import { FUND } from "../fund/config";
import { saveAccount, saveEntry } from "../import/ledger";
import { apiClient, myInvestorCsv, testManifest } from "../server/test-support";
import { dailySpending, shiftMonth } from "./dashboard";
import { averageCents } from "./normal";

const manifest = testManifest({ a: ["a.csv"], b: ["b.csv"] });

let db: Db;
let api: ReturnType<typeof apiClient>;
let n = 0;

/** Asiento de la cuenta `a` contra "Sin categoría" (o la puente, si es TRANSFER). */
function seed(
  amountCents: number,
  settledDate: string | undefined,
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
      occurredAt: `${settledDate ?? "2026-01-01"}T10:00:00.000Z`,
      ...(settledDate === undefined ? {} : { settledDate }),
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
  // Crea las cuentas `a` y las de "Sin categoría".
  await api.upload("a.csv", myInvestorCsv([["01/01/2026", "INICIO", "1,00"]]));
});
afterEach(() => db.close());

const get = async (month: string) =>
  DashboardResponse.parse((await api.get(`/api/dashboard?month=${month}`)).body);

describe("GET /api/dashboard", () => {
  it("suma por categoría con la hija dentro de la madre, la devolución resta y la media de 3 meses", async () => {
    seed(-5000, "2026-08-10", { categoryId: "supermercado" });
    seed(-2000, "2026-08-11", { categoryId: "restaurantes" });
    seed(500, "2026-08-12", { categoryId: "supermercado" }); // devolución
    seed(-1000, "2026-08-13"); // sin categoría
    seed(250000, "2026-08-25", { categoryId: "nomina" });
    seed(-100, "2026-07-01", { categoryId: "supermercado" });
    seed(-100, "2026-06-01", { categoryId: "supermercado" });
    seed(-9999, "2026-04-30", { categoryId: "ocio-viajes" }); // fuera de los 3 meses anteriores
    // No cuentan: pendiente, transferencia y otro mes.
    seed(-7777, "2026-08-14", { categoryId: "ocio-viajes", status: "PENDING_REVIEW" });
    seed(-8888, "2026-08-15", { type: "TRANSFER" });
    seed(-6666, "2026-09-01", { categoryId: "ocio-viajes" });

    const dash = await get("2026-08");
    const row = (id: string | null, kind = "EXPENSE") =>
      dash.categories.find((c) => c.categoryId === id && c.kind === kind);
    expect(row("supermercado")).toMatchObject({
      totalCents: 4500,
      averagePrevious3Cents: 67,
      parentId: "comida",
      color: "#66bb6a",
    });
    expect(row("restaurantes")?.totalCents).toBe(2000);
    expect(row("comida")).toMatchObject({ totalCents: 6500, averagePrevious3Cents: 67 });
    expect(row(null)).toMatchObject({ name: "Sin categoría", totalCents: 1000, color: null });
    expect(row("nomina", "INCOME")?.totalCents).toBe(250000);
    expect(row("ocio-viajes")).toBeUndefined();
    expect(dash.totals).toEqual({ expenseCents: 7500, incomeCents: 250000 });
    // Gastos primero, de mayor a menor.
    expect(dash.categories.map((c) => c.categoryId)).toEqual([
      "comida",
      "supermercado",
      "restaurantes",
      null,
      "nomina",
    ]);
  });

  it("el total de un grupo es la suma de su detalle más lo asignado al grupo (H16)", async () => {
    seed(-3000, "2026-08-02", { categoryId: "supermercado" });
    seed(-1200, "2026-08-03", { categoryId: "restaurantes" });
    seed(-800, "2026-08-04", { categoryId: "comida" }); // asignado al grupo
    seed(-500, "2026-08-05", { categoryId: "transporte" }); // grupo sin detalle
    const dash = await get("2026-08");
    const total = (id: string) => dash.categories.find((c) => c.categoryId === id)?.totalCents;
    const detail = dash.categories.filter((c) => c.parentId === "comida");
    expect(detail.map((c) => c.categoryId).sort()).toEqual(["restaurantes", "supermercado"]);
    expect(total("comida")).toBe(3000 + 1200 + 800);
    expect(total("comida")).toBe(detail.reduce((n, c) => n + c.totalCents, 0) + 800);
    expect(total("transporte")).toBe(500);
    expect(dash.totals.expenseCents).toBe(5500);
  });

  it("las patas de una transferencia propuesta no cuentan; si se rechaza, sí", async () => {
    seed(-20000, "2026-08-10");
    seed(20000, "2026-08-10");
    seed(-1000, "2026-08-11");
    db.prepare(
      `INSERT INTO transfer_candidates (id, outgoing_entry_id, incoming_entry_id, from_account_id,
         to_account_id, amount_cents, business_days_apart, status, created_at)
       VALUES ('tc_1', ?, ?, 'a', 'a', 20000, 0, 'PROPOSED', '2026-08-12T00:00:00.000Z')`,
    ).run(`je_${n - 2}`, `je_${n - 1}`);
    expect((await get("2026-08")).totals).toEqual({ expenseCents: 1000, incomeCents: 0 });
    db.prepare("UPDATE transfer_candidates SET status = 'REJECTED' WHERE id = 'tc_1'").run();
    expect((await get("2026-08")).totals).toEqual({ expenseCents: 21000, incomeCents: 20000 });
  });

  it("un movimiento pagado el 31 y liquidado el 2 cuenta en el mes del 2", async () => {
    seed(-1500, "2026-06-02", {
      occurredAt: "2026-05-31T20:00:00.000Z",
      categoryId: "ocio-viajes",
    });
    expect((await get("2026-05")).categories).toEqual([]);
    expect((await get("2026-06")).totals.expenseCents).toBe(1500);
  });

  it("un mes sin datos da listas vacías y totales a 0; el mes mal escrito, 400", async () => {
    expect(await get("2030-01")).toEqual({
      month: "2030-01",
      categories: [],
      totals: { expenseCents: 0, incomeCents: 0 },
    });
    expect((await api.get("/api/dashboard?month=2026-13")).status).toBe(400);
    expect((await api.get("/api/dashboard")).status).toBe(400);
  });

  it("shiftMonth y averageCents", () => {
    expect(shiftMonth("2026-01", -3)).toBe("2025-10");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect([1, 2, 3, -1, -2, 200].map((v) => averageCents(v, 3))).toEqual([0, 1, 1, 0, -1, 67]);
  });
});

describe("dailySpending (encargo 008): el gasto por día y grupo", () => {
  it("suma lo mismo que dashboard() en el mes, a la categoría de primer nivel", async () => {
    seed(-5000, "2026-08-10", { categoryId: "supermercado" });
    seed(-2000, "2026-08-10", { categoryId: "restaurantes" });
    seed(-1500, "2026-08-11", { categoryId: "ocio-viajes" });
    seed(500, "2026-08-12", { categoryId: "supermercado" }); // devolución: resta
    const rows = dailySpending(db, "2026-08-01", "2026-08-31");
    const byGroup = (id: string) =>
      rows.filter((r) => r.categoryId === id).reduce((n, r) => n + r.cents, 0);
    const dash = await get("2026-08");
    for (const c of dash.categories.filter((c) => c.kind === "EXPENSE" && c.parentId === null)) {
      expect(byGroup(c.categoryId as string)).toBe(c.totalCents);
    }
    const food = rows.filter((r) => r.on === "2026-08-10" && r.categoryId === "comida");
    expect(food.map((r) => r.categoryName)).toEqual(["Comida", "Comida"]);
    expect(food.reduce((n, r) => n + r.cents, 0)).toBe(7000);
  });

  it("deja fuera lo sin categoría, los ingresos, las transferencias, lo pendiente y el grupo Préstamos", () => {
    seed(-1000, "2026-08-10"); // sin categoría
    seed(250000, "2026-08-25", { categoryId: "nomina" });
    seed(-8888, "2026-08-15", { type: "TRANSFER" });
    seed(-7777, "2026-08-14", { categoryId: "ocio-viajes", status: "PENDING_REVIEW" });
    seed(-6000, "2026-08-16", { categoryId: LOAN_GROUP.id });
    expect(dailySpending(db, "2026-08-01", "2026-08-31")).toEqual([]);
  });

  it("deja fuera lo que toca el fondo y respeta las fechas (ambas incluidas)", () => {
    seed(-3000, "2026-08-01", { categoryId: "ocio-viajes" });
    seed(-4000, "2026-08-31", { categoryId: "ocio-viajes" });
    seed(-5000, "2026-09-01", { categoryId: "ocio-viajes" });
    seed(-6000, "2026-07-31", { categoryId: "ocio-viajes" });
    expect(dailySpending(db, "2026-08-01", "2026-08-31").map((r) => r.on)).toEqual([
      "2026-08-01",
      "2026-08-31",
    ]);
    saveAccount(
      db,
      Account.parse({
        id: FUND.accountId,
        name: "Fondo",
        type: "ASSET",
        openingBalanceCents: 0,
        openingDate: "2025-01-01",
      }),
    );
    saveEntry(
      db,
      JournalEntry.parse({
        id: "je_fondo",
        type: "WITHDRAWAL",
        status: "POSTED",
        occurredAt: "2026-08-20T10:00:00.000Z",
        settledDate: "2026-08-20",
        description: "X",
        categoryId: "ocio-viajes",
        splits: [
          { accountId: "a", amountCents: -9000 },
          { accountId: FUND.accountId, amountCents: 9000 },
        ],
      }),
    );
    expect(dailySpending(db, "2026-08-20", "2026-08-20")).toEqual([]);
  });
});
