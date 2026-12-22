/**
 * Los cierres con la misma vara que hoy (encargo 022, C1, C2, C4 y C8): el fondo al precio de esa
 * fecha, los PIAS y la vivienda a su valor de entonces, y sin dato si no lo hay. Cifras inventadas.
 */
import { Account, JournalEntry } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { FUND } from "../fund/config";
import { putRule } from "../fund/plan";
import { saveAdjustment } from "../fund/position";
import { ensureFundAccount } from "../fund/setup";
import { saveAccount, saveEntry } from "../import/ledger";
import { createLoan } from "../loans/create";
import { addBank, BANK, counter, loanInput, NOW, TODAY } from "../loans/test-support";
import { monthlyCloses } from "../panel/history";
import { buildPanel } from "../panel/panel";
import { putAppSettings } from "../plan/settings";
import { netWorth } from "./net-worth";
import { totalNow } from "./total";
import { PIAS_ACCOUNT_ID, putValuation } from "./valuations";

const CLOSE = "2026-10-31";
let db: Db;
let newId: () => string;

beforeEach(() => {
  db = openDb(":memory:");
  newId = counter("c");
  addBank(db);
});
afterEach(() => db.close());

const put = (target: string, valueCents: number, asOf: string) =>
  putValuation(db, { target, valueCents, asOf }, { today: TODAY, now: NOW, newId });
const october = () => monthlyCloses(db, TODAY, 2).find((c) => c.date === CLOSE);
const total = () => totalNow(db, TODAY);

function price(date: string, navE4: number): void {
  db.prepare(
    "INSERT INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES (?, ?, ?, 'YAHOO', ?)",
  ).run(FUND.id, date, navE4, NOW);
}

function move(date: string, cents: number, to: string, from: string): void {
  const id = newId();
  saveEntry(
    db,
    JournalEntry.parse({
      id,
      type: "TRANSFER",
      status: "POSTED",
      occurredAt: `${date}T00:00:00Z`,
      settledDate: date,
      description: "Aportación",
      splits: [
        { accountId: from, amountCents: -cents },
        { accountId: to, amountCents: cents },
      ],
    }),
  );
}

function fund(): void {
  saveAccount(
    db,
    Account.parse({
      id: FUND.cashAccountId,
      name: "Cuenta del fondo",
      type: "ASSET",
      openingBalanceCents: 100_000,
      openingDate: "2025-01-01",
    }),
  );
  ensureFundAccount(db);
}
const buy = (date: string, cents: number) => move(date, cents, FUND.accountId, FUND.cashAccountId);

describe("una cuenta dada de alta después del cierre", () => {
  const open = (openingBalanceCents: number) =>
    saveAccount(
      db,
      Account.parse({
        id: "otra",
        name: "Otra cuenta",
        type: "ASSET",
        openingBalanceCents,
        openingDate: "2026-11-01",
      }),
    );

  it("con dinero dentro, a ese cierre le falta: no se compara, ni el saldo ni el neto", () => {
    open(250_000);
    expect(total()).toBe(750_000);
    expect(october()).toMatchObject({ closeCents: 500_000, incomplete: true });
    expect(buildPanel(db, NOW).balance).toMatchObject({
      previousCloseCents: null,
      previousCloseDate: CLOSE,
    });
    expect(netWorth(db, TODAY, NOW)).toMatchObject({
      previousNetCents: null,
      previousNetDate: CLOSE,
    });
  });

  it("vacía, es nueva de verdad: el cierre está entero", () => {
    open(0);
    expect(october()).toEqual({ month: "2026-10", date: CLOSE, closeCents: 500_000 });
    expect(buildPanel(db, NOW).balance.previousCloseCents).toBe(500_000);
  });
});

describe("el fondo, al precio de cada cierre", () => {
  beforeEach(fund);

  it("sin compras ni precio, el cierre y hoy son el mismo dinero", () => {
    expect(october()).toEqual({ month: "2026-10", date: CLOSE, closeCents: 600_000 });
    expect(total()).toBe(600_000);
  });

  it("solo sube lo que subió el precio desde el cierre, no toda la ganancia", () => {
    price("2026-01-15", 100_000);
    price("2026-10-30", 150_000);
    price("2026-11-02", 160_000);
    buy("2026-01-15", 10_000);
    // 10 participaciones: 150 € al cierre y 160 € hoy. Por lo aportado eran 100 €.
    expect(october()?.closeCents).toBe(500_000 + 90_000 + 15_000);
    expect(total()).toBe(500_000 + 90_000 + 16_000);
    expect(october()).not.toHaveProperty("atCost");
  });

  it("sin precio de esos días no se inventa: va por lo aportado y lo dice", () => {
    price("2026-01-15", 100_000);
    price("2026-11-02", 160_000);
    buy("2026-01-15", 10_000);
    expect(october()).toEqual({
      month: "2026-10",
      date: CLOSE,
      closeCents: 600_000,
      atCost: true,
    });
    const { balance } = buildPanel(db, NOW);
    expect(balance).toMatchObject({ previousCloseCents: null, previousCloseDate: CLOSE });
    expect(netWorth(db, TODAY, NOW)).toMatchObject({
      previousNetCents: null,
      previousNetDate: CLOSE,
    });
  });

  it("si el último precio que hay es viejo, sirve: es el mismo que se usa hoy", () => {
    price("2026-08-03", 200_000);
    buy("2026-08-03", 10_000);
    expect(october()?.closeCents).toBe(total());
    expect(october()).not.toHaveProperty("atCost");
  });

  it("sin ningún precio, hoy también cuenta lo aportado: se puede comparar", () => {
    buy("2026-10-01", 10_000);
    buy("2026-11-02", 5_000);
    expect(october()?.closeCents).toBe(600_000);
    expect(total()).toBe(600_000);
    expect(october()).not.toHaveProperty("atCost");
  });

  it("una compra de después del cierre no cuenta en él", () => {
    price("2026-10-30", 100_000);
    price("2026-11-02", 200_000);
    buy("2026-10-30", 10_000);
    buy("2026-11-02", 10_000);
    expect(october()?.closeCents).toBe(600_000);
    expect(total()).toBe(500_000 + 80_000 + 20_000 + 10_000);
  });

  it("con las participaciones puestas a mano después, el cierre parte de ellas", () => {
    price("2026-10-30", 100_000);
    price("2026-11-02", 100_000);
    buy("2026-11-02", 10_000);
    // 50 participaciones hoy; una compra de 10 se hizo ya en noviembre: al cierre había 40.
    saveAdjustment(
      db,
      { asOf: "2026-11-02", unitsE6: 50_000_000 },
      { today: TODAY, now: NOW, id: "a1" },
    );
    expect(october()?.closeCents).toBe(500_000 + 100_000 + 40_000);
    expect(total()).toBe(500_000 + 90_000 + 50_000);
  });

  it("con lo invertido puesto a mano y sin precios, el cierre resta lo de después", () => {
    buy("2026-11-02", 10_000);
    saveAdjustment(
      db,
      { asOf: "2026-11-02", unitsE6: 50_000_000, investedCents: 70_000 },
      { today: TODAY, now: NOW, id: "a1" },
    );
    expect(october()?.closeCents).toBe(500_000 + 100_000 + 60_000);
    expect(total()).toBe(500_000 + 90_000 + 70_000);
  });

  it("lo previsto antes del cierre no cambia el total: sale de la cuenta y entra en el fondo", () => {
    price("2026-10-27", 100_000);
    price("2026-11-02", 100_000);
    putRule(
      db,
      { amountCents: 5_000, weekday: 3 },
      { today: "2026-10-28", now: "2026-10-28T07:00:00.000Z", newId },
    );
    db.exec(
      `INSERT OR IGNORE INTO fund_planned_buys (id, rule_id, due_date, amount_cents, status)
       SELECT 'p1', id, '2026-10-28', 5000, 'PLANNED' FROM fund_contribution_rules`,
    );
    expect(october()?.closeCents).toBe(600_000);
    expect(total()).toBe(600_000);
  });
});

describe("los PIAS, a su valor de cada cierre", () => {
  beforeEach(() => {
    saveAccount(
      db,
      Account.parse({
        id: PIAS_ACCOUNT_ID,
        name: "PIAS",
        type: "ASSET",
        openingBalanceCents: 50_000,
        openingDate: "2026-01-05",
      }),
    );
  });

  it("sin valor puesto nunca, su saldo en los dos lados", () => {
    expect(october()?.closeCents).toBe(550_000);
    expect(total()).toBe(550_000);
  });

  it("el valor de entonces más lo aportado hasta el cierre", () => {
    put(`account:${PIAS_ACCOUNT_ID}`, 60_000, "2026-10-10");
    move("2026-10-20", 1_000, PIAS_ACCOUNT_ID, BANK);
    move("2026-11-02", 2_000, PIAS_ACCOUNT_ID, BANK);
    expect(october()?.closeCents).toBe(499_000 + 61_000);
    expect(total()).toBe(497_000 + 63_000);
  });

  it("si solo hay un valor de después, no se inventa el de antes", () => {
    put(`account:${PIAS_ACCOUNT_ID}`, 60_000, "2026-11-01");
    expect(october()).toMatchObject({ closeCents: 550_000, atCost: true });
    expect(buildPanel(db, NOW).balance.previousCloseCents).toBeNull();
  });

  it("un valor ya viejo al cierre no vale si después se puso otro", () => {
    put(`account:${PIAS_ACCOUNT_ID}`, 60_000, "2026-08-01");
    expect(october()).not.toHaveProperty("atCost");
    put(`account:${PIAS_ACCOUNT_ID}`, 90_000, "2026-11-01");
    expect(october()?.atCost).toBe(true);
  });
});

describe("el neto del cierre", () => {
  const prev = () => netWorth(db, TODAY, NOW).previousNetCents;

  it("una vivienda que estrena valor no aparece como subida: sin dato", () => {
    put("home", 20_000_000, "2026-11-01");
    expect(prev()).toBeNull();
    put("home", 19_000_000, "2026-10-01");
    expect(prev()).toBe(500_000 + 19_000_000);
  });

  it("un saldo del préstamo corregido después del cierre lo deja sin dato", () => {
    createLoan(db, loanInput({ statedPending: { on: "2026-11-02", cents: 500_000 } }), {
      today: TODAY,
      now: NOW,
      newId,
    });
    expect(prev()).toBeNull();
  });

  it("el último punto de la línea es el saldo total, y el neto dice la misma fecha", () => {
    fund();
    price("2026-01-15", 100_000);
    price("2026-11-02", 160_000);
    buy("2026-01-15", 10_000);
    put("home", 20_000_000, "2026-10-01");
    const panel = buildPanel(db, NOW);
    expect(panel.history.at(-1)?.closeCents).toBe(panel.balance.totalCents);
    expect(panel.netWorth?.previousNetDate).toBe(panel.balance.previousCloseDate);
  });
});

describe("tu parte de la vivienda", () => {
  const ctx = () => ({ today: TODAY, now: NOW, newId });
  const mortgage = (sharePct: number) =>
    createLoan(
      db,
      loanInput({
        securesHome: true,
        sharePct,
        ...(sharePct < 100
          ? { compensationPattern: "prestamo obra", compensationName: "Marta" }
          : {}),
        statedPending: { on: CLOSE, cents: 6_000_00 },
      }),
      ctx(),
    );
  const home = () => netWorth(db, TODAY, NOW).assets.find((a) => a.kind === "HOME");

  it("sin decirla, la del préstamo; sin préstamo, entera", () => {
    put("home", 20_000_001, "2026-10-01");
    expect(home()).toMatchObject({ valueCents: 20_000_001, sharePct: 100 });
    mortgage(50);
    const w = netWorth(db, TODAY, NOW);
    expect(home()).toMatchObject({
      valueCents: 10_000_001,
      fullValueCents: 20_000_001,
      sharePct: 50,
      ownedCents: 10_000_001 - 3_000_00,
    });
    expect(w.assetsCents).toBe(500_000 + 10_000_001);
    expect(w.netCents).toBe(500_000 + 10_000_001 - 3_000_00);
    // Sin cambios desde el cierre, el neto es el mismo: la parte se aplica en los dos lados.
    expect(w.previousNetCents).toBe(w.netCents);
  });

  it("dicha a mano manda, y guardar otro ajuste no la borra", () => {
    put("home", 20_000_000, "2026-10-01");
    mortgage(50);
    putAppSettings(db, { homeSharePct: 25 }, NOW);
    putAppSettings(db, { monthStart: "DAY_1" }, NOW);
    expect(home()).toMatchObject({ valueCents: 5_000_000, sharePct: 25 });
    putAppSettings(db, { homeSharePct: null }, NOW);
    expect(home()).toMatchObject({ sharePct: 50 });
  });
});
