/** Lo que Recibos lee del libro (encargo 007, P2): qué cuenta como cargo y qué no. */
import { JournalEntry } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import { saveEntry } from "../import/ledger";
import { addBank } from "../loans/test-support";
import { historyMonths, readCharges, readDeposits, readOutflow, tidyName } from "./charges";
import { addLiability, BANK, movement, openBillsDb, transfer } from "./test-support";

let db: Db;
beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

describe("tidyName", () => {
  it("quita el ruido del banco, las formas legales y los números largos", () => {
    expect(tidyName("ADEUDO RECIBO LUZ DEL SUR SA Nº 83921746")).toBe("Luz sur");
    expect(tidyName("RECIBO")).toBe("Recibo");
  });

  it("no repite las palabras que el banco repite seguidas (011, H2)", () => {
    expect(tidyName("SEGURO HOGAR SEGURO HOGAR")).toBe("Seguro hogar");
    expect(tidyName("CUOTA GIMNASIO GIMNASIO")).toBe("Cuota gimnasio");
  });
});

describe("readCharges", () => {
  it("las salidas son cargos; los ingresos no; un traspaso a otra cuenta propia es OWN_TRANSFER", () => {
    movement(db, "2026-10-01", -1000, "RECIBO LUZ");
    movement(db, "2026-10-02", 5000, "INGRESO");
    transfer(db, "2026-10-03", 2000, "TRASPASO AHORRO");
    expect(readCharges(db, "2026-01-01").map((c) => [c.kind, c.amountCents])).toEqual([
      ["BILL", 1000],
      ["OWN_TRANSFER", 2000],
    ]);
  });

  it("solo desde la fecha pedida", () => {
    movement(db, "2026-01-01", -1000, "VIEJO");
    movement(db, "2026-10-01", -1000, "NUEVO");
    expect(readCharges(db, "2026-06-01").map((c) => c.name)).toEqual(["Nuevo"]);
  });

  it("deja fuera lo del fondo", () => {
    addBank(db, FUND.accountId);
    transfer(db, "2026-10-04", 3000, "APORTACION FONDO", FUND.accountId);
    addLiability(db, "deuda");
    saveEntry(
      db,
      JournalEntry.parse({
        id: "l1",
        type: "TRANSFER",
        status: "POSTED",
        occurredAt: "2026-10-05T10:00:00.000Z",
        settledDate: "2026-10-05",
        description: "PAGO DEUDA",
        splits: [
          { accountId: "deuda", amountCents: 700 },
          { accountId: BANK, amountCents: -700 },
        ],
      }),
    );
    const names = readCharges(db, "2026-01-01").map((c) => c.name);
    expect(names).not.toContain("Aportacion fondo");
  });
});

describe("ingresos, historial y una salida", () => {
  it("los ingresos salen como tales y como «cargos» para anular uno devuelto", () => {
    movement(db, "2026-10-02", 5000, "TRANSFERENCIA DE EMPRESA ALFA SL NOMINA", {
      category: "nomina",
    });
    movement(db, "2026-10-03", 800, "DEVOLUCION LUZ");
    const { incomes, refunds } = readDeposits(db, "2026-01-01");
    expect(incomes.map((i) => [i.payroll, i.amountCents])).toEqual([
      [true, 5000],
      [false, 800],
    ]);
    expect(refunds.map((r) => r.amountCents)).toEqual([5000, 800]);
  });

  it("meses de historial: ninguno sin asientos; contando el mes de hoy", () => {
    expect(historyMonths(db, "2026-11-15")).toBe(0);
    movement(db, "2026-09-10", -1, "A");
    expect(historyMonths(db, "2026-11-15")).toBe(3);
    expect(historyMonths(db, "2026-01-15")).toBe(0);
  });

  it("una salida por id; un ingreso o un id que no existe, no", () => {
    const out = movement(db, "2026-10-01", -1000, "RECIBO LUZ");
    const inn = movement(db, "2026-10-02", 1000, "INGRESO");
    expect(readOutflow(db, out)?.amountCents).toBe(1000);
    expect(readOutflow(db, inn)).toBeUndefined();
    expect(readOutflow(db, "nada")).toBeUndefined();
  });
});

describe("hasta una fecha (encargo 008): el ensayo mira «a esa fecha»", () => {
  it("readCharges y readDeposits con `upTo` no traen lo posterior; sin él, todo", () => {
    movement(db, "2026-10-01", -1000, "RECIBO LUZ");
    movement(db, "2026-10-20", -2000, "RECIBO GAS");
    movement(db, "2026-10-02", 5000, "NOMINA EMPRESA", { category: "nomina" });
    movement(db, "2026-10-25", 6000, "NOMINA EMPRESA", { category: "nomina" });
    expect(readCharges(db, "2026-01-01", "2026-10-10").map((c) => c.date)).toEqual(["2026-10-01"]);
    expect(readCharges(db, "2026-01-01").map((c) => c.date)).toEqual(["2026-10-01", "2026-10-20"]);
    expect(readDeposits(db, "2026-01-01", "2026-10-10").incomes.map((i) => i.date)).toEqual([
      "2026-10-02",
    ]);
    expect(readDeposits(db, "2026-01-01").incomes).toHaveLength(2);
  });
});
