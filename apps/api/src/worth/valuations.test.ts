/**
 * Valores a mano: la vivienda y los PIAS (encargo 006, P4; H12). Reloj fijo y cifras inventadas.
 * Lo que se vigila: un valor nunca crea asientos, ni cambia ingresos y gastos.
 */
import { Account } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dashboard } from "../books/dashboard";
import { type Db, openDb } from "../db/db";
import { saveAccount } from "../import/ledger";
import { createLoan } from "../loans/create";
import { addBank, addMovement, counter, loanInput } from "../loans/test-support";
import { rowCounts } from "../server/test-support";
import {
  accountValue,
  isStale,
  latestValuation,
  PIAS_ACCOUNT_ID,
  piasValue,
  putValuation,
  valuationHistory,
  valuationInfo,
} from "./valuations";

const TODAY = "2026-11-12";
const NOW = "2026-11-12T09:00:00.000Z";
let db: Db;
let n: ReturnType<typeof counter>;
beforeEach(() => {
  db = openDb(":memory:");
  n = counter("v");
  addBank(db);
  saveAccount(
    db,
    Account.parse({
      id: PIAS_ACCOUNT_ID,
      name: "PIAS",
      type: "ASSET",
      openingDate: "2026-01-05",
      openingBalanceCents: 0,
    }),
  );
});
afterEach(() => db.close());

const put = (target: string, valueCents: number, asOf: string, today = TODAY) =>
  putValuation(db, { target, valueCents, asOf }, { today, now: NOW, newId: n });
const aport = (id: string, date: string, cents = 7_500) =>
  addMovement(db, { id, date, cents, description: "APORT. PERIOD.", account: PIAS_ACCOUNT_ID });

describe("sin valor: null, nunca 0 €", () => {
  it("la vivienda sin valor no tiene valor ni es vieja", () => {
    expect(latestValuation(db, "home")).toBeUndefined();
    expect(valuationInfo(db, "home", TODAY)).toEqual({
      target: "home",
      valueCents: null,
      asOf: null,
      stale: false,
      history: [],
      source: null,
      quarter: null,
    });
  });

  it("los PIAS sin valor a mano valen su saldo del libro, sin fecha", () => {
    aport("a1", "2026-02-04");
    aport("a2", "2026-03-04");
    expect(piasValue(db, TODAY)).toEqual({ valueCents: 15_000, asOf: null, stale: false });
  });

  it("una cuenta que no existe: null; en la API, 404", () => {
    expect(accountValue(db, "nada", TODAY)).toBeNull();
    expect(() => valuationInfo(db, "account:nada", TODAY)).toThrow(/No existe la cuenta/);
  });
});

describe("valor a mano + aportaciones posteriores", () => {
  it("el valor de BBVA a una fecha más lo que se aporta después", () => {
    aport("a1", "2026-02-04");
    aport("a2", "2026-03-04");
    put(`account:${PIAS_ACCOUNT_ID}`, 71_340, "2026-03-10");
    expect(piasValue(db, TODAY)).toEqual({ valueCents: 71_340, asOf: "2026-03-10", stale: true });
    aport("a3", "2026-04-04");
    aport("a4", "2026-05-04", 7_000);
    expect(piasValue(db, TODAY)?.valueCents).toBe(71_340 + 7_500 + 7_000);
  });

  it("una aportación del mismo día del valor ya va dentro de ese valor", () => {
    put(`account:${PIAS_ACCOUNT_ID}`, 20_000, "2026-03-04");
    aport("a1", "2026-03-04");
    expect(piasValue(db, "2026-03-05")?.valueCents).toBe(20_000);
  });

  it("el último valor es el de la fecha más reciente; a igual fecha, el último escrito", () => {
    put("home", 20_000_000, "2026-03-14");
    put("home", 21_500_000, "2026-06-01");
    put("home", 19_000_000, "2026-01-01");
    expect(latestValuation(db, "home")).toEqual({
      target: "home",
      valueCents: 21_500_000,
      asOf: "2026-06-01",
      source: "MANUAL",
      quarter: null,
    });
    put("home", 21_700_000, "2026-06-01");
    expect(latestValuation(db, "home")?.valueCents).toBe(21_700_000);
    expect(valuationHistory(db, "home").map((v) => v.asOf)).toEqual([
      "2026-06-01",
      "2026-06-01",
      "2026-03-14",
      "2026-01-01",
    ]);
    expect(valuationHistory(db, "home", 2)).toHaveLength(2);
  });

  it("los valores de la vivienda y de los PIAS no se mezclan", () => {
    put("home", 21_500_000, "2026-03-14");
    expect(latestValuation(db, `account:${PIAS_ACCOUNT_ID}`)).toBeUndefined();
  });
});

describe("un valor no es ingreso ni gasto: no toca el libro (H12)", () => {
  it("no crea asientos y ni los ingresos ni los gastos del mes cambian", () => {
    addMovement(db, { id: "g1", date: "2026-11-03", cents: -12_000, description: "Compra" });
    const before = {
      dash: dashboard(db, "2026-11"),
      entries: rowCounts(db).journal_entries,
      splits: rowCounts(db).splits,
    };
    put("home", 21_500_000, "2026-11-01");
    put(`account:${PIAS_ACCOUNT_ID}`, 71_340, "2026-11-03");
    put("home", 22_000_000, "2026-11-10");
    expect({
      dash: dashboard(db, "2026-11"),
      entries: rowCounts(db).journal_entries,
      splits: rowCounts(db).splits,
    }).toEqual(before);
  });
});

describe("cuándo es viejo", () => {
  it("vivienda: 12 meses justos no, y un día más sí", () => {
    expect(isStale("home", "2025-11-12", "2026-11-12")).toBe(false);
    expect(isStale("home", "2025-11-12", "2026-11-13")).toBe(true);
    expect(isStale("home", "2026-03-14", TODAY)).toBe(false);
  });

  it("vivienda: un 29 de febrero se compara con el último día del mes", () => {
    expect(isStale("home", "2024-02-29", "2025-02-28")).toBe(false);
    expect(isStale("home", "2024-02-29", "2025-03-01")).toBe(true);
  });

  it("PIAS: 35 días no, 36 sí", () => {
    expect(isStale("account", "2026-10-08", "2026-11-12")).toBe(false);
    expect(isStale("account", "2026-10-07", "2026-11-12")).toBe(true);
  });

  it("la info lo dice con cada objetivo", () => {
    put("home", 21_500_000, "2025-10-01");
    put(`account:${PIAS_ACCOUNT_ID}`, 60_000, "2026-11-10");
    expect(valuationInfo(db, "home", TODAY).stale).toBe(true);
    expect(valuationInfo(db, `account:${PIAS_ACCOUNT_ID}`, TODAY)).toMatchObject({
      valueCents: 60_000,
      asOf: "2026-11-10",
      stale: false,
    });
  });
});

describe("PIAS cancelados: la cuenta se archiva", () => {
  it("sin valor en «Tengo» y el historial se queda", () => {
    aport("a1", "2026-02-04");
    put(`account:${PIAS_ACCOUNT_ID}`, 5_200, "2026-11-01");
    db.prepare("UPDATE accounts SET archived = 1 WHERE id = ?").run(PIAS_ACCOUNT_ID);
    expect(piasValue(db, TODAY)).toBeNull();
    expect(valuationHistory(db, `account:${PIAS_ACCOUNT_ID}`)).toHaveLength(1);
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM splits WHERE account_id = ?").get(PIAS_ACCOUNT_ID),
    ).toEqual({ n: 1 });
  });
});

describe("lo que se rechaza", () => {
  it("una fecha de mañana, una cuenta que no existe y la deuda de un préstamo no se valoran", () => {
    expect(() => put("home", 1, "2026-11-13")).toThrow(/de mañana/);
    expect(() => put("account:nada", 1, "2026-11-01")).toThrow(/no existe o no es de dinero/);
    createLoan(db, loanInput(), { today: TODAY, now: NOW, newId: counter("l") });
    expect(() => put("account:loan-hipoteca-de-prueba", 1, "2026-11-01")).toThrow(
      /no es de dinero/,
    );
    expect(() => put("account:transferencias-internas-x", 1, "2026-11-01")).toThrow(/no existe/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM valuations").get()).toEqual({ n: 0 });
  });
});

describe("INVESTMENT_ACCOUNT_IDS (013)", () => {
  it("son las cuentas que el patrimonio cuenta fuera de «Cuentas»: el fondo y los PIAS", async () => {
    const { INVESTMENT_ACCOUNT_IDS } = await import("@finanzas/schema/api");
    const { FUND } = await import("../fund/config");
    const { PIAS_ACCOUNT_ID } = await import("./valuations");
    expect([...INVESTMENT_ACCOUNT_IDS].sort()).toEqual([FUND.accountId, PIAS_ACCOUNT_ID].sort());
  });
});
