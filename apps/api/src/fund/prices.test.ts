/**
 * El trabajo del precio diario con reloj fijo y fuentes falsas (nunca internet). Fechas y precios
 * inventados.
 */
import { Account } from "@finanzas/schema";
import { afterEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { saveAccount } from "../import/ledger";
import { FUND } from "./config";
import { FakeNavSource } from "./fake-nav-source";
import { putRule } from "./plan";
import { FundPriceJob, kickFundPrices, registerFundPriceJob } from "./prices";
import { ensureFundAccount } from "./setup";

let db: Db;
afterEach(() => db.close());

// Jueves 12 de noviembre de 2026, a mediodía en Madrid.
const THURSDAY = Date.parse("2026-11-12T11:00:00.000Z");
const q = (date: string, navE4: number) => ({ date, navE4 });
/** Lunes a viernes de 2026-11-02 a 2026-11-10, precios de mentira. */
const WEEK = [
  q("2026-11-02", 143_590),
  q("2026-11-03", 143_794),
  q("2026-11-04", 145_410),
  q("2026-11-05", 140_729),
  q("2026-11-06", 141_157),
  q("2026-11-09", 143_692),
  q("2026-11-10", 143_854),
];

function setup(options: { fund?: boolean } = {}) {
  db = openDb(":memory:");
  saveAccount(
    db,
    Account.parse({
      id: FUND.cashAccountId,
      name: "MyInvestor cuenta",
      type: "ASSET",
      openingDate: "2025-09-02",
    }),
  );
  if (options.fund !== false) ensureFundAccount(db);
  const yahoo = new FakeNavSource("YAHOO", WEEK);
  const ft = new FakeNavSource("FT", [q("2026-11-11", 146_200)]);
  const clock = { now: THURSDAY };
  const logs: string[] = [];
  let n = 0;
  const job = new FundPriceJob({
    db,
    primary: yahoo,
    fallback: ft,
    nowMs: () => clock.now,
    log: (line) => logs.push(line),
    newRunId: () => `fpr_${++n}`,
  });
  return { yahoo, ft, clock, logs, job };
}

const prices = () =>
  db.prepare("SELECT date, nav_e4 AS navE4, source FROM fund_prices ORDER BY date").all() as Array<{
    date: string;
    navE4: number;
    source: string;
  }>;
const runs = () =>
  db
    .prepare(
      "SELECT run_date AS runDate, result, source, latest_date AS latestDate, error FROM fund_price_runs ORDER BY started_at, id",
    )
    .all();

describe("FundPriceJob.run", () => {
  it("precio nuevo: guarda lo de Yahoo, completa el último día con FT y apunta la ejecución", async () => {
    const { job, yahoo, ft } = setup();
    const run = await job.run("AFTER_SYNC");
    expect(run).toEqual({
      result: "OK",
      source: "YAHOO",
      latestDate: "2026-11-11",
      saved: 8,
      error: null,
    });
    expect(prices().map((p) => [p.date, p.source])).toEqual([
      ["2026-11-02", "YAHOO"],
      ["2026-11-03", "YAHOO"],
      ["2026-11-04", "YAHOO"],
      ["2026-11-05", "YAHOO"],
      ["2026-11-06", "YAHOO"],
      ["2026-11-09", "YAHOO"],
      ["2026-11-10", "YAHOO"],
      ["2026-11-11", "FT"],
    ]);
    // Yahoo: los últimos 10 días naturales; FT: solo el hueco que dejó Yahoo.
    expect(yahoo.calls).toEqual([{ from: "2026-11-02", to: "2026-11-12" }]);
    expect(ft.calls).toEqual([{ from: "2026-11-11", to: "2026-11-11" }]);
    expect(runs()).toEqual([
      {
        runDate: "2026-11-12",
        result: "OK",
        source: "YAHOO",
        latestDate: "2026-11-11",
        error: null,
      },
    ]);
    expect(job.latestPrice()).toEqual({ date: "2026-11-11", navE4: 146_200, source: "FT" });
  });

  it("sin precio nuevo (nada que mejorar) → NO_NEW y se queda el último", async () => {
    const { job, ft } = setup();
    await job.run("AFTER_SYNC");
    ft.calls.length = 0;
    const again = await job.run("MANUAL");
    expect(again).toMatchObject({
      result: "NO_NEW",
      source: null,
      saved: 0,
      latestDate: "2026-11-11",
    });
    // Todos los días hábiles hasta ayer tienen precio: FT ni se pregunta.
    expect(ft.calls).toEqual([]);
    expect(runs().map((r) => (r as { result: string }).result)).toEqual(["OK", "NO_NEW"]);
  });

  it("fin de semana: hoy domingo, Yahoo trae lo del viernes y no hay nada más → NO_NEW", async () => {
    const { job, clock, yahoo, ft } = setup();
    clock.now = Date.parse("2026-11-15T11:00:00.000Z"); // domingo
    yahoo.quotes = [
      ...WEEK,
      q("2026-11-11", 146_190),
      q("2026-11-12", 146_300),
      q("2026-11-13", 146_400),
    ];
    await job.run("AFTER_SYNC");
    clock.now = Date.parse("2026-11-16T05:00:00.000Z"); // lunes de madrugada, mismo contenido
    const run = await job.run("AFTER_SYNC");
    expect(run?.result).toBe("NO_NEW");
    expect(job.latestPrice()?.date).toBe("2026-11-13");
    expect(ft.calls).toEqual([]);
  });

  it("festivo (un día hábil sin precio en ninguna fuente) → NO_NEW y el último queda como estaba", async () => {
    const { job, yahoo, ft } = setup();
    yahoo.quotes = WEEK.filter((p) => p.date !== "2026-11-04");
    ft.quotes = [q("2026-11-11", 146_200)];
    await job.run("AFTER_SYNC");
    expect(prices().some((p) => p.date === "2026-11-04")).toBe(false);
    const again = await job.run("AFTER_SYNC");
    expect(again).toMatchObject({ result: "NO_NEW", saved: 0, latestDate: "2026-11-11" });
    // FT se vuelve a preguntar por el día que falta, y no hay.
    expect(ft.calls.at(-1)).toEqual({ from: "2026-11-04", to: "2026-11-11" });
  });

  it("Yahoo caído → FT rellena los días hábiles (a 2 decimales) y la pasada es OK", async () => {
    const { job, yahoo, ft, logs } = setup();
    yahoo.failWith = "Yahoo respondió con el error 500.";
    ft.quotes = WEEK.map((p) => q(p.date, Math.round(p.navE4 / 100) * 100)).concat(
      q("2026-11-11", 146_200),
    );
    const run = await job.run("AFTER_SYNC");
    expect(run).toMatchObject({ result: "OK", source: "FT", saved: 8, latestDate: "2026-11-11" });
    expect(new Set(prices().map((p) => p.source))).toEqual(new Set(["FT"]));
    expect(ft.calls).toEqual([{ from: "2026-11-02", to: "2026-11-11" }]);
    expect(logs.some((l) => l.includes("Yahoo respondió con el error 500"))).toBe(true);
  });

  it("las dos caídas varios días → ERROR cada día y el último precio, con su fecha", async () => {
    const { job, yahoo, ft, clock } = setup();
    await job.run("AFTER_SYNC"); // un día bueno
    yahoo.failWith = "Yahoo no responde (sin conexión o tarda demasiado).";
    ft.failWith = "El Financial Times respondió con el error 503.";
    clock.now = Date.parse("2026-11-13T06:00:00.000Z");
    const day2 = await job.run("AFTER_SYNC");
    clock.now = Date.parse("2026-11-14T06:00:00.000Z");
    const day3 = await job.run("AFTER_SYNC");
    for (const run of [day2, day3]) {
      expect(run).toMatchObject({
        result: "ERROR",
        source: null,
        saved: 0,
        latestDate: "2026-11-11",
      });
      expect(run?.error).toContain("Yahoo no responde");
      expect(run?.error).toContain("503");
    }
    expect(job.latestPrice()).toEqual({ date: "2026-11-11", navE4: 146_200, source: "FT" });
    expect(runs().map((r) => (r as { result: string }).result)).toEqual(["OK", "ERROR", "ERROR"]);
  });

  it("solo cae Yahoo pero no falta ningún día → no es error", async () => {
    const { job, yahoo, ft } = setup();
    await job.run("AFTER_SYNC");
    yahoo.failWith = "Yahoo no responde (sin conexión o tarda demasiado).";
    ft.calls.length = 0;
    const run = await job.run("AFTER_SYNC");
    expect(run?.result).toBe("NO_NEW");
    expect(ft.calls).toEqual([]);
  });

  it("un error que no es de las fuentes se registra con una frase fija, sin su texto", async () => {
    const { job, yahoo, ft } = setup();
    yahoo.fetchPrices = async () => {
      throw new Error("secreto: token=abc");
    };
    ft.failWith = "El Financial Times cortó la respuesta.";
    const run = await job.run("AFTER_SYNC");
    expect(run?.result).toBe("ERROR");
    expect(run?.error).toContain("Error inesperado al pedir el precio.");
    expect(run?.error).not.toContain("secreto");
  });

  it("el precio de FT se sustituye por el de Yahoo del mismo día cuando llega", async () => {
    const { job, yahoo, ft, clock } = setup();
    yahoo.failWith = "Yahoo no responde (sin conexión o tarda demasiado).";
    ft.quotes = [q("2026-11-10", 143_900), q("2026-11-11", 146_200)];
    await job.run("AFTER_SYNC");
    expect(prices().find((p) => p.date === "2026-11-10")).toEqual({
      date: "2026-11-10",
      navE4: 143_900,
      source: "FT",
    });
    yahoo.failWith = null;
    clock.now = Date.parse("2026-11-13T06:00:00.000Z");
    const run = await job.run("AFTER_SYNC");
    expect(run?.result).toBe("OK");
    expect(prices().find((p) => p.date === "2026-11-10")).toEqual({
      date: "2026-11-10",
      navE4: 143_854,
      source: "YAHOO",
    });
    // Y el de Yahoo no lo pisa FT ni otra pasada de Yahoo.
    expect(prices().find((p) => p.date === "2026-11-09")?.source).toBe("YAHOO");
  });

  it("un precio MANUAL no lo toca ninguna fuente", async () => {
    const { job } = setup();
    db.prepare(
      "INSERT INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES (?, '2026-11-10', 150000, 'MANUAL', 'x')",
    ).run(FUND.id);
    await job.run("AFTER_SYNC");
    expect(prices().find((p) => p.date === "2026-11-10")).toEqual({
      date: "2026-11-10",
      navE4: 150_000,
      source: "MANUAL",
    });
  });

  it("primer día sin ningún precio: pide desde la primera compra del fondo", async () => {
    const { job, yahoo } = setup();
    db.exec(
      `INSERT INTO journal_entries (id, type, status, occurred_at, description)
         VALUES ('e1', 'WITHDRAWAL', 'POSTED', '2025-12-03T00:00:00.000Z', 'Compra Fidelity MSCI World Index P Acc'),
                ('e2', 'WITHDRAWAL', 'POSTED', '2025-10-14T00:00:00.000Z', 'COMPRA FIDELITY MSCI WORLD INDEX P ACC'),
                ('e3', 'WITHDRAWAL', 'POSTED', '2025-09-20T00:00:00.000Z', 'Café');
       INSERT INTO splits (entry_id, position, account_id, amount_cents) VALUES
         ('e1', 0, '${FUND.cashAccountId}', -1000), ('e2', 0, '${FUND.cashAccountId}', -1000),
         ('e3', 0, '${FUND.cashAccountId}', -300)`,
    );
    await job.run("STARTUP");
    expect(yahoo.calls).toEqual([{ from: "2025-10-14", to: "2026-11-12" }]);
  });

  it("primer día sin ningún precio ni compras: los últimos 10 días", async () => {
    const { job, yahoo } = setup();
    await job.run("STARTUP");
    expect(yahoo.calls[0]).toEqual({ from: "2026-11-02", to: "2026-11-12" });
  });

  it("con precios ya guardados no vuelve a mirar atrás hasta la primera compra", async () => {
    const { job, yahoo } = setup();
    db.exec(
      `INSERT INTO journal_entries (id, type, status, occurred_at, description)
         VALUES ('e1', 'WITHDRAWAL', 'POSTED', '2025-10-14T00:00:00.000Z', 'msci world index p ac');
       INSERT INTO splits (entry_id, position, account_id, amount_cents)
         VALUES ('e1', 0, '${FUND.cashAccountId}', -1000)`,
    );
    await job.run("STARTUP");
    yahoo.calls.length = 0;
    await job.run("AFTER_SYNC");
    expect(yahoo.calls[0]).toEqual({ from: "2026-11-02", to: "2026-11-12" });
  });

  it("dos pasadas a la vez comparten una sola", async () => {
    const { job, yahoo } = setup();
    const [a, b] = await Promise.all([job.run("AFTER_SYNC"), job.run("MANUAL")]);
    expect(a).toBe(b);
    expect(yahoo.calls).toHaveLength(1);
    expect(runs()).toHaveLength(1);
  });

  it("sin el fondo dado de alta, o tras parar, no hace nada", async () => {
    const noFund = setup({ fund: false });
    expect(await noFund.job.run("STARTUP")).toBeNull();
    expect(noFund.yahoo.calls).toEqual([]);
    db.close();
    const stopped = setup();
    stopped.job.stop();
    expect(await stopped.job.run("AFTER_SYNC")).toBeNull();
    expect(runs()).toEqual([]);
  });

  it("un fallo inesperado (la base) no lanza: se registra y devuelve null", async () => {
    const { logs, yahoo, ft, clock } = setup();
    const job = new FundPriceJob({
      db,
      primary: yahoo,
      fallback: ft,
      nowMs: () => clock.now,
      log: (line) => logs.push(line),
      newRunId: () => {
        throw new Error("disco lleno");
      },
    });
    expect(await job.run("AFTER_SYNC")).toBeNull();
    expect(logs.some((l) => l.includes("no se pudo completar (disco lleno)"))).toBe(true);
    // Y la siguiente puede volver a intentarlo.
    await job.idle();
  });

  it("funciona sin log ni generador de id propios", async () => {
    setup();
    const job = new FundPriceJob({
      db,
      primary: new FakeNavSource("YAHOO", WEEK),
      fallback: new FakeNavSource("FT", []),
      nowMs: () => THURSDAY,
    });
    const run = await job.run("AFTER_SYNC");
    expect(run?.result).toBe("OK");
    expect(String((runs()[0] as { runDate: string }).runDate)).toBe("2026-11-12");
    expect((db.prepare("SELECT id FROM fund_price_runs").get() as { id: string }).id).toMatch(
      /^fpr_\d+_[0-9a-f]{8}$/,
    );
  });
});

describe("FundPriceJob.dueAtStartup", () => {
  it("sin fondo → no toca", () => {
    const { job } = setup({ fund: false });
    expect(job.dueAtStartup()).toBe(false);
  });

  it("hoy aún no hubo ejecución → toca; después de una, no; al día siguiente, otra vez", async () => {
    const { job, clock } = setup();
    expect(job.dueAtStartup()).toBe(true);
    await job.run("STARTUP");
    expect(job.dueAtStartup()).toBe(false);
    clock.now = Date.parse("2026-11-13T06:30:00.000Z");
    expect(job.dueAtStartup()).toBe(true);
  });

  it("cuenta el día de Madrid, no el de UTC", async () => {
    const { job, clock } = setup();
    clock.now = Date.parse("2026-11-12T22:30:00.000Z"); // 23:30 en Madrid, todavía 12
    await job.run("AFTER_SYNC");
    clock.now = Date.parse("2026-11-12T23:30:00.000Z"); // 00:30 del 13 en Madrid
    expect(job.dueAtStartup()).toBe(true);
  });
});

describe("registro del trabajo", () => {
  it("kickFundPrices lanza la pasada de su base; sin trabajo registrado no hace nada", async () => {
    const { job, yahoo } = setup();
    kickFundPrices(db); // nada registrado
    expect(yahoo.calls).toEqual([]);
    registerFundPriceJob(db, job);
    kickFundPrices(db);
    await job.idle();
    expect(yahoo.calls).toHaveLength(1);
    expect(runs()).toHaveLength(1);
  });
});

describe("FundPriceJob.run: aportación programada (encargo 003, P3)", () => {
  const plannedDates = () =>
    (
      db.prepare("SELECT due_date AS d FROM fund_planned_buys ORDER BY due_date").all() as Array<{
        d: string;
      }>
    ).map((r) => r.d);
  const rule = () =>
    putRule(
      db,
      { amountCents: 5_000, weekday: 1 },
      { today: "2026-11-02", now: "2026-11-02T08:00:00.000Z", newId: () => "rule_1" },
    );

  it("tras guardar el precio apunta las previstas de la regla hasta hoy, sin repetir", async () => {
    const { job } = setup();
    rule();
    expect(plannedDates()).toEqual(["2026-11-02"]);
    await job.run("AFTER_SYNC");
    expect(plannedDates()).toEqual(["2026-11-02", "2026-11-09"]);
    await job.run("MANUAL");
    expect(plannedDates()).toEqual(["2026-11-02", "2026-11-09"]);
  });

  it("también apunta las previstas si las dos fuentes están caídas", async () => {
    const { job, yahoo, ft } = setup();
    rule();
    yahoo.failWith = "Yahoo no responde.";
    ft.failWith = "FT no responde.";
    const run = await job.run("AFTER_SYNC");
    expect(run?.result).toBe("ERROR");
    expect(plannedDates()).toEqual(["2026-11-02", "2026-11-09"]);
  });
});
