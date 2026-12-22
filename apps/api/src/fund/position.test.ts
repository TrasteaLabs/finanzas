/**
 * La posición del fondo y el ajuste a mano (encargo 003, P3; H3, H4 y R10) con compras y precios
 * inventados. Todo en memoria.
 *
 * Precios de mentira: 10,0000 € el 2 nov, 11,0000 € el 3 nov y 12,0000 € el 4 nov.
 */
import { balances, valueOf as fundValue, unitsForAmount } from "@finanzas/ledger-engine";
import { Account, JournalEntry } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { loadAccounts, loadEntries, saveAccount, saveEntry } from "../import/ledger";
import { FUND } from "./config";
import { generatePlannedBuys, putRule } from "./plan";
import { fundPosition, previewAdjustment, saveAdjustment } from "./position";
import { ensureFundAccount } from "./setup";

let db: Db;
let n = 0;

beforeEach(() => {
  db = openDb(":memory:");
  n = 0;
  saveAccount(
    db,
    Account.parse({
      id: FUND.cashAccountId,
      name: "MyInvestor cuenta",
      type: "ASSET",
      openingDate: "2025-01-01",
    }),
  );
  ensureFundAccount(db);
});
afterEach(() => db.close());

function price(date: string, navE4: number, source = "YAHOO"): void {
  db.prepare(
    "INSERT INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES (?, ?, ?, ?, ?)",
  ).run(FUND.id, date, navE4, source, "2026-11-12T08:00:00Z");
}

function buy(date: string, cents: number, status = "POSTED"): void {
  n++;
  saveEntry(
    db,
    JournalEntry.parse({
      id: `b${n}`,
      type: "TRANSFER",
      status,
      occurredAt: `${date}T00:00:00Z`,
      settledDate: date,
      description: "FIDELITY MSCI WORLD INDEX P AC",
      splits: [
        { accountId: FUND.cashAccountId, amountCents: -cents },
        { accountId: FUND.accountId, amountCents: cents },
      ],
    }),
  );
}

const ctx = (today: string) => ({
  today,
  now: `${today}T07:00:00.000Z`,
  newId: () => `rule_${n++}`,
});
const fundBalance = () => balances(loadAccounts(db), loadEntries(db)).get(FUND.accountId);

describe("fundPosition", () => {
  it("sin compras ni precio: ceros, sin valor y sin inventar nada", () => {
    expect(fundPosition(db, "2026-11-12")).toEqual({
      fundId: FUND.id,
      isin: FUND.isin,
      name: FUND.name,
      unitsE6: 0,
      plannedUnitsE6: 0,
      contributedCents: 0,
      plannedCents: 0,
      price: null,
      valueCents: null,
      gainCents: null,
      gainBasisPoints: null,
      pendingPriceCount: 0,
      pendingCents: 0,
      lastStatementDate: null,
    });
  });

  it("compras sin ningún precio: lo aportado cuenta, el valor no se inventa", () => {
    buy("2026-11-02", 10_000);
    const p = fundPosition(db, "2026-11-12");
    expect(p).toMatchObject({
      contributedCents: 10_000,
      unitsE6: 0,
      pendingPriceCount: 1,
      price: null,
      valueCents: null,
      gainCents: null,
    });
  });

  it("participaciones con las compras y el precio de cada día; valor y ganancia al último precio", () => {
    buy("2026-11-02", 10_000); // 100 € a 10 € → 10 participaciones
    buy("2026-11-03", 11_000); // 110 € a 11 € → 10 participaciones
    price("2026-11-02", 100_000);
    price("2026-11-03", 110_000);
    price("2026-11-04", 120_000);
    const p = fundPosition(db, "2026-11-12");
    expect(p.unitsE6).toBe(20_000_000);
    expect(p.contributedCents).toBe(21_000);
    expect(p.price).toEqual({ date: "2026-11-04", navE4: 120_000, source: "YAHOO" });
    expect(p.valueCents).toBe(fundValue(20_000_000, 120_000)); // 240 €
    expect(p.valueCents).toBe(24_000);
    expect(p.gainCents).toBe(3_000);
    expect(p.gainBasisPoints).toBe(1_429); // +14,3 %
    expect(p.pendingPriceCount).toBe(0);
  });

  it("pérdida y cero", () => {
    buy("2026-11-02", 10_000);
    price("2026-11-02", 100_000);
    price("2026-11-03", 90_000);
    expect(fundPosition(db, "2026-11-12")).toMatchObject({
      gainCents: -1_000,
      gainBasisPoints: -1_000,
    });
    price("2026-11-04", 100_000);
    expect(fundPosition(db, "2026-11-12")).toMatchObject({ gainCents: 0, gainBasisPoints: 0 });
  });

  it("una compra aún sin precio no se cuenta como pérdida", () => {
    buy("2026-11-02", 10_000);
    buy("2026-11-09", 10_000); // el último precio es del 4: sin precio todavía
    price("2026-11-02", 100_000);
    price("2026-11-04", 110_000);
    const p = fundPosition(db, "2026-11-12");
    expect(p.pendingPriceCount).toBe(1);
    expect(p.contributedCents).toBe(20_000);
    expect(p.valueCents).toBe(11_000);
    expect(p.gainCents).toBe(1_000);
  });

  it("festivo: la compra de un día sin precio usa el del siguiente día con precio", () => {
    buy("2026-11-01", 10_000); // domingo
    price("2026-11-02", 100_000);
    expect(fundPosition(db, "2026-11-12").unitsE6).toBe(unitsForAmount(10_000, 100_000));
  });

  it("solo cuentan los asientos que afectan al saldo", () => {
    buy("2026-11-02", 10_000);
    buy("2026-11-02", 99_999, "PENDING_REVIEW");
    price("2026-11-02", 100_000);
    expect(fundPosition(db, "2026-11-12").contributedCents).toBe(10_000);
  });

  it("aportado 0 con precio: sin porcentaje", () => {
    price("2026-11-02", 100_000);
    expect(fundPosition(db, "2026-11-12")).toMatchObject({
      valueCents: 0,
      gainCents: 0,
      gainBasisPoints: null,
    });
  });

  it("la fuente del precio no cambia el cálculo (FT con 2 decimales vale igual de válida)", () => {
    buy("2026-11-02", 10_000);
    price("2026-11-02", 143_900, "FT");
    expect(fundPosition(db, "2026-11-12").price?.source).toBe("FT");
  });

  it("el último extracto importado de MyInvestor", () => {
    db.prepare(
      `INSERT INTO import_batches (id, account_id, file_name, file_sha256, parser_id, imported_at,
         movement_count, new_count, duplicate_count, ignored_count, first_date, last_date, warnings)
       VALUES ('b1', ?, 'mi.csv', 'x', 'csv-myinvestor', '2026-11-12T08:00:00Z', 0, 0, 0, 0, '2026-10-01', '2026-10-31', '[]')`,
    ).run(FUND.cashAccountId);
    expect(fundPosition(db, "2026-11-12").lastStatementDate).toBe("2026-10-31");
  });
});

describe("previstas en la posición, no en el libro (R10)", () => {
  it("suman participaciones y valor, pero el saldo contable del fondo no cambia", () => {
    buy("2026-11-02", 10_000);
    price("2026-11-02", 100_000);
    price("2026-11-03", 100_000);
    putRule(db, { amountCents: 5_000, weekday: 2 }, ctx("2026-11-03")); // martes: hoy mismo
    expect(fundBalance()).toBe(10_000);
    const before = fundPosition(db, "2026-11-03");
    expect(before).toMatchObject({
      unitsE6: 10_000_000,
      plannedUnitsE6: 5_000_000,
      plannedCents: 5_000,
      contributedCents: 10_000,
      valueCents: 15_000,
      gainCents: 0,
    });
    expect(fundBalance()).toBe(10_000);
    expect((db.prepare("SELECT COUNT(*) AS n FROM journal_entries").get() as { n: number }).n).toBe(
      1,
    );
  });

  it("una prevista sin precio cuenta en plannedCents pero no en el valor ni en la ganancia", () => {
    buy("2026-11-02", 10_000);
    price("2026-11-02", 100_000);
    putRule(db, { amountCents: 5_000, weekday: 2 }, ctx("2026-11-03"));
    const p = fundPosition(db, "2026-11-03");
    expect(p.plannedCents).toBe(5_000);
    expect(p.plannedUnitsE6).toBe(0);
    expect(p.valueCents).toBe(10_000);
    expect(p.gainCents).toBe(0);
  });

  it("las previstas ya confirmadas o perdidas dejan de sumar", () => {
    buy("2026-11-02", 10_000);
    price("2026-11-02", 100_000);
    putRule(db, { amountCents: 5_000, weekday: 1 }, ctx("2026-11-02"));
    generatePlannedBuys(db, "2026-11-09");
    db.prepare("UPDATE fund_planned_buys SET status = 'CONFIRMED'").run();
    expect(fundPosition(db, "2026-11-09").plannedCents).toBe(0);
  });

  it("una prevista con fecha de mañana aún no toca", () => {
    putRule(db, { amountCents: 5_000, weekday: 1 }, ctx("2026-11-02"));
    expect(fundPosition(db, "2026-11-01").plannedCents).toBe(0);
  });
});

describe("ajuste a mano (H4)", () => {
  beforeEach(() => {
    buy("2026-11-02", 10_000);
    buy("2026-11-03", 11_000);
    price("2026-11-02", 100_000);
    price("2026-11-03", 110_000);
    price("2026-11-04", 120_000);
  });

  it("enseña la diferencia: la app calculaba X, tú dices Y", () => {
    expect(
      previewAdjustment(db, { asOf: "2026-11-03", unitsE6: 19_500_000 }, "2026-11-12"),
    ).toEqual({
      asOf: "2026-11-03",
      computedUnitsE6: 20_000_000,
      unitsE6: 19_500_000,
      diffUnitsE6: -500_000,
    });
    // La vista previa no guarda nada.
    expect(
      (db.prepare("SELECT COUNT(*) AS n FROM fund_unit_adjustments").get() as { n: number }).n,
    ).toBe(0);
  });

  it("a una fecha anterior, solo cuentan las compras hasta ella", () => {
    expect(
      previewAdjustment(db, { asOf: "2026-11-02", unitsE6: 10_000_000 }, "2026-11-12"),
    ).toMatchObject({
      computedUnitsE6: 10_000_000,
      diffUnitsE6: 0,
    });
  });

  it("guardado, la posición parte de lo escrito y suma cada aportación posterior", () => {
    const saved = saveAdjustment(
      db,
      { asOf: "2026-11-03", unitsE6: 19_500_000 },
      { today: "2026-11-12", now: "2026-11-12T08:00:00Z", id: "adj1" },
    );
    expect(saved.diffUnitsE6).toBe(-500_000);
    expect(fundPosition(db, "2026-11-12").unitsE6).toBe(19_500_000);
    buy("2026-11-04", 12_000); // 120 € a 12 € → 10 participaciones más
    expect(fundPosition(db, "2026-11-12").unitsE6).toBe(29_500_000);
    // El ajuste guarda lo que calculaba la app en ese momento.
    expect(
      db.prepare("SELECT units_e6, computed_units_e6 FROM fund_unit_adjustments").get(),
    ).toEqual({ units_e6: 19_500_000, computed_units_e6: 20_000_000 });
  });

  it("un segundo ajuste se calcula sobre el primero y manda el más reciente", () => {
    saveAdjustment(
      db,
      { asOf: "2026-11-03", unitsE6: 19_500_000 },
      { today: "2026-11-12", now: "2026-11-12T08:00:00Z", id: "adj1" },
    );
    buy("2026-11-04", 12_000);
    expect(
      previewAdjustment(db, { asOf: "2026-11-04", unitsE6: 30_000_000 }, "2026-11-12"),
    ).toMatchObject({
      computedUnitsE6: 29_500_000,
      diffUnitsE6: 500_000,
    });
    saveAdjustment(
      db,
      { asOf: "2026-11-04", unitsE6: 30_000_000 },
      { today: "2026-11-12", now: "2026-11-12T09:00:00Z", id: "adj2" },
    );
    expect(fundPosition(db, "2026-11-12").unitsE6).toBe(30_000_000);
  });

  it("la fecha del ajuste no puede ser futura", () => {
    expect(() => previewAdjustment(db, { asOf: "2026-11-13", unitsE6: 1 }, "2026-11-12")).toThrow(
      /no puede ser futura/,
    );
  });

  it("sin el fondo dado de alta no se guarda ningún ajuste", () => {
    db.exec("PRAGMA foreign_keys = OFF");
    db.prepare("DELETE FROM funds").run();
    expect(() =>
      saveAdjustment(
        db,
        { asOf: "2026-11-03", unitsE6: 1 },
        { today: "2026-11-12", now: "2026-11-12T08:00:00Z", id: "adj1" },
      ),
    ).toThrow(/no está dado de alta/);
  });

  const save = (input: { asOf: string; unitsE6: number; investedCents?: number }, id = "adj1") =>
    saveAdjustment(db, input, {
      today: "2026-11-12",
      now: `2026-11-12T08:00:0${id.slice(-1)}Z`,
      id,
    });

  it("H4b: la vista previa enseña la diferencia de aportado, además de la de participaciones", () => {
    expect(
      previewAdjustment(
        db,
        { asOf: "2026-11-03", unitsE6: 19_500_000, investedCents: 25_000 },
        "2026-11-12",
      ),
    ).toEqual({
      asOf: "2026-11-03",
      computedUnitsE6: 20_000_000,
      unitsE6: 19_500_000,
      diffUnitsE6: -500_000,
      computedContributedCents: 21_000,
      investedCents: 25_000,
      diffInvestedCents: 4_000,
    });
  });

  it("H4b: sin lo invertido, la vista previa y la posición son las de siempre", () => {
    const preview = previewAdjustment(db, { asOf: "2026-11-03", unitsE6: 1 }, "2026-11-12");
    expect(Object.keys(preview).sort()).toEqual(
      ["asOf", "computedUnitsE6", "diffUnitsE6", "unitsE6"].sort(),
    );
    save({ asOf: "2026-11-03", unitsE6: 19_500_000 });
    expect(fundPosition(db, "2026-11-12").contributedCents).toBe(21_000);
  });

  it("H4b: aportado = lo invertido del ajuste + las compras con día de valor posterior", () => {
    save({ asOf: "2026-11-03", unitsE6: 19_500_000, investedCents: 25_000 });
    expect(fundPosition(db, "2026-11-12").contributedCents).toBe(25_000);
    buy("2026-11-04", 12_000); // posterior: suma
    const p = fundPosition(db, "2026-11-12");
    expect(p.contributedCents).toBe(37_000);
    expect(p.unitsE6).toBe(29_500_000);
    // Una compra del mismo día del ajuste ya está en lo invertido: no se suma dos veces.
    buy("2026-11-03", 500);
    expect(fundPosition(db, "2026-11-12").contributedCents).toBe(37_000);
  });

  it("H4b: la ganancia se mide contra lo invertido real", () => {
    save({ asOf: "2026-11-04", unitsE6: 20_000_000, investedCents: 23_000 });
    const p = fundPosition(db, "2026-11-12");
    expect(p.valueCents).toBe(24_000);
    expect(p.contributedCents).toBe(23_000);
    expect(p.gainCents).toBe(1_000);
    expect(p.gainBasisPoints).toBe(435); // +4,3 %
  });

  it("H4b: lo invertido puede ser 0 y entonces no hay porcentaje", () => {
    save({ asOf: "2026-11-04", unitsE6: 20_000_000, investedCents: 0 });
    const p = fundPosition(db, "2026-11-12");
    expect(p.contributedCents).toBe(0);
    expect(p.gainBasisPoints).toBeNull();
  });

  it("H4b: manda el último ajuste; si no trae lo invertido, se vuelve al saldo del libro", () => {
    save({ asOf: "2026-11-03", unitsE6: 19_500_000, investedCents: 25_000 }, "adj1");
    save({ asOf: "2026-11-04", unitsE6: 20_000_000 }, "adj2");
    expect(fundPosition(db, "2026-11-12").contributedCents).toBe(21_000);
  });

  it("H4b: una compra posterior sin precio sigue sin contar como pérdida", () => {
    save({ asOf: "2026-11-04", unitsE6: 20_000_000, investedCents: 23_000 });
    buy("2026-11-09", 10_000); // el último precio es del 4
    const p = fundPosition(db, "2026-11-12");
    expect(p.contributedCents).toBe(33_000);
    expect(p.pendingPriceCount).toBe(1);
    expect(p.gainCents).toBe(1_000);
  });

  it("H4b: se guarda lo invertido y el libro no cambia: ni asientos ni saldos", () => {
    const entries = () =>
      (db.prepare("SELECT COUNT(*) AS n FROM journal_entries").get() as { n: number }).n;
    const cash = () => balances(loadAccounts(db), loadEntries(db)).get(FUND.cashAccountId);
    const before = { fund: fundBalance(), cash: cash(), entries: entries() };
    save({ asOf: "2026-11-03", unitsE6: 19_500_000, investedCents: 99_999 });
    expect(db.prepare("SELECT invested_cents FROM fund_unit_adjustments").get()).toEqual({
      invested_cents: 99_999,
    });
    expect({ fund: fundBalance(), cash: cash(), entries: entries() }).toEqual(before);
  });

  it("el saldo contable no cambia por el ajuste", () => {
    const before = fundBalance();
    saveAdjustment(
      db,
      { asOf: "2026-11-03", unitsE6: 1 },
      { today: "2026-11-12", now: "2026-11-12T08:00:00Z", id: "adj1" },
    );
    expect(fundBalance()).toBe(before);
  });
});
