import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account, JournalEntry } from "@finanzas/schema";
import { AccountsResponse } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { SCHEMA_VERSION } from "../db/migrations";
import { FUND } from "../fund/config";
import { ensureFundAccount } from "../fund/setup";
import { importStatement } from "../import/importer";
import { saveAccount, saveEntry } from "../import/ledger";
import { type Manifest, parseManifest } from "../import/manifest";
import { createLoan } from "../loans/create";
import { addBank, ctx, loanInput } from "../loans/test-support";
import { createApp, makeTokenCheck, mcpAllowed } from "./app";
import { rowCounts } from "./test-support";

const TOKEN = "t".repeat(40);
const auth = (token = TOKEN) => ({ headers: { authorization: `Bearer ${token}` } });

const manifest: Manifest = parseManifest(
  JSON.stringify({
    version: 1,
    accounts: [
      {
        id: "inv",
        name: "Inversión",
        institution: "MyInvestor",
        openingDate: "2026-01-01",
        openingBalanceCents: 10000,
        openingSource: { kind: "independent", note: "prueba" },
        files: ["inv.csv"],
      },
      {
        id: "sin-importar",
        name: "Otra",
        type: "LIABILITY",
        openingDate: "2026-02-01",
        openingBalanceCents: -5000,
        openingSource: { kind: "independent", note: "prueba" },
        files: ["otra.csv"],
      },
    ],
  }),
);

const CSV =
  "Fecha de operación;Fecha de valor;Concepto;Importe;Divisa\r\n10/01/2026;10/01/2026;X;-5;EUR\r\n12/01/2026;13/01/2026;Y;2,50;EUR\r\n";

let db: Db;
let logs: string[];
beforeEach(() => {
  db = openDb(":memory:");
  logs = [];
});
afterEach(() => db.close());

const app = (extra: Partial<Parameters<typeof createApp>[0]> = {}) =>
  createApp({ db, token: TOKEN, manifest, log: (l) => logs.push(l), ...extra });

describe("GET /health", () => {
  it("responde 200 sin token, con la versión de esquema", async () => {
    const res = await app().request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, schemaVersion: SCHEMA_VERSION });
  });
});

describe("token en /api/*", () => {
  it("401 sin token, con token erróneo, corto, sin 'Bearer' o con espacios; 200 con el bueno", async () => {
    const a = app();
    const bad = [
      {},
      auth("x".repeat(40)),
      auth("t"),
      auth(`${TOKEN}x`),
      { headers: { authorization: TOKEN } },
      { headers: { authorization: `Basic ${TOKEN}` } },
      { headers: { authorization: `Bearer ${TOKEN} extra` } },
      { headers: { authorization: "Bearer " } },
    ];
    for (const init of bad) {
      const res = await a.request("/api/accounts", init);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
      expect(await res.json()).toEqual({ error: "Falta el token de acceso o no es válido." });
    }
    expect((await a.request("/api/accounts", auth())).status).toBe(200);
  });

  it("una ruta /api desconocida pide token y, con él, da 404 en JSON (nunca la web)", async () => {
    const root = mkdtempSync(join(tmpdir(), "finanzas-web-"));
    try {
      writeFileSync(join(root, "index.html"), "<h1>Finanzas</h1>");
      const a = app({ webRoot: root });
      expect((await a.request("/api/x")).status).toBe(401);
      const res = await a.request("/api/x", auth());
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toMatch(/application\/json/);
      expect(await res.json()).toEqual({ error: "No existe GET /api/x." });
      expect((await a.request("/api/accounts/1/2", { ...auth(), method: "POST" })).status).toBe(
        404,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("makeTokenCheck solo acepta 'Bearer <token>' exacto", () => {
    const check = makeTokenCheck(TOKEN);
    expect(check(`Bearer ${TOKEN}`)).toBe(true);
    expect(check(undefined)).toBe(false);
    expect(check(`bearer ${TOKEN}`)).toBe(false);
  });
});

describe("logs", () => {
  it("registran método, ruta y estado, pero ni el token, ni la consulta, ni el cuerpo", async () => {
    const a = app();
    await a.request("/api/accounts?q=secreto", auth());
    await a.request("/api/accounts", {
      method: "POST",
      body: JSON.stringify({ iban: "ES00CUERPO" }),
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    });
    expect(logs[0]).toMatch(/^GET \/api\/accounts 200 \d+ms$/);
    expect(logs[1]).toMatch(/^POST \/api\/accounts 400 \d+ms$/);
    const all = logs.join("\n");
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain("secreto");
    expect(all).not.toContain("CUERPO");
  });
});

describe("GET /api/accounts", () => {
  it("sin importar nada lista las cuentas del manifiesto con su apertura, sin la cuenta puente", async () => {
    const res = await app().request("/api/accounts", auth());
    const body = AccountsResponse.parse(await res.json());
    expect(body.accounts).toEqual([
      {
        id: "inv",
        name: "Inversión",
        type: "ASSET",
        institution: "MyInvestor",
        imported: false,
        balanceCents: 10000,
        openingBalanceCents: 10000,
        openingDate: "2026-01-01",
        lastMovementDate: null,
        inTotalCents: 10000,
      },
      {
        id: "sin-importar",
        name: "Otra",
        type: "LIABILITY",
        imported: false,
        balanceCents: -5000,
        openingBalanceCents: -5000,
        openingDate: "2026-02-01",
        lastMovementDate: null,
        inTotalCents: -5000,
      },
    ]);
  });

  it("tras importar, la cuenta sale con su saldo y su último movimiento; sin manifiesto, solo las importadas", async () => {
    importStatement(db, {
      bytes: new TextEncoder().encode(CSV),
      fileName: "inv.csv",
      manifest,
      now: "2026-11-01T10:00:00.000Z",
    });
    const body = AccountsResponse.parse(
      await (await app().request("/api/accounts", auth())).json(),
    );
    expect(
      body.accounts.map((a) => [a.id, a.imported, a.balanceCents, a.lastMovementDate]),
    ).toEqual([
      ["inv", true, 10000 - 500 + 250, "2026-01-12"],
      ["sin-importar", false, -5000, null],
    ]);

    const alone = AccountsResponse.parse(
      await (await app({ manifest: undefined }).request("/api/accounts", auth())).json(),
    );
    expect(alone.accounts.map((a) => a.id)).toEqual(["inv"]);
  });

  it("un movimiento pendiente de revisión no cuenta en el saldo (regla 10)", async () => {
    importStatement(db, {
      bytes: new TextEncoder().encode(CSV),
      fileName: "inv.csv",
      manifest,
      now: "2026-11-01T10:00:00.000Z",
    });
    db.exec(
      "UPDATE journal_entries SET status = 'PENDING_REVIEW' WHERE id IN (SELECT entry_id FROM splits WHERE amount_cents = -500)",
    );
    const body = AccountsResponse.parse(
      await (await app().request("/api/accounts", auth())).json(),
    );
    expect(body.accounts[0]?.balanceCents).toBe(10000 + 250);
  });
});

describe("GET /api/accounts con el fondo (003, P4)", () => {
  function fundBook(withPurchase: boolean) {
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
    if (!withPurchase) return;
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
    db.prepare(
      "INSERT INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES (?, '2026-10-05', 100000, 'YAHOO', 'x')",
    ).run(FUND.id);
  }
  const read = async () =>
    AccountsResponse.parse(await (await app().request("/api/accounts", auth())).json()).accounts;

  it("el fondo sale a su precio y la cuenta de efectivo con lo previsto", async () => {
    fundBook(true);
    let list = await read();
    expect(list.find((a) => a.id === FUND.accountId)).toMatchObject({
      balanceCents: 100000,
      marketValueCents: 100000,
    });
    // Sin previstas no hay proyección.
    expect(list.find((a) => a.id === FUND.cashAccountId)?.projection ?? null).toBeNull();

    db.prepare(
      "INSERT INTO fund_contribution_rules (id, fund_id, amount_cents, weekday, valid_from, paused, created_at) VALUES ('r', ?, 5000, 1, '2026-10-01', 0, 'x')",
    ).run(FUND.id);
    db.prepare(
      "INSERT INTO fund_planned_buys (id, rule_id, due_date, amount_cents, status) VALUES ('p1', 'r', '2026-10-12', 5000, 'PLANNED'), ('p2', 'r', '2026-10-19', 5000, 'CONFIRMED')",
    ).run();
    db.prepare(
      "INSERT INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES (?, '2026-10-12', 100000, 'YAHOO', 'x')",
    ).run(FUND.id);
    list = await read();
    expect(list.find((a) => a.id === FUND.cashAccountId)).toMatchObject({
      balanceCents: 100000,
      projection: { cents: 95000, plannedCount: 1 },
    });
    // 100 participaciones + 50 € a 10,0000 € (5 participaciones), a 10,0000 €.
    expect(list.find((a) => a.id === FUND.accountId)?.marketValueCents).toBe(105000);
  });

  it("sin precio el fondo no trae valor de mercado", async () => {
    fundBook(false);
    const list = await read();
    expect(list.find((a) => a.id === FUND.accountId)?.marketValueCents ?? null).toBeNull();
  });
});

describe("errores", () => {
  it("un fallo interno da 500 en JSON y el log solo lleva el mensaje", async () => {
    db.close();
    const res = await app().request("/api/accounts", auth());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Error interno del servidor." });
    expect(logs.some((l) => l.startsWith("error en GET /api/accounts:"))).toBe(true);
    db = openDb(":memory:");
  });
});

describe("web", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "finanzas-web-"));
    mkdirSync(join(root, "assets"));
    writeFileSync(join(root, "index.html"), "<h1>Finanzas</h1>");
    writeFileSync(join(root, "assets", "app.js"), "console.log(1)");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("sirve index.html en / y en las rutas de la web, y los ficheros con su tipo", async () => {
    const a = app({ webRoot: root });
    for (const path of ["/", "/cola", "/movimientos/je_1"]) {
      const res = await a.request(path);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await res.text()).toBe("<h1>Finanzas</h1>");
    }
    const js = await a.request("/assets/app.js");
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await js.text()).toBe("console.log(1)");
    const head = await a.request("/", { method: "HEAD" });
    expect(head.status).toBe(200);
  });

  it("un fichero que no existe, o fuera de la carpeta, da 404; sin web construida, 404", async () => {
    const a = app({ webRoot: root });
    expect((await a.request("/assets/no.js")).status).toBe(404);
    expect((await a.request("/..%2F..%2Fsecreto.txt")).status).toBe(404);
    expect((await a.request("/%E0%A4%A")).status).toBe(404);
    expect((await app().request("/")).status).toBe(404);
    expect((await app({ webRoot: join(root, "no-existe") }).request("/cola")).status).toBe(404);
    expect((await a.request("/", { method: "POST" })).status).toBe(404);
  });
});

describe("token del asistente MCP (encargo 001, H12)", () => {
  const MCP = "m".repeat(40);
  const mcpApp = () => app({ mcpToken: MCP });
  const call = (method: string, path: string, body?: unknown, token = MCP) =>
    mcpApp().request(path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  beforeEach(() => {
    importStatement(db, {
      bytes: new TextEncoder().encode(CSV),
      fileName: "inv.csv",
      manifest,
      now: "2026-11-01T10:00:00.000Z",
    });
  });
  const anEntry = () =>
    (db.prepare("SELECT id FROM journal_entries ORDER BY id LIMIT 1").get() as { id: string }).id;

  it("lee con GET y crea propuestas con POST /api/proposals/*: todo 2xx", async () => {
    for (const path of [
      "/api/accounts",
      "/api/entries",
      `/api/entries/${anEntry()}`,
      "/api/categories",
      "/api/review",
      "/api/proposals",
      "/api/rules",
      "/api/dashboard?month=2026-01",
      "/api/reports/spending?from=2026-01-01&to=2026-01-31",
      "/api/reports/results?from=2026-01&compare=avg3",
      "/api/stats/review-rate",
      "/api/bank/status",
    ]) {
      const res = await call("GET", path);
      expect([path, res.status]).toEqual([path, 200]);
    }
    const proposals: Array<[string, unknown]> = [
      ["/api/proposals/category", { entryId: anEntry(), categoryId: "salud", reason: "x" }],
      ["/api/proposals/flag", { entryId: anEntry(), reason: "x" }],
      [
        "/api/proposals/rule",
        {
          match: { field: "description", operator: "EQUALS", value: "X" },
          categoryId: "salud",
          reason: "x",
        },
      ],
    ];
    for (const [path, body] of proposals) {
      const res = await call("POST", path, body);
      expect([path, res.status]).toEqual([path, 201]);
    }
  });

  it("cualquier otra escritura da 403 y no toca nada; con el token del usuario, sí pasa", async () => {
    const id = anEntry();
    const before = rowCounts(db);
    const entriesBefore = db.prepare("SELECT * FROM journal_entries ORDER BY id").all();
    const writes: Array<[string, string, unknown?]> = [
      ["PATCH", `/api/entries/${id}`, { categoryId: "salud" }],
      ["POST", `/api/review/${id}/confirm`],
      ["POST", `/api/review/${id}/correct`, { categoryId: "salud", applyToGroup: true }],
      ["POST", `/api/review/${id}/ignore`],
      ["POST", "/api/review/proposals/x/accept"],
      ["POST", "/api/review/transfers/x/confirm"],
      [
        "POST",
        "/api/rules",
        {
          match: { field: "description", operator: "EQUALS", value: "X" },
          action: { categoryId: "salud" },
        },
      ],
      ["POST", "/api/rules/x/apply"],
      ["POST", "/api/imports"],
      ["POST", "/api/categories", { name: "Nueva", kind: "EXPENSE" }],
      ["DELETE", "/api/categories/salud"],
      ["DELETE", "/api/rules/x"],
      ["PUT", "/api/entries"],
      ["POST", "/api/ingest/events", { device: "x", events: [] }],
      ["POST", "/api/bank/sync"],
      ["POST", "/api/bank/bbva/authorize", {}],
      // Resolver propuestas es cosa del usuario, aunque la ruta empiece por /api/proposals/.
      ["POST", "/api/proposals/rule/x/accept"],
      ["POST", "/api/proposals/rule/x/reject"],
      ["POST", "/api/proposals/category/x/accept"],
      ["POST", "/api/proposals/category/x/reject"],
      ["POST", "/api/proposals/category/"],
      ["PATCH", "/api/proposals/category", {}],
      // Del resto de los préstamos, solo se puede simular (encargo 009, H6).
      ["POST", "/api/loans", {}],
      ["POST", "/api/loans/preview", {}],
      ["POST", "/api/loans/x/rate", {}],
      ["POST", "/api/loans/x/balance", {}],
      ["POST", "/api/loans/x/home", {}],
      ["POST", "/api/loans/x/simulate/otra", {}],
      ["POST", "/api/loans/simulate", {}],
      ["PUT", "/api/loans/x/simulate", {}],
    ];
    for (const [method, path, body] of writes) {
      const res = await call(method, path, body);
      expect([method, path, res.status]).toEqual([method, path, 403]);
      expect(((await res.json()) as { error: string }).error).toMatch(/solo puede leer y proponer/);
    }
    expect(rowCounts(db)).toEqual(before);
    expect(db.prepare("SELECT * FROM journal_entries ORDER BY id").all()).toEqual(entriesBefore);
    // El token del usuario sigue pudiendo escribir en la misma app.
    const res = await call("PATCH", `/api/entries/${id}`, { categoryId: "salud" }, TOKEN);
    expect(res.status).toBe(200);
  });

  it("perfil del asistente: con el token del MCP, GET da 200 y PUT da 403 sin guardar nada", async () => {
    const read = await call("GET", "/api/assistant/profile");
    expect(read.status).toBe(200);
    const write = await call("PUT", "/api/assistant/profile", { written: "x" });
    expect(write.status).toBe(403);
    expect(db.prepare("SELECT COUNT(*) AS n FROM assistant_profile").get()).toEqual({ n: 0 });
    // El token del usuario sí puede.
    const own = await call("PUT", "/api/assistant/profile", { written: "x" }, TOKEN);
    expect(own.status).toBe(200);
  });

  it("sin FINANZAS_MCP_TOKEN, ese token no vale para nada (401)", async () => {
    const res = await app().request("/api/accounts", auth(MCP));
    expect(res.status).toBe(401);
  });

  it("mcpAllowed: GET y HEAD sí; POST solo a las tres rutas de crear propuestas", () => {
    expect(mcpAllowed("GET", "/api/review")).toBe(true);
    expect(mcpAllowed("HEAD", "/api/review")).toBe(true);
    expect(mcpAllowed("POST", "/api/proposals/category")).toBe(true);
    expect(mcpAllowed("POST", "/api/proposals/flag")).toBe(true);
    expect(mcpAllowed("POST", "/api/proposals/rule")).toBe(true);
    expect(mcpAllowed("POST", "/api/proposals/rules")).toBe(false);
    expect(mcpAllowed("POST", "/api/proposals/rule/1/accept")).toBe(false);
    expect(mcpAllowed("OPTIONS", "/api/review")).toBe(false);
  });

  it("mcpAllowed (009): simular una amortización sí; el resto de POST de préstamos no", () => {
    expect(mcpAllowed("POST", "/api/loans/hipoteca/simulate")).toBe(true);
    for (const path of [
      "/api/loans/x/rate",
      "/api/loans/x/balance",
      "/api/loans/x/home",
      "/api/loans",
      "/api/loans/preview",
      "/api/loans//simulate",
      "/api/loans/a/b/simulate",
      "/api/loans/x/simulate/",
    ]) {
      expect([path, mcpAllowed("POST", path)]).toEqual([path, false]);
    }
    expect(mcpAllowed("PUT", "/api/loans/x/simulate")).toBe(false);
    expect(mcpAllowed("GET", "/api/reports/results")).toBe(true);
  });

  it("con el token del MCP, simular da 200 y no cambia ninguna fila del libro ni de los préstamos", async () => {
    addBank(db);
    const { id } = createLoan(db, loanInput(), ctx());
    const sums: Record<string, string> = {
      journal_entries: "0",
      splits: "SUM(amount_cents)",
      loans: "SUM(principal_cents)",
      loan_events: "SUM(COALESCE(amount_cents, 0))",
    };
    const snapshot = () =>
      Object.entries(sums).map(([table, sum]) =>
        db.prepare(`SELECT COUNT(*) AS n, ${sum} AS total FROM ${table}`).get(),
      );
    const before = snapshot();
    const rowsBefore = rowCounts(db);
    const res = await call("POST", `/api/loans/${id}/simulate`, {
      amountCents: 1_000_000,
      on: "2026-12-01",
      mode: "REDUCE_TERM",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveProperty("savedInterestCents");
    expect(snapshot()).toEqual(before);
    expect(rowCounts(db)).toEqual(rowsBefore);
    expect((before[2] as { n: number }).n).toBe(1);
  });
});
