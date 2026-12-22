/** Lo que Avisos lee (encargo 008, P2): saldos por día, exclusiones y «a esa fecha». */
import { balances } from "@finanzas/ledger-engine";
import { Account } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bookStartOf } from "../books/normal";
import { type Db, openDb } from "../db/db";
import { FUND } from "../fund/config";
import { loadEntries, saveAccount } from "../import/ledger";
import { ownAccounts } from "../panel/history";
import { PIAS_ACCOUNT_ID } from "../worth/valuations";
import { dailyCloses, idleAccounts, loadCache, readInputs } from "./inputs";
import { openAlertsDb } from "./test-support";

let db: Db;
beforeEach(() => {
  ({ db } = openAlertsDb());
});
afterEach(() => db.close());

describe("dailyCloses", () => {
  it("da el mismo saldo de cada día que el motor del libro (balances)", () => {
    const accounts = ownAccounts(db);
    const entries = loadEntries(db);
    const series = dailyCloses(accounts, entries, "2026-09-01", "2026-11-15");
    for (const s of series) {
      expect(s.closes).toHaveLength(76);
      for (const day of ["2026-09-01", "2026-10-06", "2026-11-15"]) {
        const expected = balances(accounts, entries, day).get(s.accountId);
        expect(s.closes.find((c) => c.on === day)?.cents).toBe(expected);
      }
    }
  });

  it("antes de la apertura de la cuenta no hay saldo", () => {
    const accounts = ownAccounts(db).map((a) => ({ ...a, openingDate: "2026-11-10" }));
    const [first] = dailyCloses(accounts, [], "2026-11-01", "2026-11-12");
    expect(first?.closes.map((c) => c.on)).toEqual(["2026-11-10", "2026-11-11", "2026-11-12"]);
  });

  it("ignora lo que no está asentado y lo posterior a hoy", () => {
    const accounts = ownAccounts(db);
    const entries = loadEntries(db).map((e, i) =>
      i === 0 ? { ...e, status: "PENDING_REVIEW" as const } : e,
    );
    const series = dailyCloses(accounts, entries, "2026-11-14", "2026-11-14");
    expect(series.every((s) => s.closes.length === 1)).toBe(true);
  });
});

describe("idleAccounts", () => {
  it("deja fuera el fondo, los PIAS y todo lo que no es un activo", () => {
    const make = (id: string, type: "ASSET" | "LIABILITY") =>
      Account.parse({ id, name: id, type, openingBalanceCents: 0, openingDate: "2025-01-01" });
    const list = [
      make("corriente", "ASSET"),
      make(FUND.accountId, "ASSET"),
      make(PIAS_ACCOUNT_ID, "ASSET"),
      make("deuda", "LIABILITY"),
    ];
    expect(idleAccounts(list).map((a) => a.id)).toEqual(["corriente"]);
  });

  it("el fondo y los PIAS no salen en las series de una base real de prueba", () => {
    for (const id of [FUND.accountId, PIAS_ACCOUNT_ID]) {
      saveAccount(
        db,
        Account.parse({
          id,
          name: id,
          type: "ASSET",
          openingBalanceCents: 9_000_000,
          openingDate: "2025-01-01",
        }),
      );
    }
    const inputs = readInputs(db, "2026-11-15", { idleDays: 60 }, {});
    const ids = inputs.series.map((s) => s.accountId);
    expect(ids).not.toContain(FUND.accountId);
    expect(ids).not.toContain(PIAS_ACCOUNT_ID);
    expect(ids).toContain("ahorro");
  });
});

describe("readInputs", () => {
  it("trae gasto, cierres de 6 meses, series, recibos y la instantánea", () => {
    const inputs = readInputs(db, "2026-11-15", { idleDays: 60 }, {});
    expect(inputs.today).toBe("2026-11-15");
    expect(inputs.bookStart).toBe("2025-08-01");
    expect(inputs.spending.length).toBeGreaterThan(0);
    expect(inputs.closes.map((c) => c.month)).toEqual([
      "2026-05",
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
    ]);
    expect(inputs.bills.length).toBeGreaterThan(0);
    expect(inputs.snapshot).toEqual({ netCents: expect.any(Number), loans: {} });
  });

  it("«a esa fecha» no lee lo que llegó después y no trae instantánea (hitos fuera del ensayo)", () => {
    const now = readInputs(db, "2026-11-15", { idleDays: 60 }, {});
    const past = readInputs(db, "2026-09-15", { idleDays: 60 }, { asOf: true });
    expect(past.snapshot).toBeNull();
    expect(past.spending.every((s) => s.on <= "2026-09-15")).toBe(true);
    expect(past.series[0]?.closes.at(-1)?.on).toBe("2026-09-15");
    expect(now.series[0]?.closes.at(-1)?.on).toBe("2026-11-15");
  });

  it("con la caché cargada una vez da lo mismo", () => {
    const cache = loadCache(db);
    const a = readInputs(db, "2026-10-15", { idleDays: 30 }, { asOf: true });
    const b = readInputs(db, "2026-10-15", { idleDays: 30 }, { asOf: true, cache });
    expect(b).toEqual(a);
    // Los cierres de mes se quedan en la caché.
    expect(cache.months.size).toBe(6);
  });
});

describe("bookStartOf", () => {
  it("es el primer día con un asiento asentado, y null sin libro", () => {
    expect(bookStartOf(db)).toBe("2025-08-01");
    expect(bookStartOf(openDb(":memory:"))).toBeNull();
  });
});
