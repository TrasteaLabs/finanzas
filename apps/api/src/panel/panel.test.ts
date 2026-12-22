/** `buildPanel` / `GET /api/panel` (encargo 002, H1, H2, H7) con un libro inventado de 12 meses. */
import { Account, JournalEntry } from "@finanzas/schema";
import { AccountsResponse, PanelResponse } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runAlerts } from "../alerts/compute";
import { acceptProposal } from "../bills/actions";
import { loadContext, proposalsOf } from "../bills/month";
import { movement, openBillsDb, seedLedger } from "../bills/test-support";
import { type Db, openDb } from "../db/db";
import { FUND } from "../fund/config";
import { putRule } from "../fund/plan";
import { ensureFundAccount } from "../fund/setup";
import { saveAccount, saveEntry } from "../import/ledger";
import { type Manifest, parseManifest } from "../import/manifest";
import { createLoan } from "../loans/create";
import { loanDetail } from "../loans/detail";
import { classifyLoanMovements } from "../loans/payments";
import { addBank, addMovement, counter, loanInput } from "../loans/test-support";
import { putAppSettings } from "../plan/settings";
import { apiClient, myInvestorCsv } from "../server/test-support";
import { accountsWithTotal } from "../worth/total";
import { buildPanel } from "./panel";

const NOW = "2026-11-07T06:02:00.000Z"; // 07:02 en Madrid
const BILLS_NOW = "2026-11-15T08:00:00.000Z";

const manifest: Manifest = parseManifest(
  JSON.stringify({
    version: 1,
    accounts: [
      ["a", "2025-11-01", 100000],
      ["b", "2026-08-03", 50000],
    ].map(([id, openingDate, openingBalanceCents]) => ({
      id,
      name: `Cuenta ${id}`,
      openingDate,
      openingBalanceCents,
      openingSource: { kind: "independent", note: "prueba" },
      files: [`${id}.csv`],
    })),
  }),
);

/** Cada mes: nómina el 1, súper el 5, farmacia el 15 y cine el 25, sin pasar de `until`. */
function book(from: string, until: string): Uint8Array {
  const rows: Array<[string, string, string]> = [];
  const pattern: Array<[string, string, string]> = [
    ["01", "NOMINA EMPRESA", "2000,00"],
    ["05", "MERCADONA", "-300,00"],
    ["15", "FARMACIA", "-40,00"],
    ["25", "CINE", "-60,00"],
  ];
  for (let [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))]; ; ) {
    const mm = String(m).padStart(2, "0");
    if (`${y}-${mm}-01` > until) break;
    for (const [day, text, amount] of pattern) {
      if (`${y}-${mm}-${day}` <= until) rows.push([`${day}/${mm}/${y}`, text, amount]);
    }
    [y, m] = m === 12 ? [y + 1, 1] : [y, m + 1];
  }
  return myInvestorCsv(rows);
}

const RULES: Array<[string, string]> = [
  ["NOMINA", "nomina"],
  ["MERCADONA", "supermercado"],
  ["FARMACIA", "salud"],
  ["CINE", "ocio-viajes"],
];

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

async function load(now = NOW, until = "2026-11-07") {
  const api = apiClient(db, manifest, () => now);
  for (const [value, categoryId] of RULES) {
    const r = await api.post("/api/rules", {
      match: { field: "description", operator: "CONTAINS", value },
      action: { categoryId },
    });
    expect(r.status).toBe(201);
  }
  expect((await api.upload("a.csv", book("2025-11", until))).status).toBe(200);
  expect((await api.upload("b.csv", book("2026-08", until))).status).toBe(200);
  return api;
}

describe("GET /api/panel", () => {
  it("valida con PanelResponse; el saldo total es la suma de GET /api/accounts", async () => {
    const api = await load();
    const res = await api.get("/api/panel");
    expect(res.status).toBe(200);
    const panel = PanelResponse.parse(res.body);
    const { accounts } = AccountsResponse.parse((await api.get("/api/accounts")).body);
    expect(panel.balance.totalCents).toBe(accounts.reduce((n, a) => n + a.balanceCents, 0));
    expect(panel.accounts.map((a) => a.balanceCents)).toEqual(accounts.map((a) => a.balanceCents));
    expect(panel.history.at(-1)).toEqual({
      month: "2026-11",
      date: "2026-11-07",
      closeCents: panel.balance.totalCents,
    });
  });

  it("hoy, el mes y el cierre del 31 oct", async () => {
    await load();
    const panel = buildPanel(db, NOW, manifest);
    expect(panel.today).toBe("2026-11-07");
    expect(panel.month).toBe("2026-11");
    const oct = panel.history.find((h) => h.month === "2026-10");
    expect(panel.balance.previousCloseDate).toBe("2026-10-31");
    expect(panel.balance.previousCloseCents).toBe(oct?.closeCents);
    expect(panel.history).toHaveLength(12);
    expect(panel.history[0]?.month).toBe("2025-12");
  });

  it("ingresos, gastos y grupos del mes, con su media de 3 meses", async () => {
    await load();
    const panel = buildPanel(db, NOW, manifest);
    // Del 1 al 7 nov: dos nóminas (una por cuenta) y dos súper.
    expect(panel.incomeExpense).toEqual({
      incomeCents: 400000,
      expenseCents: 60000,
      previous: { month: "2026-10", incomeCents: 400000, expenseCents: 80000 },
    });
    const comida = panel.groups.find((g) => g.categoryId === "comida");
    expect(comida).toMatchObject({
      name: "Comida",
      icon: null,
      totalCents: 60000,
      averagePrevious3Cents: 60000,
      isNew: false,
    });
    expect(comida?.details).toEqual([
      {
        categoryId: "supermercado",
        name: "Supermercado",
        totalCents: 60000,
        averagePrevious3Cents: 60000,
      },
    ]);
    // Ocio y Salud no tienen gasto aún este mes, pero sí media: salen después, la mayor primero.
    expect(panel.groups.map((g) => g.categoryId)).toEqual(["comida", "ocio-viajes", "salud"]);
    expect(panel.groups.every((g) => g.categoryId !== "nomina")).toBe(true);
  });

  it("los 5 movimientos más recientes, la cola vacía y las inversiones vacías (H7)", async () => {
    await load();
    const panel = buildPanel(db, NOW, manifest);
    expect(panel.recent).toHaveLength(5);
    expect(panel.recent[0]?.effectiveDate).toBe("2026-11-05");
    expect(panel.reviewPendingCount).toBe(0);
    expect(panel.investments).toBeNull();
    expect(panel.balance.excludesInvestments).toBe(true);
    expect(panel.balance.investmentsPriceDate).toBeNull();
  });

  it("cuentas con su origen y la hora de lo último que llegó", async () => {
    await load();
    const panel = buildPanel(db, NOW, manifest);
    expect(panel.accounts).toEqual([
      expect.objectContaining({ accountId: "a", source: "FILE", updatedAt: NOW }),
      expect.objectContaining({ accountId: "b", source: "FILE", updatedAt: NOW }),
    ]);
  });

  it("una cuenta del manifiesto sin importar sale a mano, sin hora", () => {
    const panel = buildPanel(db, NOW, manifest);
    expect(panel.accounts.map((a) => [a.accountId, a.source, a.updatedAt])).toEqual([
      ["a", "MANUAL", null],
      ["b", "MANUAL", null],
    ]);
    expect(panel.history).toEqual([]);
    expect(panel.balance.previousCloseCents).toBeNull();
    expect(panel.dataAsOf).toBeNull();
    expect(panel.recent).toEqual([]);
  });

  it("una cuenta del manifiesto sin importar suma igual en el total, en «hoy» y en los cierres desde su apertura", async () => {
    const api = apiClient(db, manifest, () => NOW);
    expect((await api.upload("a.csv", book("2025-11", "2026-11-07"))).status).toBe(200);
    const panel = buildPanel(db, NOW, manifest);
    const { accounts } = AccountsResponse.parse((await api.get("/api/accounts")).body);
    expect(accounts.find((a) => a.id === "b")?.imported).toBe(false);
    expect(panel.balance.totalCents).toBe(accounts.reduce((n, a) => n + a.balanceCents, 0));
    expect(panel.history.at(-1)?.closeCents).toBe(panel.balance.totalCents);
    const aug = panel.history.find((h) => h.month === "2026-08");
    const jul = panel.history.find((h) => h.month === "2026-07");
    // b (50.000 de apertura el 3 ago) entra en el cierre de agosto y no en el de julio.
    const withoutB = buildPanel(
      db,
      NOW,
      parseManifest(
        JSON.stringify({
          version: 1,
          accounts: [
            {
              id: "a",
              name: "Cuenta a",
              openingDate: "2025-11-01",
              openingBalanceCents: 100000,
              openingSource: { kind: "independent", note: "prueba" },
              files: ["a.csv"],
            },
          ],
        }),
      ),
    );
    const augWithout = withoutB.history.find((h) => h.month === "2026-08");
    const julWithout = withoutB.history.find((h) => h.month === "2026-07");
    expect((aug?.closeCents ?? 0) - (augWithout?.closeCents ?? 0)).toBe(50000);
    expect(jul?.closeCents).toBe(julWithout?.closeCents);
    expect(panel.balance.previousCloseCents).toBe(
      panel.history.find((h) => h.month === "2026-10")?.closeCents,
    );
  });

  it("dataAsOf es la sincronización OK o la importación más reciente", async () => {
    await load("2026-11-06T20:00:00.000Z");
    expect(buildPanel(db, NOW, manifest).dataAsOf).toBe("2026-11-06T20:00:00.000Z");
    const run = db.prepare(
      `INSERT INTO bank_sync_runs (id, triggered_by, started_at, finished_at, result)
       VALUES (?, 'SCHEDULED', ?, ?, ?)`,
    );
    run.run("r1", "2026-11-07T06:00:00.000Z", "2026-11-07T06:01:30.000Z", "OK");
    run.run("r2", "2026-11-07T06:05:00.000Z", "2026-11-07T06:06:00.000Z", "ERROR");
    expect(buildPanel(db, NOW, manifest).dataAsOf).toBe("2026-11-07T06:01:30.000Z");
  });

  it("a las 23:30 UTC del 31 oct ya es 1 nov en Madrid; el día 1 sin gastos", async () => {
    const now = "2026-10-31T23:30:00.000Z";
    await load(now, "2026-10-31");
    const panel = buildPanel(db, now, manifest);
    expect(panel.today).toBe("2026-11-01");
    expect(panel.incomeExpense.expenseCents).toBe(0);
    expect(panel.incomeExpense.incomeCents).toBe(0);
    expect(panel.groups.every((g) => g.totalCents === 0)).toBe(true);
    expect(panel.balance.previousCloseCents).toBe(panel.balance.totalCents);
  });

  it("lo apuntado a un grupo sin detalle sale como «(sin detalle)»; sin categoría, también", async () => {
    const api = await load();
    await api.post("/api/rules", {
      match: { field: "description", operator: "CONTAINS", value: "TAPAS" },
      action: { categoryId: "comida" },
    });
    expect(
      (
        await api.upload(
          "a.csv",
          myInvestorCsv([
            ["03/11/2026", "TAPAS BAR", "-25,00"],
            ["04/11/2026", "ALGO RARO", "-10,00"],
          ]),
        )
      ).status,
    ).toBe(200);
    const panel = buildPanel(db, NOW, manifest);
    const comida = panel.groups.find((g) => g.categoryId === "comida");
    expect(comida?.totalCents).toBe(62500);
    expect(comida?.details.at(-1)).toEqual({
      categoryId: "comida",
      name: "Comida (sin detalle)",
      totalCents: 2500,
      averagePrevious3Cents: null,
    });
    const none = panel.groups.find((g) => g.categoryId === null);
    expect(none).toMatchObject({ name: "Sin categoría", totalCents: 1000, isNew: true });
    expect(panel.reviewPendingCount).toBe(1);
  });

  it("tarda menos de 200 ms con 12 meses", async () => {
    await load();
    buildPanel(db, NOW, manifest);
    const start = performance.now();
    buildPanel(db, NOW, manifest);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe("la frase del mes (encargo 013): fuera del contrato y de la respuesta", () => {
  it("el contrato nuevo, PanelResponse, ya no lleva sentence", () => {
    expect(Object.keys(PanelResponse.shape)).not.toContain("sentence");
    expect(Object.keys(buildPanel(db, NOW, manifest))).not.toContain("sentence");
  });

  it("/api/panel ya no manda la sentence de relleno (el móvil tiene la app del 013)", async () => {
    const api = await load();
    const res = await api.get("/api/panel");
    expect(Object.keys(res.body as Record<string, unknown>)).not.toContain("sentence");
    expect(PanelResponse.safeParse(res.body).success).toBe(true);
  });

  it("abrir el panel nunca llama a la IA", async () => {
    const api = await load();
    await api.get("/api/panel");
    await api.get("/api/panel");
    buildPanel(db, NOW, manifest);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ai_usage").get()).toEqual({ n: 0 });
  });
});

// Encargo 003, P4 (H7, H8): la tarjeta «Inversiones» y el saldo total con el fondo. Libro inventado:
// la cuenta de MyInvestor con 2.000 €, una compra de 1.000 € el 5 oct (precio 10,0000 €: 100
// participaciones) y el fondo a 10,8000 € el 5 nov.
describe("inversiones en el panel (003, P4)", () => {
  const OTHERS = 150000; // a y b sin importar: 1.000 € y 500 €
  let n = 0;

  function fundBook(opts: { price?: number | null; extract?: string | null } = {}) {
    const { price = 108_000, extract = "2026-11-01" } = opts;
    saveAccount(
      db,
      Account.parse({
        id: FUND.cashAccountId,
        name: "MyInvestor cuenta",
        type: "ASSET",
        openingDate: "2025-01-01",
        openingBalanceCents: 200000,
      }),
    );
    ensureFundAccount(db);
    saveEntry(
      db,
      JournalEntry.parse({
        id: "compra",
        type: "TRANSFER",
        status: "POSTED",
        occurredAt: "2026-10-05T00:00:00Z",
        settledDate: "2026-10-05",
        description: "FIDELITY MSCI WORLD INDEX P AC",
        splits: [
          { accountId: FUND.cashAccountId, amountCents: -100000 },
          { accountId: FUND.accountId, amountCents: 100000 },
        ],
      }),
    );
    const addPrice = (date: string, navE4: number) =>
      db
        .prepare(
          "INSERT INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES (?, ?, ?, 'YAHOO', ?)",
        )
        .run(FUND.id, date, navE4, "2026-11-06T08:00:00Z");
    addPrice("2026-10-05", 100_000);
    if (price !== null) addPrice("2026-11-05", price);
    if (extract !== null) {
      n++;
      db.prepare(
        `INSERT INTO import_batches (id, account_id, file_name, file_sha256, parser_id, imported_at,
           movement_count, new_count, duplicate_count, ignored_count, first_date, last_date, warnings)
         VALUES (?, ?, 'mi.csv', ?, 'csv-myinvestor', '2026-11-02T08:00:00Z', 0, 0, 0, 0, '2025-01-01', ?, '[]')`,
      ).run(`ib${n}`, FUND.cashAccountId, `x${n}`, extract);
    }
  }

  it("con el fondo a precio: valor, aportado y ganancia; el saldo lo cuenta a precio, con su fecha", () => {
    fundBook();
    const panel = PanelResponse.parse(buildPanel(db, NOW, manifest));
    expect(panel.investments).toMatchObject({
      unitsE6: 100_000_000,
      contributedCents: 100000,
      valueCents: 108000,
      gainCents: 8000,
      gainBasisPoints: 800,
      price: { date: "2026-11-05", navE4: 108_000 },
      pendingPriceCount: 0,
      plannedCount: 0,
      statementStale: false,
      lastStatementDate: "2026-11-01",
    });
    expect(panel.balance.excludesInvestments).toBe(false);
    expect(panel.balance.investmentsPriceDate).toBe("2026-11-05");
    // cuenta (2.000 − 1.000) + fondo a precio + las otras dos
    expect(panel.balance.totalCents).toBe(100000 + 108000 + OTHERS);
    const fund = panel.accounts.find((a) => a.accountId === FUND.accountId);
    expect(fund).toMatchObject({ balanceCents: 100000, marketValueCents: 108000 });
  });

  it("sin precio no pone 0 €: valor y fecha vacíos, y el fondo cuenta a lo aportado", () => {
    fundBook();
    db.exec("DELETE FROM fund_prices");
    const panel = buildPanel(db, NOW, manifest);
    expect(panel.investments).toMatchObject({
      price: null,
      valueCents: null,
      gainCents: null,
      gainBasisPoints: null,
      pendingPriceCount: 1,
    });
    expect(panel.balance.investmentsPriceDate).toBeNull();
    expect(panel.balance.excludesInvestments).toBe(false);
    expect(panel.balance.totalCents).toBe(100000 + 100000 + OTHERS);
    const fund = panel.accounts.find((a) => a.accountId === FUND.accountId);
    expect(fund?.marketValueCents ?? null).toBeNull();
  });

  it("pérdida y cero: la ganancia lleva su signo", () => {
    fundBook({ price: 90_000 });
    expect(buildPanel(db, NOW, manifest).investments).toMatchObject({
      gainCents: -10000,
      gainBasisPoints: -1000,
    });
    db.prepare("UPDATE fund_prices SET nav_e4 = 100000 WHERE date = '2026-11-05'").run();
    expect(buildPanel(db, NOW, manifest).investments).toMatchObject({
      gainCents: 0,
      gainBasisPoints: 0,
    });
  });

  it("la ganancia no entra en ingresos y gastos del mes (H7)", () => {
    fundBook();
    const before = buildPanel(db, NOW, manifest).incomeExpense;
    // Ni la compra (una transferencia) ni el precio del fondo son ingreso o gasto.
    expect(before).toMatchObject({ incomeCents: 0, expenseCents: 0 });
    db.prepare("UPDATE fund_prices SET nav_e4 = 150000 WHERE date = '2026-11-05'").run();
    expect(buildPanel(db, NOW, manifest).investments?.gainCents).toBe(50000);
    expect(buildPanel(db, NOW, manifest).incomeExpense).toEqual(before);
  });

  it("con previstas: cuentan en el fondo y restan de la cuenta, y se avisa cuántas hay", () => {
    fundBook();
    putRule(
      db,
      { amountCents: 5000, weekday: 1 },
      { today: "2026-11-02", now: "2026-11-02T07:00:00.000Z", newId: () => "regla" },
    );
    // Una prevista el lunes 2 nov (precio del día siguiente con precio: el del 5 nov).
    const panel = PanelResponse.parse(buildPanel(db, NOW, manifest));
    expect(panel.investments).toMatchObject({ plannedCents: 5000, plannedCount: 1 });
    const cash = panel.accounts.find((a) => a.accountId === FUND.cashAccountId);
    expect(cash).toMatchObject({
      balanceCents: 100000,
      projection: { cents: 95000, plannedCount: 1 },
    });
    const fund = panel.accounts.find((a) => a.accountId === FUND.accountId);
    expect(fund?.marketValueCents).toBe(108000 + 5000);
    expect(panel.balance.totalCents).toBe(95000 + (108000 + 5000) + OTHERS);
  });

  it("una prevista sin precio todavía cuenta a su coste: el total no baja mientras llega", () => {
    fundBook();
    const before = buildPanel(db, NOW, manifest).balance.totalCents;
    // Viernes 6 nov: el último precio es del jueves 5.
    putRule(
      db,
      { amountCents: 5000, weekday: 5 },
      { today: "2026-11-06", now: "2026-11-06T07:00:00.000Z", newId: () => "regla" },
    );
    const panel = buildPanel(db, NOW, manifest);
    expect(panel.investments).toMatchObject({ plannedCents: 5000, plannedCount: 1 });
    expect(panel.accounts.find((a) => a.accountId === FUND.cashAccountId)?.projection).toEqual({
      cents: 95000,
      plannedCount: 1,
    });
    expect(panel.balance.totalCents).toBe(before);
  });

  it("sin ningún precio, previstas y compras cuentan a su coste en el total", () => {
    fundBook();
    db.exec("DELETE FROM fund_prices");
    putRule(
      db,
      { amountCents: 5000, weekday: 1 },
      { today: "2026-11-02", now: "2026-11-02T07:00:00.000Z", newId: () => "regla" },
    );
    // cuenta 1.000 − 50 + fondo (1.000 + 50 a coste) + las otras dos
    expect(buildPanel(db, NOW, manifest).balance.totalCents).toBe(95000 + 105000 + OTHERS);
  });

  it("extracto de justo 35 días, de más de 35, o ninguno", () => {
    fundBook({ extract: "2026-10-03" }); // 35 días antes del 7 nov
    expect(buildPanel(db, NOW, manifest).investments?.statementStale).toBe(false);
    db.prepare("UPDATE import_batches SET last_date = '2026-10-02'").run();
    expect(buildPanel(db, NOW, manifest).investments?.statementStale).toBe(true);
    db.exec("DELETE FROM import_batches");
    expect(buildPanel(db, NOW, manifest).investments).toMatchObject({
      statementStale: true,
      lastStatementDate: null,
    });
  });
});

describe("buildPanel con préstamos (encargo 006, P5; H5, H13, H14)", () => {
  const LNOW = "2026-02-05T09:00:00.000Z";
  const sharedLoan = () =>
    createLoan(
      db,
      loanInput({
        name: "Reforma",
        sharePct: 50,
        conceptPattern: "prestamo 0002",
        compensationPattern: "prestamo obra",
        compensationName: "Marta",
        statedPending: { on: "2025-12-10", cents: 1_200_000 },
      }),
      { today: "2026-02-05", now: LNOW, newId: counter("p") },
    );
  const classify = (...ids: string[]) =>
    classifyLoanMovements(db, { newEntryIds: new Set(ids), now: LNOW, newId: counter("q") });

  beforeEach(() => addBank(db));

  it("sin préstamos ni vivienda: sin bloque de patrimonio y sin cuotas", () => {
    const panel = buildPanel(db, LNOW);
    expect(panel.netWorth).toBeNull();
    expect(panel.loanPayments).toEqual([]);
    expect(PanelResponse.parse(panel).groups.every((g) => g.section === "CURRENT")).toBe(true);
    expect(panel.groups.every((g) => g.section !== "LOANS")).toBe(true);
  });

  it("con un préstamo: neto, el grupo «Préstamos» aparte y la cuota del mes con la devolución pendiente", () => {
    sharedLoan();
    addMovement(db, { id: "c1", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0002" });
    classify("c1");
    const panel = buildPanel(db, LNOW);
    // La deuda es mi mitad de lo que queda tras el capital de la cuota.
    const mine = loanDetail(db, "reforma", "2026-02-05").myPendingCents ?? 0;
    expect(mine).toBeLessThan(600_000);
    expect(panel.netWorth).toMatchObject({ debtsCents: mine, assetsCents: 500_000 - 51_577 });
    expect(panel.netWorth?.netCents).toBe(500_000 - 51_577 - mine);
    // El saldo total sigue siendo solo dinero: no resta la deuda (H14).
    expect(panel.balance.totalCents).toBe(500_000 - 51_577);
    expect(PanelResponse.parse(panel).loanPayments).toHaveLength(1);
    const feb = panel.loanPayments?.[0];
    expect(feb).toMatchObject({
      loanId: "reforma",
      name: "Reforma",
      paidOn: null,
      compensationName: "Marta",
      compensationPending: false,
    });
  });

  it("la cuota cobrada del mes trae su fecha, lo que devuelve Marta y si falta su parte", () => {
    sharedLoan();
    addMovement(db, { id: "c1", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0002" });
    classify("c1");
    const toJan = buildPanel(db, "2026-01-31T09:00:00.000Z");
    expect(toJan.loanPayments?.[0]).toMatchObject({
      paymentCents: 51_577,
      netCents: 51_577,
      paidOn: "2026-01-30",
      compensationPending: true,
      compensationExpectedCents: 25_788,
    });
    addMovement(db, { id: "a1", date: "2026-01-31", cents: 25_789, description: "Prestamo obra" });
    classify("a1");
    const after = buildPanel(db, "2026-01-31T09:00:00.000Z");
    expect(after.loanPayments?.[0]).toMatchObject({
      netCents: 51_577 - 25_789,
      compensationPending: false,
    });
    const group = after.groups.find((g) => g.categoryId === "prestamos");
    expect(group?.section).toBe("LOANS");
    expect(group?.totalCents).toBe(51_577 - 25_789);
  });

  it("la ficha Préstamos enseña lo cargado: nunca más que el gasto del mes", () => {
    sharedLoan();
    addMovement(db, { id: "c1", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0002" });
    classify("c1");
    // Enero: su cuota ya ha pasado y es todo el gasto del mes.
    const jan = buildPanel(db, "2026-01-31T09:00:00.000Z").spending;
    expect(jan?.loans).toEqual({ cents: 51_577, count: 1, paidCount: 1 });
    expect(jan?.totalCents).toBe(51_577);
    // Febrero: la cuota aún no ha pasado; la ficha no adelanta su importe.
    const feb = buildPanel(db, LNOW).spending;
    expect(feb?.loans).toEqual({ cents: 0, count: 1, paidCount: 0 });
    expect(feb?.totalCents).toBe(0);
  });

  it("una cuota que el banco cobra tarde cuenta en el mes en que sale el dinero", () => {
    sharedLoan();
    // La cuota de enero se carga el 2 de febrero: es gasto de febrero, y la de febrero sigue pendiente.
    addMovement(db, { id: "c1", date: "2026-02-02", cents: -51_577, description: "PRESTAMO 0002" });
    expect(classify("c1").installments).toBe(1);
    const feb = buildPanel(db, LNOW).spending;
    expect(feb?.loans).toEqual({ cents: 51_577, count: 2, paidCount: 1 });
    expect(feb?.loans?.cents).toBeLessThanOrEqual(feb?.totalCents ?? 0);
  });

  it("un préstamo cerrado no sale entre las cuotas", () => {
    sharedLoan();
    db.prepare("UPDATE loans SET closed_on = '2026-01-15'").run();
    expect(buildPanel(db, "2026-01-31T09:00:00.000Z").loanPayments).toEqual([]);
  });
});

describe("la tarjeta de Recibos en el panel (encargo 007, P2; H9)", () => {
  it("sin recibos ni nómina no hay tarjeta; con ellos sale, y añadir recibos no mueve ninguna otra cifra", () => {
    const empty = openBillsDb();
    expect(buildPanel(empty, BILLS_NOW).bills ?? null).toBeNull();
    empty.close();

    const book = openBillsDb();
    seedLedger(book);
    const before = buildPanel(book, BILLS_NOW);
    expect(before.bills).toMatchObject({ month: "2026-11", paydayOn: "2026-12-04" });
    let n = 0;
    for (const p of proposalsOf(loadContext(book, "2026-11-15"))) {
      acceptProposal(book, p.key, p.bandCents, {
        today: "2026-11-15",
        now: BILLS_NOW,
        newId: () => `b${++n}`,
      });
    }
    const after = buildPanel(book, BILLS_NOW);
    expect(after.bills).toMatchObject({ paidCents: 31_898, leftCents: 4_290 });
    expect({ ...after, bills: null }).toEqual({ ...before, bills: null });
    book.close();
  });
});

describe("los avisos en el panel (encargo 008, P2)", () => {
  it("sin pasadas no hay `alerts`; con avisos abiertos sale, y ninguna otra cifra del panel cambia", () => {
    const book = openBillsDb();
    seedLedger(book);
    const before = buildPanel(book, BILLS_NOW);
    expect("alerts" in before).toBe(false);

    runAlerts(book, BILLS_NOW);
    const after = buildPanel(book, BILLS_NOW);
    // El domingo ya pasó el lunes sin pasada: el resumen de la semana del 2 al 8 sale ahora.
    expect(after.alerts).toMatchObject({ allOff: false, week: { weekStart: "2026-11-02" } });
    expect(after.alerts?.openCount).toBeGreaterThan(0);
    expect(after.alerts?.top.length).toBeLessThanOrEqual(3);
    const { alerts: _alerts, ...rest } = after;
    expect(rest).toEqual(before);
    PanelResponse.parse(after);
    book.close();
  });
});

/** El panel completo de `load()` tal como lo daba el código ANTERIOR al 010 (sin `period`). */
const PANEL_BEFORE_010 = {
  today: "2026-11-07",
  month: "2026-11",
  dataAsOf: "2026-11-07T06:02:00.000Z",
  balance: {
    totalCents: 2690000,
    previousCloseCents: 2350000,
    previousCloseDate: "2026-10-31",
    excludesInvestments: true,
    investmentsPriceDate: null,
  },
  accounts: [
    {
      accountId: "a",
      name: "Cuenta a",
      balanceCents: 2190000,
      source: "FILE",
      updatedAt: "2026-11-07T06:02:00.000Z",
    },
    {
      accountId: "b",
      name: "Cuenta b",
      balanceCents: 500000,
      source: "FILE",
      updatedAt: "2026-11-07T06:02:00.000Z",
    },
  ],
  history: [
    {
      month: "2025-12",
      date: "2025-12-31",
      closeCents: 420000,
      incomplete: true,
    },
    {
      month: "2026-01",
      date: "2026-01-31",
      closeCents: 580000,
      incomplete: true,
    },
    {
      month: "2026-02",
      date: "2026-02-28",
      closeCents: 740000,
      incomplete: true,
    },
    {
      month: "2026-03",
      date: "2026-03-31",
      closeCents: 900000,
      incomplete: true,
    },
    {
      month: "2026-04",
      date: "2026-04-30",
      closeCents: 1060000,
      incomplete: true,
    },
    {
      month: "2026-05",
      date: "2026-05-31",
      closeCents: 1220000,
      incomplete: true,
    },
    {
      month: "2026-06",
      date: "2026-06-30",
      closeCents: 1380000,
      incomplete: true,
    },
    {
      month: "2026-07",
      date: "2026-07-31",
      closeCents: 1540000,
      incomplete: true,
    },
    {
      month: "2026-08",
      date: "2026-08-31",
      closeCents: 1710000,
    },
    {
      month: "2026-09",
      date: "2026-09-30",
      closeCents: 2030000,
    },
    {
      month: "2026-10",
      date: "2026-10-31",
      closeCents: 2350000,
    },
    {
      month: "2026-11",
      date: "2026-11-07",
      closeCents: 2690000,
    },
  ],
  incomeExpense: {
    incomeCents: 400000,
    expenseCents: 60000,
    previous: {
      month: "2026-10",
      expenseCents: 80000,
      incomeCents: 400000,
    },
  },
  groups: [
    {
      categoryId: "comida",
      name: "Comida",
      icon: null,
      totalCents: 60000,
      averagePrevious3Cents: 60000,
      isNew: false,
      details: [
        {
          categoryId: "supermercado",
          name: "Supermercado",
          totalCents: 60000,
          averagePrevious3Cents: 60000,
        },
      ],
      section: "CURRENT",
    },
    {
      categoryId: "ocio-viajes",
      name: "Ocio y viajes",
      icon: null,
      totalCents: 0,
      averagePrevious3Cents: 12000,
      isNew: false,
      details: [],
      section: "CURRENT",
    },
    {
      categoryId: "salud",
      name: "Salud y cuidado",
      icon: null,
      totalCents: 0,
      averagePrevious3Cents: 8000,
      isNew: false,
      details: [],
      section: "CURRENT",
    },
  ],
  recent: [
    {
      id: "je_se_1744b9cba79f6c",
      type: "WITHDRAWAL",
      status: "POSTED",
      occurredAt: "2026-11-05T00:00:00Z",
      settledDate: "2026-11-05",
      effectiveDate: "2026-11-05",
      description: "MERCADONA",
      accountId: "b",
      amountCents: -30000,
      counterpartAccountId: "sin-categoria-gastos",
      categoryId: "supermercado",
      categorySource: "RULE",
      ruleId: "rule_2",
      reviewedAt: null,
      explanation: 'Regla: el comercio contiene "MERCADONA"',
      origin: "FILE",
    },
    {
      id: "je_se_00bcec42df1d7a",
      type: "WITHDRAWAL",
      status: "POSTED",
      occurredAt: "2026-11-05T00:00:00Z",
      settledDate: "2026-11-05",
      effectiveDate: "2026-11-05",
      description: "MERCADONA",
      accountId: "a",
      amountCents: -30000,
      counterpartAccountId: "sin-categoria-gastos",
      categoryId: "supermercado",
      categorySource: "RULE",
      ruleId: "rule_2",
      reviewedAt: null,
      explanation: 'Regla: el comercio contiene "MERCADONA"',
      origin: "FILE",
    },
    {
      id: "je_se_16201d71064a42",
      type: "DEPOSIT",
      status: "POSTED",
      occurredAt: "2026-11-01T00:00:00Z",
      settledDate: "2026-11-01",
      effectiveDate: "2026-11-01",
      description: "NOMINA EMPRESA",
      accountId: "a",
      amountCents: 200000,
      counterpartAccountId: "sin-categoria-ingresos",
      categoryId: "nomina",
      categorySource: "RULE",
      ruleId: "rule_1",
      reviewedAt: null,
      explanation: 'Regla: el comercio contiene "NOMINA"',
      origin: "FILE",
    },
    {
      id: "je_se_0256a6b8cb96d8",
      type: "DEPOSIT",
      status: "POSTED",
      occurredAt: "2026-11-01T00:00:00Z",
      settledDate: "2026-11-01",
      effectiveDate: "2026-11-01",
      description: "NOMINA EMPRESA",
      accountId: "b",
      amountCents: 200000,
      counterpartAccountId: "sin-categoria-ingresos",
      categoryId: "nomina",
      categorySource: "RULE",
      ruleId: "rule_1",
      reviewedAt: null,
      explanation: 'Regla: el comercio contiene "NOMINA"',
      origin: "FILE",
    },
    {
      id: "je_se_12bb5796290f51",
      type: "WITHDRAWAL",
      status: "POSTED",
      occurredAt: "2026-10-25T00:00:00Z",
      settledDate: "2026-10-25",
      effectiveDate: "2026-10-25",
      description: "CINE",
      accountId: "a",
      amountCents: -6000,
      counterpartAccountId: "sin-categoria-gastos",
      categoryId: "ocio-viajes",
      categorySource: "RULE",
      ruleId: "rule_4",
      reviewedAt: null,
      explanation: 'Regla: el comercio contiene "CINE"',
      origin: "FILE",
    },
  ],
  reviewPendingCount: 0,
  investments: null,
  netWorth: null,
  loanPayments: [],
  bills: {
    month: "2026-11",
    paidCents: 0,
    leftCents: 0,
    freeCents: 2190000,
    paydayOn: "2026-12-01",
  },
};

describe("el mes de nómina (010, H6 y H8)", () => {
  it("H6: con DAY_1 el panel completo es idéntico al de antes (salvo el campo nuevo period)", async () => {
    await load();
    // `spending` es del 014: un campo nuevo, como `period`; lo de antes no cambia. `incomplete` es del
    // 022: la cuenta b se dio de alta en agosto con dinero dentro, y a los cierres de antes les falta.
    const { period, spending, ...rest } = buildPanel(db, NOW, manifest);
    expect(spending?.totalCents).toBe(rest.incomeExpense.expenseCents);
    // `inTotalCents` y `leftCount` son del 013: lo de antes no cambia, y la suma de las cuentas es el total.
    const accounts = rest.accounts.map(({ inTotalCents: _, ...a }) => a);
    const { leftCount, ...bills } = rest.bills ?? {};
    expect(leftCount).toBe(0);
    expect({ ...rest, accounts, bills }).toEqual(PANEL_BEFORE_010);
    expect(rest.accounts.reduce((n, a) => n + (a.inTotalCents ?? 0), 0)).toBe(
      rest.balance.totalCents,
    );
    expect(rest.accounts.every((a) => a.inTotalCents !== undefined)).toBe(true);
    // Y es la misma que da `/api/accounts`, de donde la toma Movimientos (023).
    expect(accountsWithTotal(db, rest.today, manifest).map((a) => [a.id, a.inTotalCents])).toEqual(
      rest.accounts.map((a) => [a.accountId, a.inTotalCents]),
    );
    expect(period).toMatchObject({
      month: "2026-11",
      from: "2026-11-01",
      to: "2026-11-30",
      kind: "CALENDAR",
    });
  });

  describe("plan en el panel (010, P3)", () => {
    const TODAY_NOW = "2026-11-12T10:00:00.000Z";
    beforeEach(() => {
      db = openBillsDb();
    });

    it("sin cuenta común, objetivos ni techo, el panel no trae `plan`", () => {
      expect(PanelResponse.parse(buildPanel(db, TODAY_NOW)).plan).toBeUndefined();
    });

    it("con el techo encendido, trae el plan con el techo y sin cuenta común", () => {
      putAppSettings(db, { spendCap: { on: true, cents: 100_000 } }, TODAY_NOW);
      const plan = PanelResponse.parse(buildPanel(db, TODAY_NOW)).plan;
      expect(plan?.shared).toBeNull();
      expect(plan?.cap).toMatchObject({ on: true, cents: 100_000, state: "OK" });
    });

    it("con la cuenta común, trae su saldo", () => {
      putAppSettings(db, { sharedAccountId: "ahorro" }, TODAY_NOW);
      expect(buildPanel(db, TODAY_NOW).plan?.shared?.accountId).toBe("ahorro");
    });
  });

  describe("H8: con PAYDAY, las cifras son las del periodo", () => {
    const TODAY_NOW = "2026-11-12T10:00:00.000Z";
    beforeEach(() => {
      db = openBillsDb();
      for (const d of ["2026-07-31", "2026-08-31", "2026-09-30", "2026-10-30"]) {
        movement(db, d, 200_000, "TRANSFERENCIA DE EMPRESA GAMMA SL NOMINA", {
          category: "nomina",
        });
      }
      movement(db, "2026-10-15", -3_000, "MERCADONA", { category: "supermercado" });
      movement(db, "2026-10-31", -5_000, "MERCADONA", { category: "supermercado" });
      movement(db, "2026-11-05", -7_000, "MERCADONA", { category: "supermercado" });
    });
    const panel = () => buildPanel(db, TODAY_NOW);

    it("DAY_1: el mes natural (la nómina del 30 oct y el gasto del 31 oct quedan fuera)", () => {
      const p = panel();
      expect(p.month).toBe("2026-11");
      expect(p.incomeExpense).toMatchObject({ incomeCents: 0, expenseCents: 7_000 });
    });

    it("PAYDAY: el periodo, su nombre y su rango", () => {
      putAppSettings(db, { monthStart: "PAYDAY" }, TODAY_NOW);
      expect(panel().period).toMatchObject({
        month: "2026-11",
        from: "2026-10-30",
        to: "2026-11-29",
        kind: "PAYDAY",
      });
      expect(panel().month).toBe("2026-11");
    });

    it("PAYDAY con el nombre distinto del mes natural: el cierre sigue siendo el del último mes acabado (022)", () => {
      putAppSettings(db, { monthStart: "PAYDAY" }, TODAY_NOW);
      const now = "2026-10-31T10:00:00.000Z";
      const p = buildPanel(db, now);
      // Hoy es 31 oct (mes natural: octubre), pero el periodo desde el 30 oct se llama «noviembre».
      expect(p.period?.month).toBe("2026-11");
      expect(p.balance.previousCloseDate).toBe("2026-09-30");
    });

    it("PAYDAY: ingresos y gasto del periodo", () => {
      putAppSettings(db, { monthStart: "PAYDAY" }, TODAY_NOW);
      expect(panel().incomeExpense.incomeCents).toBe(200_000);
      expect(panel().incomeExpense.expenseCents).toBe(12_000);
    });

    it("PAYDAY: los grupos suman lo del periodo y su media usa los 3 periodos anteriores", () => {
      putAppSettings(db, { monthStart: "PAYDAY" }, TODAY_NOW);
      const comida = panel().groups.find((g) => g.categoryId === "comida");
      expect(comida?.totalCents).toBe(12_000);
      // Solo el periodo 30 sep – 29 oct tiene gasto (3.000 €): la media de 3 es 1.000 €.
      expect(comida?.averagePrevious3Cents).toBe(1_000);
    });

    it("PAYDAY: el periodo anterior es el de nómina", () => {
      putAppSettings(db, { monthStart: "PAYDAY" }, TODAY_NOW);
      expect(panel().incomeExpense.previous).toEqual({
        month: "2026-10",
        incomeCents: 200_000,
        expenseCents: 3_000,
      });
    });
  });
});
