import { describe, expect, it } from "vitest";
import { openDb } from "../db/db";
import { importStatement } from "./importer";
import { Manifest } from "./manifest";
import { Saldos, verifyBalances } from "./verify";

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
  ],
});
const csv = Uint8Array.from(
  Buffer.from(
    "Fecha de operación;Fecha de valor;Concepto;Importe;Divisa\r\n10/01/2026;10/01/2026;X;-5;EUR\r\n20/01/2026;20/01/2026;Y;-1;EUR\r\n",
    "utf8",
  ),
);
const base = { inv: { fecha: "2026-01-31", saldoCents: 9400 } };

function setup() {
  const db = openDb(":memory:");
  importStatement(db, {
    bytes: csv,
    fileName: "inv.csv",
    manifest,
    now: "2026-11-01T10:00:00.000Z",
  });
  return db;
}

describe("verifyBalances", () => {
  it("aprueba si el saldo calculado coincide al céntimo y lista lo que no tiene extracto", () => {
    const db = setup();
    const saldos = Saldos.parse({
      "inv.csv": base.inv,
      hipoteca: { fecha: "2026-11-01", saldoCents: 5 },
    });
    const report = verifyBalances(db, manifest, saldos);
    expect(report.ok).toBe(true);
    expect(report.lines).toEqual([
      {
        file: "inv.csv",
        accountId: "inv",
        asOf: "2026-01-31",
        expectedCents: 9400,
        actualCents: 9400,
        ok: true,
      },
    ]);
    expect(report.skipped).toEqual(["hipoteca"]);
    db.close();
  });

  it("solo cuenta los movimientos hasta la fecha del saldo", () => {
    const db = setup();
    const report = verifyBalances(
      db,
      manifest,
      Saldos.parse({ "inv.csv": { fecha: "2026-01-15", saldoCents: 9500 } }),
    );
    expect(report.ok).toBe(true);
    db.close();
  });

  it("suspende un descuadre de un solo céntimo", () => {
    const db = setup();
    const report = verifyBalances(
      db,
      manifest,
      Saldos.parse({ "inv.csv": { fecha: "2026-01-31", saldoCents: 9401 } }),
    );
    expect(report.ok).toBe(false);
    expect(report.lines[0]).toMatchObject({ ok: false, actualCents: 9400, expectedCents: 9401 });
    db.close();
  });

  it("suspende si la cuenta no está importada o no hay saldo de referencia", () => {
    const empty = openDb(":memory:");
    const notImported = verifyBalances(empty, manifest, Saldos.parse({ "inv.csv": base.inv }));
    expect(notImported.ok).toBe(false);
    expect(notImported.lines[0]?.actualCents).toBeUndefined();
    empty.close();

    const db = setup();
    const noReference = verifyBalances(db, manifest, Saldos.parse({}));
    expect(noReference.ok).toBe(false);
    expect(noReference.missingReference).toEqual(["inv"]);
    db.close();
  });
});

describe("cuentas excluidas", () => {
  it("no se comprueban ni cuentan como falta de saldo, pero se listan con su motivo", () => {
    const withExcluded = Manifest.parse({
      version: 1,
      accounts: [
        ...manifest.accounts,
        {
          id: "pias",
          name: "PIAS",
          openingDate: "2026-01-01",
          openingBalanceCents: 0,
          openingSource: { kind: "unknown", note: "no se conoce" },
          excludeFromVerify: { reason: "es una valoración" },
          files: ["pias.xlsx"],
        },
      ],
    });
    const db = setup();
    const saldos = Saldos.parse({
      "inv.csv": base.inv,
      "pias.xlsx": { fecha: "2026-01-31", saldoCents: 999 },
    });
    const report = verifyBalances(db, withExcluded, saldos);
    expect(report.ok).toBe(true);
    expect(report.lines.map((l) => l.accountId)).toEqual(["inv"]);
    expect(report.excluded).toEqual([{ accountId: "pias", reason: "es una valoración" }]);
    db.close();
  });
});
