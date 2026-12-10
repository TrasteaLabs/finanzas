/** Histórico del saldo total (encargo 002, H1) con un libro inventado. */
import { lastDayOfMonth } from "@finanzas/panel";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { computeBalances } from "../import/ledger";
import { type Manifest, parseManifest } from "../import/manifest";
import { apiClient, myInvestorCsv } from "../server/test-support";
import { monthlyCloses, ownAccounts } from "./history";

const TODAY = "2026-11-07";

function manifestOf(accounts: Array<[string, string, number]>): Manifest {
  return parseManifest(
    JSON.stringify({
      version: 1,
      accounts: accounts.map(([id, openingDate, openingBalanceCents]) => ({
        id,
        name: `Cuenta ${id}`,
        openingDate,
        openingBalanceCents,
        openingSource: { kind: "independent", note: "prueba" },
        files: [`${id}.csv`],
      })),
    }),
  );
}

/** Nómina el día 5 y súper el 20 de cada mes, de `from` a `to` (`YYYY-MM`), sin pasar de hoy. */
function monthly(from: string, to: string, salary: string, spend: string) {
  const rows: Array<[string, string, string]> = [];
  for (let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7)); ; ) {
    const mm = String(m).padStart(2, "0");
    const month = `${y}-${mm}`;
    if (month > to) break;
    if (`${month}-05` <= TODAY) rows.push([`05/${mm}/${y}`, "NOMINA", salary]);
    if (`${month}-20` <= TODAY) rows.push([`20/${mm}/${y}`, "MERCADONA", spend]);
    m += 1;
    if (m === 13) {
      m = 1;
      y += 1;
    }
  }
  return myInvestorCsv(rows);
}

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

async function load(manifest: Manifest, files: Record<string, Uint8Array>) {
  const api = apiClient(db, manifest);
  for (const [name, bytes] of Object.entries(files)) {
    expect((await api.upload(name, bytes)).status).toBe(200);
  }
}

/** El saldo total a una fecha, a mano: cada cuenta abierta entonces, con `balances(asOf)`. */
function expectedAt(date: string, asOf: string | undefined = date): number {
  const at = computeBalances(db, asOf);
  return ownAccounts(db)
    .filter((a) => a.openingDate <= date)
    .reduce((n, a) => n + (at.get(a.id) ?? 0), 0);
}

describe("monthlyCloses", () => {
  beforeEach(async () => {
    await load(manifestOf([["a", "2025-06-01", 100000]]), {
      "a.csv": monthly("2025-06", "2026-11", "1500,00", "-1800,00"),
    });
  });

  it("un cierre por mes, igual a balances(…, asOf = último día); 12 como mucho", () => {
    const closes = monthlyCloses(db, TODAY);
    expect(closes).toHaveLength(12);
    expect(closes[0]?.month).toBe("2025-12");
    for (const c of closes.slice(0, -1)) {
      expect(c.date).toBe(lastDayOfMonth(c.month));
      expect(c.closeCents).toBe(expectedAt(c.date));
    }
  });

  it("el último punto es hoy, con el saldo de ahora", () => {
    const last = monthlyCloses(db, TODAY).at(-1);
    expect(last).toEqual({
      month: "2026-11",
      date: TODAY,
      closeCents: expectedAt(TODAY, undefined),
    });
  });

  it("saldo total negativo: se ve tal cual", () => {
    // 1.000 € de apertura, +1.500 y −1.800 cada mes: baja 300 € al mes.
    const closes = monthlyCloses(db, TODAY);
    expect(closes.some((c) => c.closeCents < 0)).toBe(true);
    expect(closes.at(-1)?.closeCents).toBe(100000 + 18 * 150000 - 17 * 180000);
  });

  it("solo cuentan POSTED y RECONCILED", () => {
    const before = monthlyCloses(db, TODAY);
    db.prepare(
      `UPDATE journal_entries SET status = 'PENDING_REVIEW'
       WHERE id = (SELECT id FROM journal_entries WHERE substr(occurred_at, 1, 7) = '2026-09'
                   AND description = 'MERCADONA')`,
    ).run();
    const after = monthlyCloses(db, TODAY);
    const sep = after.findIndex((c) => c.month === "2026-09");
    expect(after[sep - 1]?.closeCents).toBe(before[sep - 1]?.closeCents);
    expect(after[sep]?.closeCents).toBe((before[sep]?.closeCents ?? 0) + 180000);
    db.prepare(
      "UPDATE journal_entries SET status = 'RECONCILED' WHERE status = 'PENDING_REVIEW'",
    ).run();
    expect(monthlyCloses(db, TODAY)).toEqual(before);
  });

  it("un settledDate del mes siguiente cuenta en el siguiente", () => {
    const before = monthlyCloses(db, TODAY);
    db.prepare(
      `UPDATE journal_entries SET settled_date = '2026-10-01'
       WHERE id = (SELECT id FROM journal_entries WHERE substr(occurred_at, 1, 7) = '2026-09'
                   AND description = 'MERCADONA')`,
    ).run();
    const after = monthlyCloses(db, TODAY);
    const sep = after.findIndex((c) => c.month === "2026-09");
    expect(after[sep]?.closeCents).toBe((before[sep]?.closeCents ?? 0) + 180000);
    expect(after[sep + 1]?.closeCents).toBe(before[sep + 1]?.closeCents);
  });

  it("menos de 12 meses si se pide menos", () => {
    expect(monthlyCloses(db, TODAY, 3).map((c) => c.month)).toEqual([
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
  });
});

describe("monthlyCloses con poca historia", () => {
  it("una cuenta con 4 meses empieza en su primer mes, sin ceros", async () => {
    await load(manifestOf([["b", "2026-08-03", 50000]]), {
      "b.csv": monthly("2026-08", "2026-11", "100,00", "-50,00"),
    });
    const closes = monthlyCloses(db, TODAY);
    expect(closes.map((c) => c.month)).toEqual(["2026-08", "2026-09", "2026-10", "2026-11"]);
    expect(closes[0]?.closeCents).toBe(50000 + 10000 - 5000);
    expect(closes.every((c) => c.closeCents !== 0)).toBe(true);
  });

  it("dos cuentas: la nueva entra en el total desde su apertura", async () => {
    await load(
      manifestOf([
        ["a", "2026-01-01", 100000],
        ["b", "2026-09-01", 70000],
      ]),
      {
        "a.csv": monthly("2026-01", "2026-11", "1000,00", "-1000,00"),
        "b.csv": monthly("2026-09", "2026-11", "0,01", "-0,01"),
      },
    );
    const closes = monthlyCloses(db, TODAY);
    expect(closes[0]?.month).toBe("2026-01");
    const aug = closes.find((c) => c.month === "2026-08");
    const sep = closes.find((c) => c.month === "2026-09");
    expect(aug?.closeCents).toBe(100000);
    expect(sep?.closeCents).toBe(170000);
  });

  it("sin cuentas importadas no hay historia", async () => {
    expect(monthlyCloses(db, TODAY)).toEqual([]);
    await load(manifestOf([["c", "2026-12-01", 100]]), {});
    expect(monthlyCloses(db, TODAY)).toEqual([]);
  });
});
