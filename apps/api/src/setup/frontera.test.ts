/**
 * Encargo 018, la frontera de fechas: con «de cero», el saldo a la fecha de corte ya lleva todo lo de
 * ese día; la cuenta cuenta desde el día siguiente. Con «con historial», el primer extracto pone el
 * saldo de inicio. Y lo que se corrige a mano en un libro recién empezado se aprende.
 */
import { parseStatement } from "@finanzas/parsers";
import type { AccountSummary, ImportResponse } from "@finanzas/schema/api";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { computeBalances, getAccount, loadEntries } from "../import/ledger";
import { apiClient, fixture, myInvestorCsv } from "../server/test-support";

const XLSX = "Movimientos cuenta personal ES0099990001000000000001.xlsx";

let db: Db;
let api: ReturnType<typeof apiClient>;

beforeEach(() => {
  db = openDb(":memory:");
  api = apiClient(db, undefined, () => "2026-11-20T09:00:00.000Z");
});

const create = (body: Record<string, unknown>) => api.post<AccountSummary>("/api/accounts", body);

describe("de cero: el día de corte", () => {
  it("un movimiento del día de corte no cuenta; uno del día siguiente, sí", async () => {
    await api.put("/api/setup", { mode: "FROM_ZERO", cutoffDate: "2026-10-31" });
    await create({
      template: "myinvestor",
      name: "MyInvestor",
      opening: { kind: "CUTOFF", balanceAsOf: "2026-10-31", balanceCents: 50000 },
    });
    const r = await api.upload<ImportResponse>(
      "mi.csv",
      myInvestorCsv([
        ["30/10/2026", "Dos días antes", "-1,00"],
        ["31/10/2026", "Día de corte", "-2,00"],
        ["01/11/2026", "Día siguiente", "-4,00"],
        ["02/11/2026", "Después", "10,00"],
      ]),
      "myinvestor-cuenta",
    );
    expect(r.status).toBe(200);
    expect(r.body.accounts[0]).toMatchObject({
      newCount: 2,
      ignoredCount: 2,
      openingDate: "2026-11-01",
    });
    // No es un aviso: es lo normal al empezar de cero.
    expect(r.body.warnings).toEqual([]);
    expect(computeBalances(db).get("myinvestor-cuenta")).toBe(50000 - 400 + 1000);
  });

  it("con un extracto real que empieza antes: solo entra lo posterior y el saldo cuadra con el del extracto", async () => {
    const movements = parseStatement(fixture(XLSX));
    // Corte a mitad del extracto: el saldo de ese día es el posterior a su último movimiento.
    const cutoffDate = "2026-09-30";
    const upToCutoff = movements.filter((m) => m.date <= cutoffDate);
    const balanceAtCutoff = upToCutoff.at(-1)?.balanceAfterCents;
    const finalBalance = movements.at(-1)?.balanceAfterCents;
    if (balanceAtCutoff === undefined || finalBalance === undefined) {
      throw new Error("el extracto inventado debería traer saldos");
    }
    await api.put("/api/setup", { mode: "FROM_ZERO", cutoffDate });
    await create({
      template: "bbva",
      name: "BBVA personal",
      opening: { kind: "CUTOFF", balanceAsOf: cutoffDate, balanceCents: balanceAtCutoff },
    });
    const r = await api.upload<ImportResponse>(XLSX, fixture(XLSX), "bbva-personal");
    expect(r.status).toBe(200);
    expect(r.body.accounts[0]).toMatchObject({
      ignoredCount: upToCutoff.length,
      newCount: movements.length - upToCutoff.length,
    });
    expect(computeBalances(db).get("bbva-personal")).toBe(finalBalance);
  });
});

describe("con historial: el primer extracto pone el inicio", () => {
  it("saldo tras el primer movimiento menos su importe, el día del primer movimiento", async () => {
    await api.put("/api/setup", { mode: "WITH_HISTORY" });
    const created = await create({
      template: "bbva",
      name: "BBVA personal",
      opening: { kind: "FROM_EXTRACT" },
    });
    expect(created.body.setup).toMatchObject({ pending: true, openingKind: "FROM_EXTRACT" });
    const movements = parseStatement(fixture(XLSX));
    const first = movements[0];
    const last = movements.at(-1);
    if (first?.balanceAfterCents === undefined || last?.balanceAfterCents === undefined) {
      throw new Error("el extracto inventado debería traer saldos");
    }

    const r = await api.upload<ImportResponse>(XLSX, fixture(XLSX), "bbva-personal");
    expect(r.body.accounts[0]).toMatchObject({ ignoredCount: 0, newCount: movements.length });
    expect(getAccount(db, "bbva-personal")).toMatchObject({
      openingDate: first.date,
      openingBalanceCents: first.balanceAfterCents - first.amountCents,
    });
    // El mismo cálculo que el manifiesto de los datos inventados (`extract-first-balance`).
    expect(getAccount(db, "bbva-personal")?.openingBalanceCents).toBe(385210);
    expect(computeBalances(db).get("bbva-personal")).toBe(last.balanceAfterCents);
    const after = await api.get<{ accounts: AccountSummary[] }>("/api/accounts");
    expect(after.body.accounts[0]?.setup?.pending).toBe(false);

    // Subirlo otra vez no cambia el inicio ni duplica nada.
    const again = await api.upload<ImportResponse>(XLSX, fixture(XLSX), "bbva-personal");
    expect(again.body.accounts[0]).toMatchObject({ newCount: 0 });
    expect(computeBalances(db).get("bbva-personal")).toBe(last.balanceAfterCents);
  });

  it("si sus extractos no traen el saldo (MyInvestor, Norma 43), pide el saldo a una fecha", async () => {
    await api.put("/api/setup", { mode: "WITH_HISTORY" });
    for (const template of ["myinvestor", "other", "bbva-pias"]) {
      const r = await create({ template, name: "Una", opening: { kind: "FROM_EXTRACT" } });
      expect(r.status).toBe(400);
      expect(JSON.stringify(r.body)).toMatch(/no traen el saldo/);
    }
    const ok = await create({
      template: "myinvestor",
      name: "MyInvestor",
      opening: { kind: "CUTOFF", balanceAsOf: "2026-11-02", balanceCents: 0 },
    });
    expect(ok.status).toBe(201);
    // El fondo empieza con su cuenta de efectivo.
    expect(getAccount(db, "myinvestor-fondo")?.openingDate).toBe("2026-11-03");
  });
});

describe("aprender desde un libro vacío", () => {
  it("una corrección deja su regla y la siguiente compra del mismo comercio se clasifica sola", async () => {
    await api.put("/api/setup", { mode: "FROM_ZERO", cutoffDate: "2026-10-31" });
    await create({
      template: "myinvestor",
      name: "MyInvestor",
      opening: { kind: "CUTOFF", balanceAsOf: "2026-10-31", balanceCents: 0 },
    });
    await api.post("/api/setup/finish");
    expect(db.prepare("SELECT COUNT(*) AS n FROM rules").get()).toEqual({ n: 0 });

    await api.upload(
      "uno.csv",
      myInvestorCsv([["03/11/2026", "PANADERIA LA ESPIGA MADRID", "-3,20"]]),
      "myinvestor-cuenta",
    );
    const [first] = loadEntries(db);
    if (first === undefined) throw new Error("falta el movimiento");
    expect(first.categoryId).toBeUndefined();
    const { id: category } = db
      .prepare("SELECT id FROM categories WHERE kind = 'EXPENSE' AND parent_id IS NOT NULL LIMIT 1")
      .get() as { id: string };
    const fix = await api.post(`/api/review/${first.id}/correct`, { categoryId: category });
    expect(fix.status).toBe(200);
    expect(db.prepare("SELECT COUNT(*) AS n FROM rules").get()).toEqual({ n: 1 });

    await api.upload(
      "dos.csv",
      myInvestorCsv([["10/11/2026", "PANADERIA LA ESPIGA MADRID", "-2,80"]]),
      "myinvestor-cuenta",
    );
    const second = loadEntries(db).find((e) => e.id !== first.id);
    expect(second).toMatchObject({ categoryId: category, categorySource: "RULE" });
  });
});
