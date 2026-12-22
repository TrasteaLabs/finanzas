/**
 * Patrimonio (encargo 006, P5; H13 y H14). Reloj fijo y cifras inventadas.
 * Lo que se vigila: el neto es Tengo − Debo (mi parte), el saldo total no cambia por las deudas ni
 * por la vivienda, y una fila sin dato dice `null`, nunca 0 €.
 */
import { Account } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { FUND } from "../fund/config";
import { ensureFundAccount } from "../fund/setup";
import { saveAccount } from "../import/ledger";
import { createLoan } from "../loans/create";
import { addBank, addMovement, counter, loanInput, NOW, TODAY } from "../loans/test-support";
import { monthlyCloses } from "../panel/history";
import { accountSummaries } from "../server/accounts";
import { netWorth } from "./net-worth";
import { accountsWithTotal } from "./total";
import { PIAS_ACCOUNT_ID, putValuation } from "./valuations";

let db: Db;
const newId = counter("w");
beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
});
afterEach(() => db.close());

const ctx = { today: TODAY, now: NOW, newId: counter("l") };
const worth = () => netWorth(db, TODAY, NOW);
const total = () => accountSummaries(db, undefined, TODAY).reduce((n, a) => n + a.balanceCents, 0);
const put = (target: string, valueCents: number, asOf: string) =>
  putValuation(db, { target, valueCents, asOf }, { today: TODAY, now: NOW, newId });

describe("sin préstamos ni vivienda", () => {
  it("el neto es el dinero; la vivienda pide su valor (null, no 0 €) y no hay deudas", () => {
    const w = worth();
    expect(w.netCents).toBe(500_000);
    expect(w.assetsCents).toBe(500_000);
    expect(w.debtsCents).toBe(0);
    expect(w.loans).toEqual([]);
    expect(w.paidOff).toEqual([]);
    expect(w.missingPending).toEqual([]);
    expect(w.assets.map((a) => a.kind)).toEqual(["ACCOUNTS", "HOME"]);
    expect(w.assets.find((a) => a.kind === "HOME")).toMatchObject({
      valueCents: null,
      asOf: null,
      stale: false,
      note: "Aún no me has dicho cuánto vale",
    });
    expect(w.dataAt).toBe("2026-11-02T09:00:00.000Z");
  });

  it("el cierre del mes anterior sale de los saldos del libro", () => {
    const prev = monthlyCloses(db, TODAY, 2).find((c) => c.month === "2026-10");
    expect(worth().previousNetCents).toBe(prev?.closeCents);
  });

  it("sin historia (ninguna cuenta abierta aún) no hay neto anterior", () => {
    const empty = openDb(":memory:");
    try {
      expect(netWorth(empty, TODAY, NOW).previousNetCents).toBeNull();
    } finally {
      empty.close();
    }
  });
});

describe("con préstamos y vivienda", () => {
  it("neto = tengo − debo; el saldo total sigue sin restar deudas ni sumar la vivienda (H14)", () => {
    const before = total();
    createLoan(db, loanInput(), ctx);
    put("home", 21_500_000, "2026-03-14");
    const w = worth();
    expect(total()).toBe(before);
    expect(w.debtsCents).toBe(710_806);
    expect(w.assetsCents).toBe(500_000 + 21_500_000);
    expect(w.netCents).toBe(500_000 + 21_500_000 - 710_806);
    expect(w.loans.map((l) => l.id)).toEqual(["hipoteca-de-prueba"]);
    expect(w.assets.find((a) => a.kind === "HOME")).toMatchObject({
      valueCents: 21_500_000,
      asOf: "2026-03-14",
      stale: false,
      note: null,
    });
  });

  it("de un préstamo compartido solo cuenta mi parte", () => {
    createLoan(
      db,
      loanInput({
        name: "Reforma",
        sharePct: 50,
        conceptPattern: "prestamo 0002",
        compensationPattern: "prestamo obra",
        compensationName: "Marta",
        statedPending: { on: "2026-10-31", cents: 1_000_000 },
      }),
      ctx,
    );
    const w = worth();
    expect(w.loans[0]).toMatchObject({ pendingCents: 1_000_000, myPendingCents: 500_000 });
    expect(w.debtsCents).toBe(500_000);
  });

  it("un préstamo pagado va aparte y no resta; el cierre anterior sí cuenta la deuda de entonces", () => {
    createLoan(db, loanInput({ statedPending: { on: "2026-10-31", cents: 0 } }), ctx);
    const w = worth();
    expect(w.paidOff.map((l) => l.id)).toEqual(["hipoteca-de-prueba"]);
    expect(w.loans).toEqual([]);
    expect(w.debtsCents).toBe(0);
  });

  it("el neto anterior resta lo que se debía a fin del mes pasado y suma la vivienda de entonces", () => {
    createLoan(db, loanInput(), ctx);
    put("home", 20_000_000, "2026-09-01");
    put("home", 21_000_000, "2026-10-31");
    put("home", 22_000_000, "2026-11-01");
    const prev = monthlyCloses(db, TODAY, 2).find((c) => c.month === "2026-10");
    // El préstamo A se firmó el 10-12-2025 y a 31-10-2026 el libro dice lo que dice el saldo puesto.
    expect(worth().previousNetCents).toBe((prev?.closeCents ?? 0) + 21_000_000 - 710_806);
  });

  it("un préstamo sin saldo puesto no entra en el neto y se avisa por su nombre", () => {
    createLoan(db, loanInput(), ctx);
    const ids = db
      .prepare("SELECT entry_id AS id FROM splits WHERE account_id = 'loan-hipoteca-de-prueba'")
      .all() as Array<{ id: string }>;
    db.exec("PRAGMA foreign_keys = OFF");
    for (const { id } of ids) {
      db.prepare("DELETE FROM loan_payments WHERE entry_id = ?").run(id);
      db.prepare("DELETE FROM loan_events WHERE entry_id = ?").run(id);
      db.prepare("DELETE FROM splits WHERE entry_id = ?").run(id);
      db.prepare("DELETE FROM journal_entries WHERE id = ?").run(id);
    }
    db.exec("PRAGMA foreign_keys = ON");
    const w = worth();
    expect(w.missingPending).toEqual(["Hipoteca de prueba"]);
    expect(w.loans[0]).toMatchObject({ pendingCents: null, myPendingCents: null });
    expect(w.debtsCents).toBe(0);
  });

  it("valores largos caben: cuentas de seis cifras y una vivienda de casi medio millón", () => {
    addMovement(db, { id: "m1", date: "2026-10-01", cents: 12_845_072, description: "Ingreso" });
    put("home", 48_735_000, "2026-10-01");
    const w = worth();
    expect(w.assetsCents).toBe(500_000 + 12_845_072 + 48_735_000);
  });
});

describe("el fondo del 003 y los PIAS", () => {
  const pias = () =>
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

  it("sin el 003 (sin la cuenta de MyInvestor) la fila del fondo no sale y nada falla (R28)", () => {
    expect(worth().assets.some((a) => a.kind === "FUND")).toBe(false);
  });

  it("con el fondo, sale su fila, y repartir el neto no cambia el saldo total", () => {
    saveAccount(
      db,
      Account.parse({
        id: FUND.cashAccountId,
        name: "MyInvestor cuenta",
        type: "ASSET",
        openingBalanceCents: 0,
        openingDate: "2025-01-01",
      }),
    );
    ensureFundAccount(db);
    const summaries = accountSummaries(db, undefined, TODAY);
    expect(summaries.some((a) => a.id === FUND.accountId)).toBe(true);
    const w = worth();
    const fund = w.assets.find((a) => a.kind === "FUND");
    expect(fund).toMatchObject({ name: "Fondo de MyInvestor", valueCents: 0 });
    expect(w.assetsCents).toBe(500_000 + (fund?.valueCents ?? 0));
  });

  it("los PIAS sin valor a mano valen su saldo, con su nota; con valor, su fecha y si es viejo", () => {
    pias();
    expect(worth().assets.find((a) => a.kind === "PIAS")).toMatchObject({
      valueCents: 0,
      asOf: null,
      stale: false,
      note: "saldo de lo aportado: aún no has puesto el valor de BBVA",
    });
    put(`account:${PIAS_ACCOUNT_ID}`, 71_340, "2026-09-22");
    expect(worth().assets.find((a) => a.kind === "PIAS")).toMatchObject({
      valueCents: 71_340,
      asOf: "2026-09-22",
      stale: true,
      note: null,
    });
    expect(worth().assetsCents).toBe(500_000 + 71_340);
    // En `/api/accounts` va lo que vale, no lo apuntado (023).
    expect(accountsWithTotal(db, TODAY).find((a) => a.id === PIAS_ACCOUNT_ID)).toMatchObject({
      balanceCents: 0,
      inTotalCents: 71_340,
    });
  });

  it("unos PIAS cancelados (archivados) salen de «Tengo»", () => {
    pias();
    db.prepare("UPDATE accounts SET archived = 1 WHERE id = ?").run(PIAS_ACCOUNT_ID);
    expect(worth().assets.some((a) => a.kind === "PIAS")).toBe(false);
  });
});

describe("la vivienda y su hipoteca (P9)", () => {
  const home = () => worth().assets.find((a) => a.kind === "HOME");
  const linked = (over: Parameters<typeof loanInput>[0] = {}) =>
    createLoan(db, loanInput({ securesHome: true, ...over }), ctx);

  it("sin deuda vinculada no hay «ya es tuyo»: dice que falta la hipoteca", () => {
    createLoan(db, loanInput(), ctx);
    put("home", 21_500_000, "2026-03-14");
    expect(home()).toMatchObject({
      loanIds: [],
      ownedCents: null,
      ownedPct: null,
      ownedMissing: "LOAN",
    });
  });

  it("valor − lo que queda de la hipoteca, con su porcentaje; el neto no cambia por vincularla", () => {
    createLoan(db, loanInput(), ctx);
    put("home", 21_500_000, "2026-03-14");
    const sinVincular = worth();
    db.prepare("UPDATE loans SET secures_home = 1").run();
    const w = worth();
    expect(home()).toMatchObject({
      loanIds: ["hipoteca-de-prueba"],
      linkedPendingCents: 710_806,
      ownedCents: 21_500_000 - 710_806,
      ownedPct: 97,
      ownedMissing: null,
    });
    expect(w.netCents).toBe(sinVincular.netCents);
    expect(w.debtsCents).toBe(sinVincular.debtsCents);
    expect(w.loans[0]?.securesHome).toBe(true);
  });

  it("con mi parte: con el préstamo al 50 %, la mitad de la casa y la mitad de la deuda (022)", () => {
    linked({
      sharePct: 50,
      compensationPattern: "prestamo obra",
      compensationName: "Marta",
      statedPending: { on: "2026-10-31", cents: 1_000_000 },
    });
    put("home", 10_000_000, "2026-03-14");
    expect(home()).toMatchObject({
      linkedPendingCents: 500_000,
      ownedCents: 4_500_000,
      ownedPct: 90,
    });
  });

  it("sin valor de la vivienda dice qué falta y nunca pone 0 €", () => {
    linked();
    expect(home()).toMatchObject({
      valueCents: null,
      linkedPendingCents: 710_806,
      ownedCents: null,
      ownedPct: null,
      ownedMissing: "VALUE",
    });
  });

  it("si la deuda vinculada no tiene saldo puesto, falta el saldo", () => {
    linked();
    put("home", 21_500_000, "2026-03-14");
    const ids = db
      .prepare("SELECT entry_id AS id FROM splits WHERE account_id = 'loan-hipoteca-de-prueba'")
      .all() as Array<{ id: string }>;
    db.exec("PRAGMA foreign_keys = OFF");
    for (const { id } of ids) {
      db.prepare("DELETE FROM loan_payments WHERE entry_id = ?").run(id);
      db.prepare("DELETE FROM loan_events WHERE entry_id = ?").run(id);
      db.prepare("DELETE FROM splits WHERE entry_id = ?").run(id);
      db.prepare("DELETE FROM journal_entries WHERE id = ?").run(id);
    }
    db.exec("PRAGMA foreign_keys = ON");
    expect(home()).toMatchObject({ ownedCents: null, ownedMissing: "PENDING" });
  });

  it("una hipoteca pagada cuenta 0: la vivienda ya es entera tuya", () => {
    linked({ statedPending: { on: "2026-10-31", cents: 0 } });
    put("home", 21_500_000, "2026-03-14");
    expect(home()).toMatchObject({
      linkedPendingCents: 0,
      ownedCents: 21_500_000,
      ownedPct: 100,
    });
  });

  it("mientras quede deuda no sube a «ya es tuyo el 100 %» por redondeo", () => {
    linked();
    put("home", 236_935_333, "2026-03-14");
    expect(home()).toMatchObject({ ownedPct: 99 });
  });

  it("si debes más de lo que vale, lo tuyo es negativo y el porcentaje se queda en 0", () => {
    linked();
    put("home", 500_000, "2026-03-14");
    expect(home()).toMatchObject({ ownedCents: 500_000 - 710_806, ownedPct: 0 });
  });

  it("varias deudas vinculadas se suman; una no vinculada no cuenta", () => {
    linked();
    createLoan(
      db,
      loanInput({
        name: "Reforma",
        conceptPattern: "prestamo 0002",
        statedPending: { on: "2026-10-31", cents: 100_000 },
        securesHome: true,
      }),
      ctx,
    );
    createLoan(
      db,
      loanInput({
        name: "Coche",
        conceptPattern: "prestamo 0003",
        statedPending: { on: "2026-10-31", cents: 50_000 },
      }),
      ctx,
    );
    put("home", 21_500_000, "2026-03-14");
    expect(home()?.loanIds).toHaveLength(2);
    expect(home()).toMatchObject({ linkedPendingCents: 810_806, ownedCents: 21_500_000 - 810_806 });
  });
});
