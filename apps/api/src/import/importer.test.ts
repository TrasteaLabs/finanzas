import { describe, expect, it } from "vitest";
import { AlertJob, registerAlertJob } from "../alerts/job";
import { hasRunOn } from "../alerts/store";
import { type Db, openDb } from "../db/db";
import { ImportError, importStatement } from "./importer";
import { computeBalances, loadEntries, loadImportBatches, saveEntry, stats } from "./ledger";
import { Manifest } from "./manifest";

const NOW = "2026-11-01T10:00:00.000Z";
const utf8 = (s: string) => Uint8Array.from(Buffer.from(s, "utf8"));

// --- Norma 43 sintético (registros de 80 caracteres, estándar AEB) --------------------------
const pad = (s: string, n: number) => s.padEnd(n, " ").slice(0, n);
const num = (n: number, w: number) => String(n).padStart(w, "0");
const sign = (cents: number) => (cents < 0 ? "1" : "2");

function n43Account(acc: string, initial: number, movements: Array<[string, number, string]>) {
  const debit = movements.filter(([, c]) => c < 0);
  const credit = movements.filter(([, c]) => c > 0);
  const sum = (list: typeof movements) => list.reduce((a, [, c]) => a + Math.abs(c), 0);
  const final = initial + movements.reduce((a, [, c]) => a + c, 0);
  return [
    pad(`11${acc}260101260131${sign(initial)}${num(Math.abs(initial), 14)}978 SINTETICO`, 80),
    ...movements.flatMap(([date, cents, text]) => [
      pad(`22    0001${date}${date}01002${sign(cents)}${num(Math.abs(cents), 14)}0000000001`, 80),
      pad(`23 01${pad(text, 38)}`, 80),
    ]),
    pad(
      `33${acc}${num(debit.length, 5)}${num(sum(debit), 14)}${num(credit.length, 5)}${num(sum(credit), 14)}${sign(final)}${num(Math.abs(final), 14)}978`,
      80,
    ),
  ];
}
const n43 = (...accounts: string[][]) =>
  `${[...accounts.flat(), pad(`88${"9".repeat(16)}${num(9, 6)}`, 80)].join("\r\n")}\r\n`;

const ACC_A = "999900011111111111";
const ACC_B = "999900022222222222";
const REF_A = "9999-0001-1111111111";
const REF_B = "9999-0002-2222222222";

// --- CSV de MyInvestor (sin saldo en el extracto) -------------------------------------------
const HEADER = "Fecha de operación;Fecha de valor;Concepto;Importe;Divisa";
const csv = (...rows: string[]) => utf8(`${[HEADER, ...rows].join("\r\n")}\r\n`);

const manifest = Manifest.parse({
  version: 1,
  accounts: [
    {
      id: "inv",
      name: "Inversión",
      openingDate: "2026-01-01",
      openingBalanceCents: 10000,
      openingSource: { kind: "independent", note: "prueba" },
      files: ["inv.csv"],
    },
    {
      id: "cta-a",
      name: "Cuenta A",
      accountRef: REF_A,
      openingDate: "2026-01-01",
      openingBalanceCents: 100000,
      openingSource: { kind: "independent", note: "prueba" },
      files: ["a.n43"],
    },
    {
      id: "cta-b",
      name: "Cuenta B",
      accountRef: REF_B,
      openingDate: "2026-01-01",
      openingBalanceCents: 0,
      openingSource: { kind: "independent", note: "prueba" },
      files: ["b.n43"],
    },
  ],
});

function run(db: Db, fileName: string, bytes: Uint8Array, accountId?: string) {
  return importStatement(db, { bytes, fileName, accountId, manifest, now: NOW });
}

describe("encargo 008, P2: tras importar, los avisos", () => {
  it("importar despierta al trabajo de avisos, que hace la pasada de hoy", async () => {
    const db = openDb(":memory:");
    const job = new AlertJob({
      db,
      now: () => NOW,
      whenIdle: async () => {},
      log: () => {},
    });
    registerAlertJob(db, job);
    run(db, "inv.csv", csv("02/01/2026;03/01/2026;Café;-1,50;EUR"), "inv");
    await job.idle();
    expect(hasRunOn(db, "2026-11-01")).toBe(true);
  });
});

describe("importStatement", () => {
  it("crea las cuentas, asienta cada movimiento contra 'Sin categoría' y mapea las fechas", () => {
    const db = openDb(":memory:");
    const report = run(
      db,
      "inv.csv",
      csv("02/01/2026;03/01/2026;Café;-1,50;EUR", "01/01/2026;01/01/2026;Nómina;20;EUR"),
      "inv",
    );
    expect(report.accounts).toEqual([
      {
        accountId: "inv",
        openingDate: "2026-01-01",
        movements: 2,
        newCount: 2,
        duplicateCount: 0,
        ignoredCount: 0,
      },
    ]);
    expect(report.firstTime).toBe(true);

    const entries = loadEntries(db);
    expect(entries).toHaveLength(2);
    const coffee = entries.find((e) => e.description === "Café");
    expect(coffee).toMatchObject({
      type: "WITHDRAWAL",
      status: "POSTED",
      settledDate: "2026-01-02", // ParsedMovement.date → bookingDate → settledDate
    });
    expect(coffee?.splits).toEqual([
      { accountId: "inv", amountCents: -150 },
      { accountId: "sin-categoria-gastos", amountCents: 150 },
    ]);
    expect(entries.find((e) => e.description === "Nómina")?.splits[1]).toEqual({
      accountId: "sin-categoria-ingresos",
      amountCents: -2000,
    });

    const event = db.prepare("SELECT * FROM staging_events WHERE description = 'Café'").get() as {
      booking_date: string;
      value_date: string;
      status: string;
      source: string;
    };
    expect(event).toMatchObject({
      booking_date: "2026-01-02",
      value_date: "2026-01-03",
      status: "POSTED",
      source: "FILE",
    });
    expect(computeBalances(db).get("inv")).toBe(10000 - 150 + 2000);
    db.close();
  });

  it("reimportar el mismo fichero no cambia nada", () => {
    const db = openDb(":memory:");
    const file = csv("02/01/2026;03/01/2026;Café;-1,50;EUR", "01/01/2026;01/01/2026;Nómina;20;EUR");
    run(db, "inv.csv", file, "inv");
    const before = stats(db);
    const again = run(db, "inv.csv", file, "inv");
    expect(again.firstTime).toBe(false);
    expect(again.accounts[0]).toMatchObject({ newCount: 0, duplicateCount: 2 });
    expect(stats(db)).toEqual(before);
    db.close();
  });

  it("un fichero que se solapa con otro solo aporta los movimientos nuevos", () => {
    const db = openDb(":memory:");
    run(
      db,
      "inv.csv",
      csv("02/01/2026;02/01/2026;B;-2;EUR", "01/01/2026;01/01/2026;A;-1;EUR"),
      "inv",
    );
    const overlap = csv(
      "03/01/2026;03/01/2026;C;-3;EUR",
      "02/01/2026;02/01/2026;B;-2;EUR",
      "01/01/2026;01/01/2026;A;-1;EUR",
    );
    const report = run(db, "inv-2.csv", overlap, "inv");
    expect(report.accounts[0]).toMatchObject({ newCount: 1, duplicateCount: 2 });
    expect(stats(db).entries).toBe(3);
    expect(computeBalances(db).get("inv")).toBe(10000 - 600);
    db.close();
  });

  it("dos movimientos idénticos el mismo día no son duplicados, pero reimportar sí repite", () => {
    const db = openDb(":memory:");
    const file = csv(
      "05/01/2026;05/01/2026;Café;-1,50;EUR",
      "05/01/2026;05/01/2026;Café;-1,50;EUR",
    );
    expect(run(db, "inv.csv", file, "inv").accounts[0]).toMatchObject({ newCount: 2 });
    expect(run(db, "inv.csv", file, "inv").accounts[0]).toMatchObject({
      newCount: 0,
      duplicateCount: 2,
    });
    expect(stats(db).entries).toBe(2);
    db.close();
  });

  it("ignora con aviso los movimientos de importe 0 y los anteriores a la apertura", () => {
    const db = openDb(":memory:");
    const report = run(
      db,
      "inv.csv",
      csv(
        "10/01/2026;10/01/2026;Real;-5;EUR",
        "05/01/2026;05/01/2026;Cero;0;EUR",
        "31/12/2025;31/12/2025;Viejo;-9;EUR",
      ),
      "inv",
    );
    expect(report.accounts[0]).toMatchObject({
      movements: 2,
      newCount: 1,
      ignoredCount: 1,
      openingDate: "2026-01-01",
    });
    // Lo de antes de la apertura no es un aviso (encargo 018): va en el informe y en el lote.
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings.join("\n")).toMatch(/importe 0 ignorado/);
    expect(loadImportBatches(db)[0]?.warnings).toContain(
      "Inversión: 1 movimiento de antes del 1 de enero de 2026 no se ha traído porque ya está dentro del saldo de inicio.",
    );
    expect(computeBalances(db).get("inv")).toBe(10000 - 500);
    db.close();
  });

  it("deduce la cuenta del manifiesto si no se indica --account", () => {
    const db = openDb(":memory:");
    const report = run(db, "inv.csv", csv("02/01/2026;02/01/2026;X;-1;EUR"));
    expect(report.accounts[0]?.accountId).toBe("inv");
    db.close();
  });

  it("reparte un Norma 43 multicuenta por accountRef, con saldos independientes", () => {
    const db = openDb(":memory:");
    const file = n43(
      n43Account(ACC_A, 100000, [
        ["260105", -2550, "COMPRA A"],
        ["260110", 5000, "ABONO A"],
      ]),
      n43Account(ACC_B, 0, [["260107", -700, "COMPRA B"]]),
    );
    const bytes = Uint8Array.from(Buffer.from(file, "latin1"));
    const r = run(db, "multi.n43", bytes);
    expect(r.accounts.map((a) => [a.accountId, a.newCount])).toEqual([
      ["cta-a", 2],
      ["cta-b", 1],
    ]);
    const balances = computeBalances(db);
    expect(balances.get("cta-a")).toBe(100000 - 2550 + 5000);
    expect(balances.get("cta-b")).toBe(-700);
    // Repetirlo no añade nada.
    const before = stats(db);
    expect(run(db, "multi.n43", bytes).accounts.map((a) => a.newCount)).toEqual([0, 0]);
    expect(stats(db)).toEqual(before);
    db.close();
  });

  it("un Norma 43 de una sola cuenta va a la cuenta indicada", () => {
    const db = openDb(":memory:");
    const bytes = Uint8Array.from(
      Buffer.from(n43(n43Account(ACC_A, 100000, [["260105", -100, "X"]])), "latin1"),
    );
    expect(run(db, "a.n43", bytes, "cta-a").accounts[0]).toMatchObject({ accountId: "cta-a" });
    expect(() => run(db, "cualquiera.n43", bytes, "cta-b")).toThrow(/trae la cuenta/);
    db.close();
  });

  it("falla sin escribir nada si no sabe a qué cuenta va", () => {
    const db = openDb(":memory:");
    const file = csv("02/01/2026;02/01/2026;X;-1;EUR");
    expect(() => run(db, "desconocido.csv", file)).toThrow(
      /No sé a qué cuenta va desconocido.csv: elige la cuenta/,
    );
    expect(() => run(db, "desconocido.csv", file, "no-existe")).toThrow(ImportError);
    expect(() => run(db, "inv.csv", file, "cta-a")).toThrow(/manda inv.csv a la cuenta inv/);
    const multi = Uint8Array.from(
      Buffer.from(
        n43(
          n43Account(ACC_A, 0, [["260105", -1, "A"]]),
          n43Account(ACC_B, 0, [["260105", -1, "B"]]),
        ),
        "latin1",
      ),
    );
    expect(() => run(db, "multi.n43", multi, "cta-a")).toThrow(/2 cuentas/);
    const other = n43(
      n43Account("999900033333333333", 0, [["260105", -1, "C"]]),
      n43Account(ACC_A, 0, [["260105", -1, "A"]]),
    );
    expect(() => run(db, "otro.n43", Uint8Array.from(Buffer.from(other, "latin1")))).toThrow(
      /no sé de qué cuenta son 9999-0003-3333333333/,
    );
    expect(stats(db)).toMatchObject({
      accounts: 2 /* la cuenta puente y `loan-equity` (migración 11) */,
      entries: 0,
      stagingEvents: 0,
    });
    db.close();
  });

  it("rechaza sin escribir nada un fichero cuyo formato no admite la cuenta", () => {
    const db = openDb(":memory:");
    const strict = Manifest.parse({
      ...manifest,
      accounts: manifest.accounts.map((a) =>
        a.id === "inv" ? { ...a, parsers: ["bbva-cuenta"] } : a,
      ),
    });
    const file = csv("02/01/2026;02/01/2026;X;-1;EUR");
    expect(() =>
      importStatement(db, { bytes: file, fileName: "inv.csv", manifest: strict, now: NOW }),
    ).toThrow(/tiene el formato "myinvestor", pero la cuenta inv solo admite: bbva-cuenta/);
    expect(stats(db)).toMatchObject({ entries: 0, stagingEvents: 0 });
    const ok = Manifest.parse({
      ...manifest,
      accounts: manifest.accounts.map((a) =>
        a.id === "inv" ? { ...a, parsers: ["myinvestor"] } : a,
      ),
    });
    expect(
      importStatement(db, { bytes: file, fileName: "inv.csv", manifest: ok, now: NOW }).accounts,
    ).toHaveLength(1);
    db.close();
  });

  it("no cambia en silencio la apertura de una cuenta ya creada", () => {
    const db = openDb(":memory:");
    run(db, "inv.csv", csv("02/01/2026;02/01/2026;X;-1;EUR"), "inv");
    const changed = Manifest.parse({
      ...manifest,
      accounts: manifest.accounts.map((a) =>
        a.id === "inv" ? { ...a, openingBalanceCents: 1 } : a,
      ),
    });
    expect(() =>
      importStatement(db, {
        bytes: csv("03/01/2026;03/01/2026;Y;-1;EUR"),
        fileName: "inv.csv",
        manifest: changed,
        now: NOW,
      }),
    ).toThrow(/otra apertura/);
    db.close();
  });

  it("revierte todo el fichero si un movimiento falla", () => {
    const db = openDb(":memory:");
    expect(() => run(db, "inv.csv", csv("02/01/2026;02/01/2026;X;abc;EUR"), "inv")).toThrow(
      /Importe no reconocido/,
    );
    expect(stats(db)).toMatchObject({
      accounts: 2 /* la cuenta puente y `loan-equity` (migración 11) */,
      entries: 0,
    });
    db.close();
  });
});

describe("libro", () => {
  it("saveEntry rechaza un asiento que no suma cero (assertBalanced es la puerta)", () => {
    const db = openDb(":memory:");
    run(db, "inv.csv", csv("02/01/2026;02/01/2026;X;-1;EUR"), "inv");
    const [entry] = loadEntries(db);
    if (!entry) throw new Error("falta el asiento");
    const unbalanced = {
      ...entry,
      id: "je_malo",
      splits: [entry.splits[0], { accountId: "sin-categoria-gastos", amountCents: 5 }],
    } as typeof entry;
    expect(() => saveEntry(db, unbalanced)).toThrow(/no cuadra/);
    expect(stats(db).entries).toBe(1);
    db.close();
  });
});
