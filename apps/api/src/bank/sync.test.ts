/**
 * Criterio de salida de 4d con la API de Enable Banking falsa y los fixtures sintéticos de 4b
 * (`fixtures/inventados/enable-banking/`, que reproducen sept-oct 2026 del extracto inventado
 * de BBVA personal): fichero y banco en los dos órdenes con y sin saldo posterior, sincronizar dos
 * veces, conciliación de borradores, cajero, reglas, saldos por día, cuadre, fallo de una cuenta,
 * caducidad y retirada, casos límite y modo ensayo sin escritura.
 */
import { createHash, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { FakeProvider } from "@finanzas/ai/fake";
import { balances } from "@finanzas/ledger-engine";
import { Account } from "@finanzas/schema";
import {
  BankStatusResponse,
  BankSyncResponse,
  EntryDetail,
  IngestResponse,
} from "@finanzas/schema/api";
import { afterEach, describe, expect, it } from "vitest";
import { AiClassifier, registerClassifier } from "../ai/classifier";
import { AlertJob, registerAlertJob } from "../alerts/job";
import { hasRunOn } from "../alerts/store";
import { createRule } from "../books/rules";
import { type Db, openDb } from "../db/db";
import { FUND } from "../fund/config";
import { FakeNavSource } from "../fund/fake-nav-source";
import { FundPriceJob, registerFundPriceJob } from "../fund/prices";
import { ensureFundAccount } from "../fund/setup";
import { importStatement } from "../import/importer";
import {
  computeBalances,
  loadAccounts,
  loadEntries,
  loadEntry,
  saveAccount,
  stats,
} from "../import/ledger";
import { loadManifest } from "../import/manifest";
import { createApp } from "../server/app";
import { FIXTURES, fixture, ingestBatch, sampleNotifications, TOKEN } from "../server/test-support";
import { createAccount } from "../setup/accounts";
import { EnableBankingConnector, type FetchLike } from "./enable-banking";
import { type FakeAccount, FakeEnableBanking } from "./fake-enable-banking";
import { BankService } from "./service";
import { BankSync, MANUAL_COOLDOWN_MS } from "./sync";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const manifest = loadManifest(`${FIXTURES}manifest.json`);
const XLSX = "Movimientos cuenta personal ES0099990001000000000001.xlsx";
const PERSONAL_IBAN = "ES0099990001000000000001";
const AHORRO_IBAN = "ES0099990001000000000002";
const START = Date.parse("2026-11-05T09:00:00.000Z");
const WITH_BALANCE = "bbva-personal-con-saldo.json";
const WITHOUT_BALANCE = "bbva-personal-sin-saldo.json";

const ebFixture = (name: string): unknown[] =>
  (
    JSON.parse(readFileSync(`${FIXTURES}enable-banking/${name}`, "utf8")) as {
      transactions: unknown[];
    }
  ).transactions;

/** Importe en texto de la API ("12.30") desde céntimos, sin pasar por decimales. */
const money = (cents: number) => {
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
};

/** Un movimiento con la forma de `/accounts/{uid}/transactions` (inventado). */
const tx = (
  ref: string,
  date: string,
  cents: number,
  text: string,
  balance?: number,
): Record<string, unknown> => ({
  entry_reference: ref,
  booking_date: date,
  value_date: date,
  transaction_amount: { currency: "EUR", amount: money(Math.abs(cents)) },
  credit_debit_indicator: cents < 0 ? "DBIT" : "CRDT",
  status: "BOOK",
  remittance_information: [text],
  ...(balance === undefined
    ? {}
    : { balance_after_transaction: { currency: "EUR", amount: money(balance) } }),
});

const dbs: Db[] = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

function newDb(): Db {
  const db = openDb(":memory:");
  dbs.push(db);
  return db;
}

function importFile(db: Db) {
  return importStatement(db, {
    bytes: fixture(XLSX),
    fileName: XLSX,
    manifest,
    now: "2026-11-05T08:00:00.000Z",
  });
}

interface SetupOptions {
  /** Movimientos de la cuenta personal (una página). */
  personal?: unknown[];
  /** Si está, también hay cuenta de ahorro con estos movimientos. */
  ahorro?: unknown[];
  configured?: boolean;
  /** Envuelve el `fetch` de la API falsa (p. ej. para cortar la red de una cuenta). */
  wrapFetch?: (fetch: FetchLike) => FetchLike;
}

function setup(options: SetupOptions = {}) {
  const db = newDb();
  const api = new FakeEnableBanking();
  const accounts: FakeAccount[] = [
    { uid: "uid-personal", iban: PERSONAL_IBAN, name: "Personal", pages: [options.personal ?? []] },
  ];
  if (options.ahorro) {
    accounts.push({
      uid: "uid-ahorro",
      iban: AHORRO_IBAN,
      name: "Ahorro",
      pages: [options.ahorro],
    });
  }
  api.accounts = accounts;
  const clock = { ms: START };
  const now = () => new Date(clock.ms).toISOString();
  const logs: string[] = [];
  const log = (line: string) => logs.push(line);
  const bank = new BankService({
    db,
    connector:
      options.configured === false
        ? undefined
        : new EnableBankingConnector({
            appId: "app-id",
            privateKey,
            fetch: options.wrapFetch ? options.wrapFetch(api.fetch) : api.fetch,
            nowMs: () => clock.ms,
          }),
    redirectUrl: "http://localhost:8787/enable-banking/callback",
    manifest,
    now,
    log,
  });
  let runs = 0;
  const sync = new BankSync({
    db,
    bank,
    manifest,
    now,
    log,
    newRunId: () => `bsr_${String(++runs).padStart(3, "0")}`,
  });
  /** Conexión con BBVA ya autorizada (como la deja el callback de 4c). */
  const connect = (validUntil = "2027-05-01T00:00:00.000Z") => {
    const stored = accounts.map((a) => ({
      uid: a.uid,
      accountId: a.iban === PERSONAL_IBAN ? "bbva-personal" : "bbva-ahorro",
      ibanLast4: (a.iban as string).slice(-4),
      name: a.name,
    }));
    db.prepare(
      `INSERT INTO bank_connections (aspsp, name, country, session_id, valid_until, status,
         accounts_json, created_at, updated_at)
       VALUES ('bbva', 'BBVA', 'ES', 'sesion-secreta', ?, 'ACTIVE', ?, ?, ?)`,
    ).run(validUntil, JSON.stringify(stored), now(), now());
  };
  const setPersonal = (transactions: unknown[]) => {
    (accounts[0] as FakeAccount).pages = [transactions];
  };
  const dateFromCalls = (uid = "uid-personal") =>
    api.callsTo("GET", `/accounts/${uid}/transactions`).map((c) => c.query.date_from);
  return { db, api, bank, sync, clock, now, logs, connect, setPersonal, dateFromCalls, accounts };
}

/** Lo que mide `--stats` del libro: cuentas, asientos y lotes (la bandeja crece a propósito). */
const ledgerStats = (db: Db) => {
  const { stagingEvents: _, ...rest } = stats(db);
  return rest;
};

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Saldo de cada cuenta al final de cada día del tramo (como en 2c). */
function dailyBalances(db: Db, from = "2026-08-01", to = "2026-11-05") {
  const accounts = loadAccounts(db);
  const entries = loadEntries(db);
  const out: Array<[string, Record<string, number>]> = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    out.push([d, Object.fromEntries(balances(accounts, entries, d))]);
  }
  return out;
}

function fileOnlyDb(): Db {
  const db = newDb();
  importFile(db);
  return db;
}

/** Huella de toda la base: todas las filas de todas las tablas. */
function dbHash(db: Db): string {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as Array<{ name: string }>;
  const hash = createHash("sha256");
  for (const { name } of tables) {
    hash.update(name);
    hash.update(JSON.stringify(db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all()));
  }
  return hash.digest("hex");
}

const runRow = (db: Db, id: string) =>
  db.prepare("SELECT * FROM bank_sync_runs WHERE id = ?").get(id) as Record<string, unknown>;
// Estos tests importan los fixtures enteros y sincronizan dos bases: con la suite completa en paralelo
// pasan de los 5 s por defecto en un PC cargado, aunque solos tardan mucho menos.
const SLOW_TEST_MS = 30_000;

describe("fichero y Enable Banking: 0 duplicados en los dos órdenes", () => {
  for (const name of [WITH_BALANCE, WITHOUT_BALANCE]) {
    const transactions = ebFixture(name);

    it(
      `${name}: fichero importado → sincronizar el mismo periodo → 0 asientos nuevos`,
      async () => {
        const reference = fileOnlyDb();
        const t = setup({ personal: transactions });
        importFile(t.db);
        t.connect();
        const run = await t.sync.run("SCHEDULED");

        expect(run.result).toBe("OK");
        expect(run.accounts).toEqual([
          expect.objectContaining({
            accountId: "bbva-personal",
            newCount: 0,
            matchedCount: transactions.length,
            ignoredCount: 0,
            error: null,
          }),
        ]);
        expect(ledgerStats(t.db)).toEqual(ledgerStats(reference));
        expect(dailyBalances(t.db)).toEqual(dailyBalances(reference));
        // Cada movimiento del banco queda MATCHED contra el asiento del fichero.
        const events = t.db
          .prepare(
            "SELECT status, COUNT(*) AS n FROM staging_events WHERE source = 'PSD2' GROUP BY status",
          )
          .all();
        expect(events).toEqual([{ status: "MATCHED", n: transactions.length }]);
        const linked = t.db
          .prepare(
            `SELECT COUNT(*) AS n FROM staging_events se
           JOIN entry_staging_events l ON l.staging_event_id = se.id
           JOIN entry_staging_events f ON f.entry_id = l.entry_id AND f.staging_event_id <> se.id
           WHERE se.source = 'PSD2' AND l.entry_id = se.matched_entry_id`,
          )
          .get() as { n: number };
        expect(linked.n).toBe(transactions.length);
      },
      SLOW_TEST_MS,
    );

    it(
      `${name}: sincronizar y luego importar el fichero → 0 nuevos en el tramo sincronizado`,
      async () => {
        const reference = fileOnlyDb();
        const t = setup({ personal: transactions });
        t.connect();
        const run = await t.sync.run("SCHEDULED");
        expect(run.accounts[0]?.newCount).toBe(transactions.length);

        const report = importFile(t.db);
        const personal = report.accounts.find((a) => a.accountId === "bbva-personal");
        const fileTotal = stats(reference).entriesByAccount.find(
          (a) => a.accountId === "bbva-personal",
        )?.entries as number;
        expect(personal?.newCount).toBe(fileTotal - transactions.length);
        expect(personal?.duplicateCount).toBe(transactions.length);
        expect(ledgerStats(t.db)).toEqual(ledgerStats(reference));
        expect(dailyBalances(t.db)).toEqual(dailyBalances(reference));

        // Reimportar y volver a sincronizar no cambia nada.
        expect(importFile(t.db).accounts[0]?.newCount).toBe(0);
        t.clock.ms += 86_400_000;
        expect((await t.sync.run("SCHEDULED")).accounts[0]?.newCount).toBe(0);
        expect(ledgerStats(t.db)).toEqual(ledgerStats(reference));
      },
      SLOW_TEST_MS,
    );
  }
});

describe("sincronizar dos veces y casos límite", () => {
  it("la segunda sincronización da 0 nuevos (por external_id) y pide desde 7 días antes", async () => {
    const transactions = ebFixture(WITH_BALANCE);
    const t = setup({ personal: transactions });
    t.connect();
    const first = await t.sync.run("SCHEDULED");
    expect(first.accounts[0]?.newCount).toBe(transactions.length);
    t.clock.ms += 86_400_000;
    const second = await t.sync.run("SCHEDULED");
    expect(second.accounts[0]).toMatchObject({ newCount: 0, matchedCount: transactions.length });
    // Primera vez sin nada en el libro: 90 días atrás; después, 7 días antes del último recibido
    // (el 30 de octubre es el último día del fixture).
    expect(t.dateFromCalls()).toEqual(["2026-08-07", "2026-10-23"]);
  });

  it("primera vez con el libro lleno: 30 días antes del último movimiento", async () => {
    const t = setup({ personal: [] });
    importFile(t.db);
    t.connect();
    await t.sync.run("SCHEDULED");
    const last = (
      t.db
        .prepare(
          `SELECT MAX(e.settled_date) AS d FROM journal_entries e
           JOIN splits s ON s.entry_id = e.id AND s.position = 0 WHERE s.account_id = 'bbva-personal'`,
        )
        .get() as { d: string }
    ).d;
    expect(t.dateFromCalls()).toEqual([addDays(last, -30)]);
  });

  it("un movimiento liquidado tarde entra por el solape de 7 días", async () => {
    const t = setup({ personal: [tx("R1", "2026-11-03", -1000, "Uno")] });
    t.connect();
    await t.sync.run("SCHEDULED");
    t.clock.ms += 86_400_000;
    // El banco lo liquida con fecha del día 1, dentro del solape (desde el 27 de octubre).
    t.setPersonal([tx("R1", "2026-11-03", -1000, "Uno"), tx("R0", "2026-11-01", -500, "Tarde")]);
    const run = await t.sync.run("SCHEDULED");
    expect(run.accounts[0]?.newCount).toBe(1);
    expect(t.dateFromCalls().at(-1)).toBe("2026-10-27");
  });

  it("el banco cambia el concepto de un movimiento ya recibido: ni duplicado ni texto nuevo", async () => {
    const t = setup({ personal: [tx("C1", "2026-11-04", -2599, "Concepto primero")] });
    t.connect();
    const first = await t.sync.run("SCHEDULED");
    t.setPersonal([tx("C1", "2026-11-04", -2599, "Concepto cambiado por el banco")]);
    t.clock.ms += 86_400_000;
    const second = await t.sync.run("SCHEDULED");
    expect(first.accounts[0]?.newCount).toBe(1);
    expect(second.accounts[0]).toMatchObject({ newCount: 0, matchedCount: 1 });
    const entries = loadEntries(t.db).filter((e) => e.splits[0]?.accountId === "bbva-personal");
    expect(entries.map((e) => e.description)).toEqual(["Concepto primero"]);
  });

  it("lo anterior a la apertura de la cuenta se ignora", async () => {
    const t = setup({
      personal: [tx("O1", "2025-07-01", -1000, "Antiguo"), tx("O2", "2026-11-04", -1000, "Nuevo")],
    });
    t.connect();
    const run = await t.sync.run("SCHEDULED");
    expect(run.accounts[0]).toMatchObject({ newCount: 1, ignoredCount: 1 });
  });

  it("los pendientes cuentan como ignorados", async () => {
    const t = setup({
      personal: [{ ...tx("P1", "2026-11-05", -1000, "Pendiente"), status: "PDNG" }],
    });
    t.connect();
    expect((await t.sync.run("SCHEDULED")).accounts[0]).toMatchObject({
      newCount: 0,
      ignoredCount: 1,
    });
  });
});

describe("la tubería común: conciliación y reglas", () => {
  /** Los movimientos de las 4 muestras de notificaciones 48 h después (inventados), por el banco. */
  const bankOfSamples = [
    tx("N1", "2026-11-04", -1860, "COMPRA TIENDA EJEMPLO ONLINE"),
    tx("N2", "2026-11-04", -1240, "COMPRA LIBRERIA CENTRAL"),
    tx("N3", "2026-11-04", 3500, "BIZUM NURIA VEGA CENA"),
    tx("N4", "2026-11-05", -320, "CAFETERIA PLAZA VILLANUEVA"),
  ];

  it("borrador de notificación + movimiento de Enable Banking → un solo asiento RECONCILED", async () => {
    const t = setup({ personal: bankOfSamples });
    const app = createApp({ db: t.db, token: TOKEN, manifest, now: t.now });
    const res = await app.request("/api/ingest/events", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(ingestBatch(sampleNotifications())),
    });
    const created = IngestResponse.parse(await res.json()).results.filter(
      (r) => r.status === "CREATED",
    );
    expect(created).toHaveLength(4);
    t.connect();
    const run = await t.sync.run("SCHEDULED");
    expect(run.accounts[0]?.newCount).toBe(4);

    const entries = loadEntries(t.db);
    expect(entries.filter((e) => e.status === "DRAFT")).toEqual([]);
    const reconciled = entries.filter((e) => e.status === "RECONCILED");
    expect(reconciled).toHaveLength(4);
    // Manda el banco: descripción y fecha de liquidación; del borrador, su occurredAt.
    const libreria = reconciled.find((e) => e.splits[0]?.amountCents === -1240);
    expect(libreria).toMatchObject({
      description: "COMPRA LIBRERIA CENTRAL",
      settledDate: "2026-11-04",
    });
    // El detalle enseña los dos orígenes: la notificación y el banco.
    const detail = await app.request(`/api/entries/${libreria?.id}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const sources = EntryDetail.parse(await detail.json()).sourceEvents.map((e) => e.source);
    expect(sources.sort()).toEqual(["ANDROID", "PSD2"]);
  });

  it("las reglas categorizan lo que llega del banco", async () => {
    const t = setup({ personal: [tx("R1", "2026-11-05", -2299, "Gimnasio suscripcion")] });
    createRule(
      t.db,
      {
        match: { field: "description", operator: "CONTAINS", value: "Gimnasio" },
        action: { categoryId: "otros" },
      },
      { id: "rule_1", now: t.now() },
    );
    t.connect();
    await t.sync.run("SCHEDULED");
    const entry = loadEntries(t.db).find((e) => e.description.includes("Gimnasio"));
    expect(entry).toMatchObject({ categoryId: "otros", ruleId: "rule_1" });
  });
});

describe("cuadre de saldo, fallos y estado de la conexión", () => {
  const transactions = ebFixture(WITH_BALANCE) as Array<{
    booking_date: string;
    balance_after_transaction: { amount: string };
  }>;
  // Lo más nuevo va primero: su saldo posterior es el del final de ese día.
  const latest = transactions[0] as (typeof transactions)[number];

  const withBalance = (amount: string) => (t: ReturnType<typeof setup>) => {
    (t.accounts[0] as FakeAccount).balances = [
      {
        balance_amount: { currency: "EUR", amount },
        balance_type: "CLBD",
        reference_date: latest.booking_date,
      },
    ];
  };

  it("saldo del banco igual al del libro → sin descuadre", async () => {
    const t = setup({ personal: transactions });
    withBalance(latest.balance_after_transaction.amount)(t);
    importFile(t.db);
    t.connect();
    const run = await t.sync.run("SCHEDULED");
    expect(run.accounts[0]?.balanceCheck).toMatchObject({ date: latest.booking_date });
    const check = run.accounts[0]?.balanceCheck;
    expect(check?.bankBalanceCents).toBe(check?.ledgerBalanceCents);
    expect(BankStatusResponse.parse(t.bank.status()).mismatches).toEqual([]);
  });

  it("saldo del banco distinto del libro → aparece en GET /api/bank/status", async () => {
    const t = setup({ personal: transactions });
    withBalance("1.00")(t);
    importFile(t.db);
    t.connect();
    const run = await t.sync.run("SCHEDULED");
    const app = createApp({ db: t.db, token: TOKEN, manifest, now: t.now, bank: t.bank });
    const res = await app.request("/api/bank/status", {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const { mismatches } = BankStatusResponse.parse(await res.json());
    expect(mismatches).toEqual([
      {
        accountId: "bbva-personal",
        accountName: "BBVA cuenta personal",
        date: latest.booking_date,
        bankBalanceCents: 100,
        ledgerBalanceCents: run.accounts[0]?.balanceCheck?.ledgerBalanceCents,
        checkedAt: run.finishedAt,
      },
    ]);
    expect(mismatches[0]?.ledgerBalanceCents).not.toBe(100);
  });

  it("fallo de red en una cuenta → la otra se sincroniza y la ejecución guarda el error", async () => {
    const t = setup({
      personal: [tx("F1", "2026-11-04", -1000, "Uno")],
      ahorro: [tx("F2", "2026-11-04", -2000, "Dos")],
      wrapFetch: (fetch) => async (url, init) => {
        if (url.includes("uid-ahorro")) throw new TypeError("fetch failed");
        return fetch(url, init);
      },
    });
    t.connect();
    const run = await t.sync.run("SCHEDULED");
    expect(run.result).toBe("PARTIAL");
    expect(run.accounts).toEqual([
      expect.objectContaining({ accountId: "bbva-personal", newCount: 1, error: null }),
      expect.objectContaining({
        accountId: "bbva-ahorro",
        newCount: 0,
        error: "No se pudo contactar con Enable Banking (sin red o caído).",
        balanceCheck: null,
      }),
    ]);
    const row = runRow(t.db, run.id);
    expect(row).toMatchObject({ result: "PARTIAL", new_count: 1, triggered_by: "SCHEDULED" });
    expect(JSON.parse(row.accounts_json as string)).toEqual(run.accounts);
    const status = BankStatusResponse.parse(t.bank.status());
    expect(status.connections[0]).toMatchObject({ status: "ERROR", lastSyncOk: false });
    expect(status.recentRuns[0]?.result).toBe("PARTIAL");

    // La siguiente buena devuelve la conexión a ACTIVE.
    t.clock.ms += 86_400_000;
    t.accounts.pop();
    t.db
      .prepare("UPDATE bank_connections SET accounts_json = ?")
      .run(
        JSON.stringify([
          { uid: "uid-personal", accountId: "bbva-personal", ibanLast4: "6378", name: "P" },
        ]),
      );
    expect((await t.sync.run("SCHEDULED")).result).toBe("OK");
    expect(BankStatusResponse.parse(t.bank.status()).connections[0]?.status).toBe("ACTIVE");
  });

  it("permiso retirado desde la app del banco → REVOKED y ejecución en error", async () => {
    const t = setup({ personal: [tx("X1", "2026-11-04", -1000, "Uno")] });
    t.connect();
    t.api.failNext.set("GET *", { status: 401, error: "REVOKED_SESSION" });
    const run = await t.sync.run("SCHEDULED");
    expect(run.result).toBe("ERROR");
    expect(run.error).toMatch(/ya no reconoce el permiso/);
    const connection = BankStatusResponse.parse(t.bank.status()).connections[0];
    expect(connection?.status).toBe("REVOKED");
    // Mientras siga retirado no se llama al banco.
    const calls = t.api.calls.length;
    t.clock.ms += 86_400_000;
    const again = await t.sync.run("SCHEDULED");
    expect(again.result).toBe("ERROR");
    expect(again.error).toMatch(/vuelve a conectar/);
    expect(t.api.calls.length).toBe(calls);
  });

  it("permiso caducado → no llama al banco y la ejecución dice que hay que renovar", async () => {
    const t = setup({ personal: [tx("E1", "2026-11-04", -1000, "Uno")] });
    t.connect("2026-11-01T00:00:00.000Z");
    const run = await t.sync.run("SCHEDULED");
    expect(run).toMatchObject({ result: "ERROR", error: expect.stringMatching(/renuévalo/) });
    expect(run.accounts[0]?.error).toMatch(/caducó el 01\/11\/2026/);
    expect(t.api.calls).toEqual([]);
  });

  it("sin configurar o sin conexión: 400 y ninguna fila", async () => {
    const unconfigured = setup({ configured: false });
    unconfigured.connect();
    await expect(unconfigured.sync.run("SCHEDULED")).rejects.toThrow(/no tiene configurado/);
    const disconnected = setup();
    await expect(disconnected.sync.run("SCHEDULED")).rejects.toThrow(/conecta primero/);
    expect(disconnected.sync.ready).toBe(false);
    for (const t of [unconfigured, disconnected]) {
      expect(t.db.prepare("SELECT COUNT(*) AS n FROM bank_sync_runs").get()).toEqual({ n: 0 });
    }
  });

  it("ningún log lleva la sesión", async () => {
    const t = setup({
      personal: [tx("L1", "2026-11-04", -1000, "Uno")],
      ahorro: [],
      wrapFetch: (fetch) => async (url, init) => {
        if (url.includes("uid-ahorro")) throw new TypeError("fetch failed sesion-secreta");
        return fetch(url, init);
      },
    });
    t.connect();
    await t.sync.run("SCHEDULED");
    expect(t.logs.length).toBeGreaterThan(0);
    expect(t.logs.join("\n")).not.toContain("sesion-secreta");
  });
});

describe("POST /api/bank/sync («Sincronizar ahora»)", () => {
  function http(t: ReturnType<typeof setup>) {
    const app = createApp({
      db: t.db,
      token: TOKEN,
      manifest,
      now: t.now,
      bank: t.bank,
      bankSync: t.sync,
    });
    return async (headers: Record<string, string> = {}) => {
      const res = await app.request("/api/bank/sync", {
        method: "POST",
        headers: { authorization: `Bearer ${TOKEN}`, ...headers },
      });
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
  }

  it("sincroniza con las cabeceras de usuario presente y no deja repetir en 10 min", async () => {
    const t = setup({ personal: [tx("M1", "2026-11-04", -1000, "Uno")] });
    t.connect();
    const post = http(t);
    const first = await post({ "x-forwarded-for": "100.64.0.7, 127.0.0.1", "user-agent": "movil" });
    expect(first.status).toBe(200);
    const { run } = BankSyncResponse.parse(first.body);
    expect(run).toMatchObject({ trigger: "MANUAL", result: "OK" });
    const call = t.api.callsTo("GET", "/accounts/uid-personal/transactions")[0];
    expect(call?.headers).toMatchObject({
      "psu-ip-address": "100.64.0.7",
      "psu-user-agent": "movil",
    });

    t.clock.ms += MANUAL_COOLDOWN_MS - 1000;
    const second = await post();
    expect(second.status).toBe(429);
    expect(second.body.error).toMatch(/hace menos de 10 minutos/);
    // La diaria no cuenta para el límite de «Sincronizar ahora».
    expect((await t.sync.run("SCHEDULED")).result).toBe("OK");

    t.clock.ms += 1000;
    expect((await post()).status).toBe(200);
    // Sin IP conocida no se mandan las cabeceras de usuario presente.
    const last = t.api.callsTo("GET", "/accounts/uid-personal/transactions").at(-1);
    expect(last?.headers["psu-ip-address"]).toBeUndefined();
  });

  it("dos «Sincronizar ahora» a la vez: una sincroniza y la otra da 429", async () => {
    const t = setup({ personal: [tx("M1", "2026-11-04", -1000, "Uno")] });
    t.connect();
    const post = http(t);
    const replies = await Promise.all([post(), post()]);
    expect(replies.map((r) => r.status).sort()).toEqual([200, 429]);
  });

  it("sin configurar → 400", async () => {
    const t = setup({ configured: false });
    expect((await http(t)()).status).toBe(400);
  });
});

describe("modo ensayo", () => {
  it(
    "no escribe nada y da 0 sin pareja con el fichero ya importado",
    async () => {
      for (const name of [WITH_BALANCE, WITHOUT_BALANCE]) {
        const transactions = ebFixture(name);
        const t = setup({ personal: transactions });
        importFile(t.db);
        t.connect();
        // El 31 de octubre, 60 días: del 1 de septiembre a hoy, justo lo que cubre el fixture.
        t.clock.ms = Date.parse("2026-10-31T09:00:00.000Z");
        const before = dbHash(t.db);
        const report = await t.sync.dryRun(60);
        expect(dbHash(t.db)).toBe(before);
        expect(report.accounts).toEqual([
          {
            accountId: "bbva-personal",
            dateFrom: "2026-09-01",
            fetched: transactions.length,
            newCount: 0,
            matchedCount: transactions.length,
            ignoredCount: 0,
            unmatchedInFileRange: 0,
            unmatchedOnFileLastDay: 0,
            fileEntriesWithoutBank: 0,
            unreadable: 0,
            error: null,
          },
        ]);
      }
    },
    SLOW_TEST_MS,
  );

  it("cuenta lo que no encuentra pareja en las fechas de los ficheros, sin escribir", async () => {
    const transactions = ebFixture(WITHOUT_BALANCE);
    // Un movimiento de más (no está en el fichero) y uno de menos (el fichero sí lo tiene).
    const t = setup({
      personal: [
        tx("EXTRA", "2026-10-15", -4242, "No esta en el fichero"),
        ...transactions.slice(1),
      ],
    });
    importFile(t.db);
    t.connect();
    t.clock.ms = Date.parse("2026-10-31T09:00:00.000Z");
    const before = dbHash(t.db);
    const [account] = (await t.sync.dryRun(60)).accounts;
    expect(dbHash(t.db)).toBe(before);
    expect(account).toMatchObject({ unmatchedInFileRange: 1, fileEntriesWithoutBank: 1 });
  });

  it("lo nuevo del último día de un fichero va aparte: el fichero pudo bajarse antes de que el banco lo apuntara", async () => {
    // Como si el fichero se hubiera bajado el 30 de octubre (último día de lo que reproduce el
    // fixture de Enable Banking): ese día el banco trae uno más que el fichero.
    const transactions = ebFixture(WITHOUT_BALANCE);
    const t = setup({
      personal: [...transactions, tx("TARDE", "2026-10-30", -1234, "Apuntado tras la descarga")],
    });
    importFile(t.db);
    t.db.prepare("UPDATE import_batches SET last_date = '2026-10-30'").run();
    t.connect();
    t.clock.ms = Date.parse("2026-10-31T09:00:00.000Z");
    const [account] = (await t.sync.dryRun(60)).accounts;
    expect(account).toMatchObject({
      newCount: 1,
      unmatchedInFileRange: 0,
      unmatchedOnFileLastDay: 1,
      fileEntriesWithoutBank: 0,
    });
    // Si otro fichero cubre ese día entero (no es su último día), vuelve a contar como sin pareja.
    t.db
      .prepare(
        `INSERT INTO import_batches (id, account_id, file_name, file_sha256, parser_id, imported_at,
           movement_count, new_count, duplicate_count, ignored_count, first_date, last_date, warnings)
         VALUES ('otro', 'bbva-personal', 'otro.xlsx', 'otro', 'bbva-xlsx', ?, 0, 0, 0, 0,
           '2026-10-01', '2026-10-31', '[]')`,
      )
      .run(t.now());
    const [covered] = (await t.sync.dryRun(60)).accounts;
    expect(covered).toMatchObject({ unmatchedInFileRange: 1, unmatchedOnFileLastDay: 0 });
  });

  it("si el banco no trae nada (o le faltan los últimos días), lo del fichero cuenta sin pareja", async () => {
    const t = setup({ personal: [] });
    importFile(t.db);
    t.connect();
    t.clock.ms = Date.parse("2026-10-31T09:00:00.000Z");
    const [empty] = (await t.sync.dryRun(60)).accounts;
    const fileEntries = (
      t.db
        .prepare(
          `SELECT COUNT(*) AS n FROM journal_entries e
           JOIN splits s ON s.entry_id = e.id AND s.position = 0
           WHERE s.account_id = 'bbva-personal' AND e.settled_date BETWEEN '2026-09-01' AND '2026-10-31'`,
        )
        .get() as { n: number }
    ).n;
    expect(empty?.fileEntriesWithoutBank).toBe(fileEntries);
    // Sin el último día (30 de octubre) que sí trae el fichero.
    const transactions = ebFixture(WITH_BALANCE) as Array<{ booking_date: string }>;
    t.setPersonal(transactions.filter((x) => x.booking_date !== "2026-10-30"));
    const [short] = (await t.sync.dryRun(60)).accounts;
    expect(short?.fileEntriesWithoutBank).toBe(
      transactions.filter((x) => x.booking_date === "2026-10-30").length,
    );
  });

  it("un movimiento ilegible del banco se dice, no se pierde en silencio", async () => {
    const t = setup({
      personal: [
        tx("U1", "2026-11-04", -1000, "Bien"),
        {
          ...tx("U2", "2026-11-04", -2000, "En dolares"),
          transaction_amount: { currency: "USD", amount: "20.00" },
        },
      ],
    });
    t.connect();
    const [rehearsal] = (await t.sync.dryRun(30)).accounts;
    expect(rehearsal).toMatchObject({
      unreadable: 1,
      error: expect.stringMatching(/no se pudieron leer/),
    });
    const run = await t.sync.run("SCHEDULED");
    expect(run.accounts[0]).toMatchObject({
      newCount: 1,
      error: expect.stringMatching(/1 movimiento\(s\) del banco no se pudieron leer/),
    });
    expect(run.result).toBe("ERROR");
    expect(BankStatusResponse.parse(t.bank.status()).connections[0]?.lastSyncOk).toBe(false);
  });

  it("con la base vacía tampoco crea la cuenta, y un fallo del banco no cambia la conexión", async () => {
    const t = setup({
      personal: ebFixture(WITH_BALANCE),
      ahorro: [],
      wrapFetch: (fetch) => async (url, init) => {
        if (url.includes("uid-ahorro")) throw new TypeError("fetch failed");
        return fetch(url, init);
      },
    });
    t.connect();
    const before = dbHash(t.db);
    const report = await t.sync.dryRun(30);
    expect(dbHash(t.db)).toBe(before);
    expect(report.accounts.map((a) => [a.accountId, a.dateFrom, a.error])).toEqual([
      ["bbva-personal", "2026-10-06", null],
      ["bbva-ahorro", "2026-10-06", "No se pudo contactar con Enable Banking (sin red o caído)."],
    ]);
    expect(report.accounts[0]?.newCount).toBe(ebFixture(WITH_BALANCE).length);
  });
});

describe("al arrancar", () => {
  it("toca si nunca hubo una buena o si desde la última ya pasaron unas 07:00 de Madrid", async () => {
    const t = setup({ personal: [tx("S1", "2026-11-04", -1000, "Uno")] });
    expect(t.sync.dueAtStartup()).toBe(false);
    t.connect();
    expect(t.sync.dueAtStartup()).toBe(true);
    await t.sync.run("STARTUP");
    expect(t.sync.lastGoodSyncAt()).toBe(t.now());
    // La buena fue el 05/11 a las 10:00 de Madrid: hasta las 07:00 del 06/11 no toca.
    t.clock.ms = Date.parse("2026-11-06T05:59:59.999Z");
    expect(t.sync.dueAtStartup()).toBe(false);
    t.clock.ms = Date.parse("2026-11-06T06:00:00.000Z");
    expect(t.sync.dueAtStartup()).toBe(true);
  });

  it("toca al arrancar a mediodía aunque la última buena tenga menos de 24 h (PC apagado a las 07:00)", async () => {
    const t = setup({ personal: [tx("S1", "2026-11-04", -1000, "Uno")] });
    t.connect();
    // Buena el 05/11 a las 14:19 de Madrid; el PC arranca el 06/11 a las 12:33 (22 h después).
    t.clock.ms = Date.parse("2026-11-05T13:19:00.000Z");
    await t.sync.run("STARTUP");
    t.clock.ms = Date.parse("2026-11-06T11:33:00.000Z");
    expect(t.sync.dueAtStartup()).toBe(true);
  });

  it("no toca al arrancar después de la buena de las 07:00 de hoy", async () => {
    const t = setup({ personal: [tx("S1", "2026-11-04", -1000, "Uno")] });
    t.connect();
    t.clock.ms = Date.parse("2026-11-06T06:00:30.000Z");
    await t.sync.run("SCHEDULED");
    t.clock.ms = Date.parse("2026-11-06T20:00:00.000Z");
    expect(t.sync.dueAtStartup()).toBe(false);
  });

  it("el asiento emparejado conserva su categoría", async () => {
    const t = setup({ personal: ebFixture(WITH_BALANCE) });
    importFile(t.db);
    const [first] = loadEntries(t.db).filter((e) => e.settledDate === "2026-10-30");
    if (!first) throw new Error("falta un asiento del 30 de octubre");
    t.db
      .prepare(
        "UPDATE journal_entries SET category_id = 'otros', category_source = 'MANUAL' WHERE id = ?",
      )
      .run(first.id);
    t.connect();
    await t.sync.run("SCHEDULED");
    expect(loadEntry(t.db, first.id)).toMatchObject({
      categoryId: "otros",
      categorySource: "MANUAL",
      status: first.status,
    });
  });
});

describe("encargo 001: tras sincronizar, la IA clasifica lo nuevo sin categoría", () => {
  it("una sincronización despierta al clasificador", async () => {
    const t = setup({ personal: [tx("r1", "2026-11-03", -1234, "TIENDA INVENTADA")] });
    t.connect();
    const fake = new FakeProvider(() => ({
      answer: { categoryId: "compras", confidence: 0.95, explanation: "Una tienda." },
    }));
    const classifier = new AiClassifier({
      db: t.db,
      provider: fake,
      budgetEur: 5,
      now: t.now,
      newId: () => "cp_1",
      log: t.logs.push.bind(t.logs),
    });
    registerClassifier(t.db, classifier);
    await t.sync.run("SCHEDULED");
    await classifier.idle();
    expect(fake.calls.map((c) => c.movement.description)).toEqual(["TIENDA INVENTADA"]);
  });
});

describe("encargo 008, P2: tras sincronizar, los avisos", () => {
  it("una sincronización despierta al trabajo de avisos, que hace la pasada de hoy", async () => {
    const t = setup({ personal: [tx("r1", "2026-11-03", -1234, "TIENDA INVENTADA")] });
    t.connect();
    const job = new AlertJob({
      db: t.db,
      now: t.now,
      whenIdle: async () => {},
      log: t.logs.push.bind(t.logs),
    });
    registerAlertJob(t.db, job);
    expect(hasRunOn(t.db, "2026-11-05")).toBe(false);
    await t.sync.run("SCHEDULED");
    await job.idle();
    expect(hasRunOn(t.db, "2026-11-05")).toBe(true);
  });
});

describe("encargo 003, P1: tras sincronizar, el precio del fondo", () => {
  /** Un trabajo de precio con fuentes falsas sobre la base de la prueba (y el fondo dado de alta). */
  const withFundJob = (t: ReturnType<typeof setup>) => {
    saveAccount(
      t.db,
      Account.parse({
        id: FUND.cashAccountId,
        name: "MyInvestor cuenta",
        type: "ASSET",
        openingDate: "2025-09-02",
      }),
    );
    ensureFundAccount(t.db);
    const yahoo = new FakeNavSource("YAHOO", [{ date: "2026-11-03", navE4: 143_794 }]);
    const job = new FundPriceJob({
      db: t.db,
      primary: yahoo,
      fallback: new FakeNavSource("FT"),
      nowMs: () => t.clock.ms,
    });
    registerFundPriceJob(t.db, job);
    return { yahoo, job };
  };

  it("una sincronización buena lanza el precio del fondo", async () => {
    const t = setup({ personal: [tx("r1", "2026-11-03", -1234, "TIENDA INVENTADA")] });
    t.connect();
    const { yahoo, job } = withFundJob(t);
    const run = await t.sync.run("SCHEDULED");
    await job.idle();
    expect(run.result).toBe("OK");
    expect(yahoo.calls).toHaveLength(1);
    expect(t.db.prepare("SELECT date FROM fund_prices").all()).toEqual([{ date: "2026-11-03" }]);
  });

  it("una sincronización fallida también lo lanza", async () => {
    const t = setup({
      personal: [tx("r1", "2026-11-03", -1234, "TIENDA INVENTADA")],
      wrapFetch: (fetch) => async (url, init) => {
        if (url.includes("uid-personal")) throw new TypeError("fetch failed");
        return fetch(url, init);
      },
    });
    t.connect();
    const { yahoo, job } = withFundJob(t);
    const run = await t.sync.run("SCHEDULED");
    await job.idle();
    expect(run.result).toBe("ERROR");
    expect(yahoo.calls).toHaveLength(1);
  });

  it("si la sincronización se rechaza antes de empezar (sin conexión), no lo lanza", async () => {
    const t = setup({ personal: [] });
    const { yahoo, job } = withFundJob(t);
    await expect(t.sync.run("SCHEDULED")).rejects.toThrow();
    await job.idle();
    expect(yahoo.calls).toEqual([]);
  });
});

describe("cuentas dadas de alta desde la app (encargo 018)", () => {
  const linkTo = (t: ReturnType<typeof setup>, accountId: string) =>
    t.db
      .prepare(
        `INSERT INTO bank_connections (aspsp, name, country, session_id, valid_until, status,
           accounts_json, created_at, updated_at)
         VALUES ('bbva', 'BBVA', 'ES', 'sesion-secreta', '2027-05-01T00:00:00.000Z', 'ACTIVE', ?, ?, ?)`,
      )
      .run(
        JSON.stringify([{ uid: "uid-personal", accountId, ibanLast4: "0001", name: "Personal" }]),
        t.now(),
        t.now(),
      );

  it("de cero: pide desde el día siguiente al corte y lo del día de corte no entra", async () => {
    const t = setup({
      personal: [
        tx("C1", "2026-10-31", -1000, "Del día de corte"),
        tx("C2", "2026-11-04", -2000, "Del día siguiente en adelante"),
      ],
    });
    createAccount(
      t.db,
      {
        template: "bbva",
        name: "BBVA nómina",
        type: "ASSET",
        opening: { kind: "CUTOFF", balanceAsOf: "2026-10-31", balanceCents: 100000 },
      },
      { now: t.now(), today: "2026-11-05" },
    );
    linkTo(t, "bbva-nomina");
    const run = await t.sync.run("SCHEDULED");
    expect(run.accounts[0]).toMatchObject({
      accountId: "bbva-nomina",
      newCount: 1,
      ignoredCount: 1,
    });
    expect(t.dateFromCalls().every((d) => d !== undefined && d >= "2026-11-01")).toBe(true);
    expect(computeBalances(t.db).get("bbva-nomina")).toBe(98000);
  });

  it("con historial: una cuenta que espera su primer extracto no se sincroniza", async () => {
    const t = setup({ personal: [tx("H1", "2026-11-04", -2000, "Algo")] });
    createAccount(
      t.db,
      { template: "bbva", name: "BBVA", type: "ASSET", opening: { kind: "FROM_EXTRACT" } },
      { now: t.now(), today: "2026-11-05" },
    );
    linkTo(t, "bbva");
    const run = await t.sync.run("SCHEDULED");
    expect(run.accounts).toEqual([]);
    expect(t.dateFromCalls()).toEqual([]);
  });
});
