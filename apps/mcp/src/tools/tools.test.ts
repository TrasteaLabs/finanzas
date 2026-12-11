/**
 * El MCP de punta a punta (encargo 001, H11 y H12): un cliente MCP real (en memoria) habla con el
 * servidor, y este con una API simulada por HTTP que apunta cada petición.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
// Esquema cualquiera para los intentos que nunca llegan a tener respuesta.
import { ApiError as ApiErrorSchema } from "@finanzas/schema/api";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiError, createApiClient } from "../api-client";
import { createMcpServer } from "../server";
import {
  bigEntries,
  bigFund,
  bigLoan,
  bigLoanSummary,
  bigNetWorth,
  bigPlan,
  bigReview,
} from "./big-book.fixtures";
import { MAX_TOOL_CHARS, NORMAL_TOOL_CHARS } from "./budget";

const TOKEN = "m".repeat(40);
const NOW = "2026-11-02T09:00:00.000Z";

interface Seen {
  method: string;
  path: string;
  query: Record<string, string>;
  auth: string | undefined;
  body: unknown;
}

const entry = {
  id: "je_1",
  type: "WITHDRAWAL",
  status: "POSTED",
  occurredAt: "2026-10-03T10:00:00.000Z",
  effectiveDate: "2026-10-03",
  description: "MERCADONA",
  accountId: "a",
  amountCents: -123456,
  counterpartAccountId: "sin-categoria-gastos",
  categoryId: null,
  categorySource: null,
  ruleId: null,
  reviewedAt: null,
};
const entryProposal = {
  id: "cp_1",
  kind: "CATEGORY",
  categoryId: "supermercado",
  reason: "x",
  status: "PENDING",
  createdAt: NOW,
  entry,
};
const ruleProposal = {
  id: "rp_1",
  match: { field: "description", operator: "CONTAINS", value: "MERCADONA" },
  categoryId: "supermercado",
  reason: "x",
  status: "PENDING",
  createdAt: NOW,
};

/** Respuestas de la API simulada, por `MÉTODO ruta`. */
const ROUTES: Record<string, [number, unknown]> = {
  "GET /api/accounts": [
    200,
    {
      accounts: [
        {
          id: "a",
          name: "Cuenta A",
          type: "ASSET",
          openingBalanceCents: 100000,
          openingDate: "2026-01-01",
          imported: true,
          balanceCents: 250075,
          lastMovementDate: "2026-10-03",
        },
      ],
    },
  ],
  "GET /api/entries": [200, { entries: [entry], nextCursor: null }],
  "GET /api/reports/spending": [
    200,
    {
      from: "2026-10-01",
      to: "2026-10-31",
      categories: [
        {
          categoryId: "supermercado",
          name: "Supermercado",
          kind: "EXPENSE",
          parentId: "comida",
          totalCents: 4500,
        },
      ],
      totals: { expenseCents: 4500, incomeCents: 0 },
    },
  ],
  "GET /api/review": [
    200,
    {
      uncategorized: [],
      pending: [],
      transfers: [],
      matches: [],
      notifications: [],
      months: [],
      aiBudgetReached: false,
    },
  ],
  "GET /api/categories": [
    200,
    {
      categories: [
        {
          id: "comida",
          name: "Comida",
          kind: "EXPENSE",
          color: "#66bb6a",
          archived: false,
          position: 1,
        },
      ],
    },
  ],
  "GET /api/bills": [
    200,
    {
      month: "2026-10",
      today: "2026-10-15",
      dataAt: null,
      bills: [],
      loans: [],
      own: [],
      totals: {
        bills: { paidCents: 12345, leftCents: 4290 },
        all: { paidCents: 12345, leftCents: 4290 },
      },
      upcoming: [],
      proposalsCount: 0,
      payday: null,
      free: null,
      historyMonths: 12,
    },
  ],
  "GET /api/reports/results": [
    200,
    {
      from: "2026-10-01",
      to: "2026-10-31",
      partial: false,
      totals: {
        incomeCents: 250000,
        expenseCents: 25000,
        savingsCents: 225000,
        savingsRatePct: 90,
      },
      groups: [],
      compare: null,
      note: "No hay datos de septiembre de 2026 para comparar.",
      dataFrom: "2026-10-01",
    },
  ],
  "GET /api/assistant/profile": [
    200,
    {
      written: "Cobro a final de mes.",
      updatedAt: NOW,
      generated: {
        accounts: [{ name: "Cuenta de ejemplo", type: "ASSET" }],
        loans: [],
        fund: null,
        pias: null,
        home: null,
        paydayDay: 28,
        billsCount: 3,
        dataFrom: "2025-01-01",
        lastMovementOn: "2026-11-01",
      },
      text: "Perfil del usuario a 2026-11-02.\n\nLo que ha escrito el usuario:\nCobro a final de mes.\n\nLo que tiene (sin cifras: pídelas con las herramientas):\n- Cuentas: Cuenta de ejemplo (dinero).",
    },
  ],
  "GET /api/net-worth": [200, { ...bigNetWorth, assets: bigNetWorth.assets.slice(10, 12) }],
  "GET /api/loans": [200, [bigLoanSummary]],
  "GET /api/loans/hipoteca": [200, bigLoan],
  "GET /api/fund": [200, { ...bigFund, planned: bigFund.planned.slice(0, 2) }],
  "POST /api/loans/hipoteca/simulate": [
    200,
    {
      before: { paymentCents: 63000, endsOn: "2050-12-31", interestLeftCents: 5000000 },
      after: { paymentCents: 63000, endsOn: "2048-06-30", interestLeftCents: 4200000 },
      savedInterestCents: 800000,
      installmentsSaved: 30,
      feeCents: 5000,
      feeIsMax: true,
      paysOff: false,
    },
  ],
  "POST /api/proposals/category": [201, { proposal: entryProposal }],
  "POST /api/proposals/flag": [
    201,
    { proposal: { ...entryProposal, kind: "FLAG", categoryId: null } },
  ],
  "POST /api/proposals/rule": [201, { proposal: ruleProposal }],
};

let http: Server;
let seen: Seen[];
let client: Client;
/** Fuerza la respuesta de la API simulada para la siguiente petición. */
let override: [number, unknown] | undefined;
/** Respuestas que sustituyen a las de ROUTES (por `MÉTODO ruta`), y rutas que dan 404. */
let routeOverrides: Record<string, [number, unknown]>;
let missing: Set<string>;

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text === "" ? undefined : JSON.parse(text);
}

beforeEach(async () => {
  seen = [];
  override = undefined;
  routeOverrides = {};
  missing = new Set();
  http = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    seen.push({
      method: req.method ?? "",
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      auth: req.headers.authorization,
      body: await readBody(req),
    });
    const key = `${req.method} ${url.pathname}`;
    const found = missing.has(key) ? undefined : (override ?? routeOverrides[key] ?? ROUTES[key]);
    const [status, body] = found ?? [404, { error: "No existe." }];
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;
  const api = createApiClient({ baseUrl: `http://127.0.0.1:${port}/`, token: TOKEN });
  const server = createMcpServer(api);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
});

afterEach(async () => {
  await client.close();
  await new Promise<void>((resolve) => http.close(() => resolve()));
});

const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as CallToolResult;
const textOf = (r: CallToolResult) => (r.content[0] as { type: "text"; text: string }).text;
const jsonOf = (r: CallToolResult) => JSON.parse(textOf(r)) as Record<string, unknown>;

describe("lista de herramientas", () => {
  it("es exactamente la del plan, y solo las de propuesta no son de lectura", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "flag_for_review",
        "get_balances",
        "get_goals",
        "get_investments",
        "get_loans",
        "get_net_worth",
        "get_profile",
        "get_results",
        "get_review_queue",
        "list_alerts",
        "list_bills",
        "list_categories",
        "list_movements",
        "propose_category",
        "propose_rule",
        "simulate_prepayment",
        "spending_by_category",
      ].sort(),
    );
    const writers = tools.filter((t) => t.annotations?.readOnlyHint !== true).map((t) => t.name);
    expect(writers.sort()).toEqual(["flag_for_review", "propose_category", "propose_rule"]);
    expect(tools.every((t) => t.annotations?.destructiveHint === false)).toBe(true);
  });
});

describe("get_profile (encargo 009, P2)", () => {
  it("llama a GET /api/assistant/profile y devuelve el texto tal cual, no un JSON", async () => {
    const result = await call("get_profile");
    expect(result.isError ?? false).toBe(false);
    expect(seen).toEqual([
      {
        method: "GET",
        path: "/api/assistant/profile",
        query: {},
        auth: `Bearer ${TOKEN}`,
        body: undefined,
      },
    ]);
    const text = textOf(result);
    expect(text.startsWith("Perfil del usuario a 2026-11-02.")).toBe(true);
    expect(text).toContain("Cobro a final de mes.");
    expect(() => JSON.parse(text)).toThrow();
    expect(text).not.toContain("generated");
  });

  it("si la API falla, el error sale en lenguaje llano", async () => {
    routeOverrides["GET /api/assistant/profile"] = [500, { error: "Algo falló." }];
    const result = await call("get_profile");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/Algo falló/);
  });
});

const alertView = (
  id: number,
  level: "IMPORTANT" | "INFO",
  over: Record<string, unknown> = {},
) => ({
  id,
  key: `k${id}`,
  type: "BILL_LATE",
  level,
  state: "OPEN",
  createdOn: "2026-11-01",
  facts: {
    type: "BILL_LATE",
    billId: `b${id}`,
    billName: `Recibo ${id}`,
    dueOn: "2026-10-30",
    expectedCents: 4290,
  },
  ...over,
});
const alertsOf = (open: unknown[]) => ({
  open,
  recent: [],
  importantCount: 0,
  lastRunAt: null,
  allOff: false,
});
const weekOf = {
  weekStart: "2026-10-26",
  notified: true,
  facts: {
    weekStart: "2026-10-26",
    weekEnd: "2026-11-01",
    spentCents: 5000,
    avg4Cents: 4000,
    billsPaid: { count: 1, cents: 1000 },
    billsComing: { count: 0, cents: 0 },
    alertsCreated: 1,
    alertsOpen: 1,
    netChangeCents: null,
    good: [],
  },
};

describe("get_goals (encargo 010, P3, H16)", () => {
  const plan = {
    shared: {
      accountId: "ahorro",
      name: "Común",
      balanceCents: 100_000,
      savedCents: 60_000,
      freeCents: 40_000,
      usedCents: 0,
    },
    candidates: [],
    goals: [
      {
        id: "g1",
        name: "Viaje",
        targetCents: 100_000,
        savedCents: 60_000,
        dueOn: null,
        pct: 60,
        done: false,
        overdue: false,
        perMonthCents: null,
        leftCents: 40_000,
      },
    ],
    cap: {
      on: false,
      cents: null,
      suggestedCents: 90_000,
      spentCents: 0,
      leftCents: 0,
      pct: 0,
      state: "OK",
      daysLeft: 10,
      perDayCents: null,
      period: {
        month: "2026-11",
        from: "2026-11-01",
        to: "2026-11-30",
        kind: "CALENDAR",
        late: false,
        expectedOn: null,
        note: null,
      },
    },
  };

  it("lee GET /api/plan y no escribe nada", async () => {
    routeOverrides["GET /api/plan"] = [200, plan];
    const r = jsonOf(await call("get_goals")) as {
      sharedAccount: { name: string; freeCents: number; freeText: string };
      goals: { name: string; pct: number }[];
      cap: { on: boolean; suggestedCents: number };
    };
    expect(seen.map((s) => [s.method, s.path])).toEqual([["GET", "/api/plan"]]);
    expect(seen[0]?.auth).toBe(`Bearer ${TOKEN}`);
    expect(r.sharedAccount).toMatchObject({
      name: "Común",
      freeCents: 40_000,
      freeText: "400,00 €",
    });
    expect(r.goals).toEqual([expect.objectContaining({ name: "Viaje", pct: 60 })]);
    expect(r.cap).toMatchObject({ on: false, suggestedCents: 90_000 });
  });

  it("con el techo puesto da lo gastado y el estado con palabra", async () => {
    routeOverrides["GET /api/plan"] = [
      200,
      {
        ...plan,
        cap: {
          ...plan.cap,
          on: true,
          cents: 100_000,
          spentCents: 95_000,
          leftCents: 5_000,
          pct: 95,
          state: "NEAR",
        },
      },
    ];
    const r = jsonOf(await call("get_goals")) as { cap: { state: string; spentCents: number } };
    expect(r.cap).toMatchObject({ state: "Al límite", spentCents: 95_000 });
  });

  it("sin cuenta común: lo dice y da las candidatas", async () => {
    routeOverrides["GET /api/plan"] = [
      200,
      { ...plan, shared: null, candidates: [{ accountId: "a", name: "Ahorro" }] },
    ];
    const r = jsonOf(await call("get_goals")) as {
      sharedAccount: { note: string; candidates: string[] };
    };
    expect(r.sharedAccount.candidates).toEqual(["Ahorro"]);
  });

  it("sin nada configurado, una frase", async () => {
    routeOverrides["GET /api/plan"] = [
      200,
      { ...plan, shared: null, goals: [], cap: { ...plan.cap, on: false } },
    ];
    const text = textOf(await call("get_goals"));
    expect(text).toContain("No hay cuenta común, objetivos ni techo de gasto configurados.");
  });

  it("un error de la API sale en lenguaje llano", async () => {
    routeOverrides["GET /api/plan"] = [500, { error: "Algo falló." }];
    const result = await call("get_goals");
    expect(result.isError).toBe(true);
  });

  it("con 50 objetivos cabe en 20.000 caracteres", async () => {
    routeOverrides["GET /api/plan"] = [200, bigPlan];
    const text = textOf(await call("get_goals"));
    expect(text.length).toBeLessThanOrEqual(MAX_TOOL_CHARS);
  });
});

describe("list_alerts (encargo 009, P3)", () => {
  it("lee /api/alerts y /api/alerts/week con GET, con frases y el resumen de la semana", async () => {
    routeOverrides["GET /api/alerts"] = [
      200,
      alertsOf([alertView(1, "IMPORTANT"), alertView(2, "INFO")]),
    ];
    routeOverrides["GET /api/alerts/week"] = [200, weekOf];
    const result = await call("list_alerts");
    expect(result.isError ?? false).toBe(false);
    expect(seen.map((s) => [s.method, s.path])).toEqual([
      ["GET", "/api/alerts"],
      ["GET", "/api/alerts/week"],
    ]);
    const r = jsonOf(result) as unknown as {
      open: Array<{ level: string; title: string; createdOn: string }>;
      week: { lines: string[] } | null;
    };
    expect(r.open.map((a) => a.level)).toEqual(["IMPORTANT", "INFO"]);
    expect(r.open[0]?.title).toBe("El recibo de Recibo 1 no ha llegado");
    expect(r.open[0]?.createdOn).toBe("2026-11-01");
    expect(r.week?.lines.length).toBeGreaterThanOrEqual(4);
  });

  it("sin resumen de la semana, solo los avisos", async () => {
    routeOverrides["GET /api/alerts"] = [200, alertsOf([alertView(1, "INFO")])];
    routeOverrides["GET /api/alerts/week"] = [200, null];
    const r = jsonOf(await call("list_alerts")) as { open: unknown[]; week: unknown };
    expect(r.open).toHaveLength(1);
    expect(r.week).toBeNull();
  });

  it("sin avisos abiertos ni semana: «No hay avisos abiertos»", async () => {
    routeOverrides["GET /api/alerts"] = [200, alertsOf([])];
    routeOverrides["GET /api/alerts/week"] = [200, null];
    expect(textOf(await call("list_alerts"))).toBe("No hay avisos abiertos.");
  });

  it("con 30 avisos cabe en 20.000 caracteres", async () => {
    routeOverrides["GET /api/alerts"] = [
      200,
      alertsOf(
        Array.from({ length: 30 }, (_, i) => alertView(i + 1, i < 5 ? "IMPORTANT" : "INFO")),
      ),
    ];
    routeOverrides["GET /api/alerts/week"] = [200, weekOf];
    const text = textOf(await call("list_alerts"));
    expect(text.length).toBeLessThanOrEqual(MAX_TOOL_CHARS);
  });

  it("un 404 de la API: «Aún no hay avisos en el servidor»", async () => {
    missing.add("GET /api/alerts");
    expect(textOf(await call("list_alerts"))).toBe("Aún no hay avisos en el servidor.");
  });

  it("nunca descarta nada: solo hace GET", async () => {
    routeOverrides["GET /api/alerts"] = [200, alertsOf([alertView(1, "IMPORTANT")])];
    routeOverrides["GET /api/alerts/week"] = [200, null];
    await call("list_alerts");
    expect(seen.every((s) => s.method === "GET" && !s.path.includes("dismiss"))).toBe(true);
  });
});

describe("herramientas de lectura", () => {
  it("cada una llama a su ruta con GET y el token, y añade el importe en texto", async () => {
    const cases: Array<[string, Record<string, unknown>, string, Record<string, string>]> = [
      ["get_balances", {}, "/api/accounts", {}],
      [
        "list_movements",
        { from: "2026-10-01", to: "2026-10-31", categoryId: "none", q: "merca", limit: 30 },
        "/api/entries",
        { from: "2026-10-01", to: "2026-10-31", categoryId: "none", q: "merca", limit: "30" },
      ],
      [
        "spending_by_category",
        { from: "2026-10-01", to: "2026-10-31" },
        "/api/reports/spending",
        { from: "2026-10-01", to: "2026-10-31" },
      ],
      ["get_review_queue", { month: "2026-10" }, "/api/review", { month: "2026-10" }],
      ["list_categories", {}, "/api/categories", {}],
      ["list_bills", {}, "/api/bills", {}],
      ["list_bills", { month: "2026-10" }, "/api/bills", { month: "2026-10" }],
    ];
    for (const [name, args, path, query] of cases) {
      seen = [];
      const result = await call(name, args);
      expect([name, result.isError ?? false]).toEqual([name, false]);
      expect(seen).toEqual([
        { method: "GET", path, query, auth: `Bearer ${TOKEN}`, body: undefined },
      ]);
    }
    const balances = jsonOf(await call("get_balances"));
    expect(balances.accounts).toEqual([
      expect.objectContaining({ balanceCents: 250075, balanceText: "2.500,75 €" }),
    ]);
    const movements = jsonOf(await call("list_movements"));
    expect(movements.entries).toEqual([
      expect.objectContaining({ amountCents: -123456, amountText: "-1.234,56 €" }),
    ]);
    const bills = jsonOf(await call("list_bills"));
    expect(bills.totals).toMatchObject({
      bills: { paidCents: 12345, paidText: "123,45 €", leftText: "42,90 €" },
    });
    // Sin límite, 20 por defecto.
    await call("list_movements");
    expect(seen.at(-1)?.query).toEqual({ limit: "20" });
  });

  it("list_movements devuelve la marca «fuera del análisis» y la describe (encargo 020)", async () => {
    routeOverrides["GET /api/entries"] = [
      200,
      { entries: [{ ...entry, excludedFromAnalysis: true }], nextCursor: null },
    ];
    const movements = jsonOf(await call("list_movements"));
    expect(movements.entries).toEqual([expect.objectContaining({ excludedFromAnalysis: true })]);
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === "list_movements")?.description).toContain(
      "excludedFromAnalysis",
    );
  });

  it("ninguna herramienta que escribe acepta «excludedFromAnalysis» (encargo 020)", async () => {
    const { tools } = await client.listTools();
    const writers = tools.filter((t) => t.annotations?.readOnlyHint !== true);
    expect(writers.length).toBeGreaterThan(0);
    for (const tool of writers) {
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain("excludedFromAnalysis");
    }
  });

  it("valida la entrada antes de llamar a la API", async () => {
    const bad: Array<[string, Record<string, unknown>]> = [
      ["list_movements", { limit: 31 }],
      ["list_movements", { limit: 200 }],
      ["get_review_queue", { section: "otra" }],
      ["get_review_queue", { cursor: "20" }],
      ["get_review_queue", { section: "pending", cursor: "x" }],
      ["get_results", {}],
      ["get_results", { from: "2026-10", to: "2026-09" }],
      ["get_results", { from: "2024-01", to: "2026-01" }],
      ["get_results", { from: "2026-10", compare: "raro" }],
      ["get_loans", { year: 2030 }],
      ["get_loans", { loanId: "hipoteca", inventado: 1 }],
      ["simulate_prepayment", { loanId: "hipoteca", amountCents: 100, on: "2026-12-01" }],
      ["simulate_prepayment", { amountCents: 100, on: "2026-12-01", mode: "REDUCE_TERM" }],
      [
        "simulate_prepayment",
        { loanId: "h", amountCents: -1, on: "2026-12-01", mode: "REDUCE_TERM" },
      ],
      ["get_net_worth", { x: 1 }],
      ["get_investments", { x: 1 }],
      ["list_movements", { from: "octubre" }],
      ["list_movements", { inventado: 1 }],
      ["spending_by_category", { from: "2026-10-01" }],
      ["spending_by_category", { from: "2026-10-31", to: "2026-10-01" }],
      ["get_review_queue", { month: "2026-13" }],
      ["list_bills", { month: "octubre" }],
      ["list_bills", { inventado: 1 }],
    ];
    for (const [name, args] of bad) {
      const result = await call(name, args);
      expect([name, result.isError]).toEqual([name, true]);
    }
    expect(seen).toEqual([]);
  });

  it("un error de la API llega a Claude en lenguaje llano", async () => {
    override = [401, { error: "Falta el token de acceso o no es válido." }];
    const result = await call("get_balances");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Error 401: Falta el token de acceso o no es válido.");
  });

  it("una respuesta que no cumple el contrato se trata como error", async () => {
    override = [200, { accounts: "no" }];
    const result = await call("get_balances");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toMatch(/respuesta inesperada/);
  });
});

describe("herramientas que resumen (encargo 009)", () => {
  it("get_results llama a su ruta con la consulta y devuelve lo de la API", async () => {
    const result = jsonOf(await call("get_results", { from: "2026-10" }));
    expect(seen).toEqual([
      {
        method: "GET",
        path: "/api/reports/results",
        query: { from: "2026-10", compare: "previous" },
        auth: `Bearer ${TOKEN}`,
        body: undefined,
      },
    ]);
    expect(result.totals).toMatchObject({ savingsCents: 225000, savingsText: "2.250,00 €" });
    expect(result.note).toBe("No hay datos de septiembre de 2026 para comparar.");
    seen = [];
    await call("get_results", { from: "2026-01", to: "2026-10", compare: "avg3" });
    expect(seen[0]?.query).toEqual({ from: "2026-01", to: "2026-10", compare: "avg3" });
  });

  it("get_net_worth resume: partidas con fecha, préstamos con mi parte y los pagados solo por nombre", async () => {
    routeOverrides["GET /api/net-worth"] = [
      200,
      { ...bigNetWorth, paidOff: [{ ...bigLoanSummary, name: "Préstamo pagado" }] },
    ];
    const w = jsonOf(await call("get_net_worth"));
    expect(w).toMatchObject({ netCents: 9_000_000, previousNetCents: 8_900_000, dataAt: NOW });
    expect((w.assets as unknown[])[0]).toEqual({
      kind: "ACCOUNTS",
      name: "Cuenta de ejemplo 1",
      valueCents: 100_000,
      valueText: "1.000,00 €",
      asOf: null,
      stale: false,
    });
    expect((w.loans as Array<Record<string, unknown>>)[0]).toMatchObject({
      name: "Hipoteca de ejemplo",
      myPendingCents: 6_000_000,
      sharePct: 50,
      paidPct: 20,
      endsOn: "2050-12-31",
    });
    expect(w.paidOff).toEqual(["Préstamo pagado"]);
    expect(JSON.stringify(w)).not.toMatch(/"id"|"note"|loanIds/);
  });

  it("get_loans sin id: cada préstamo con sus intereses y sin el cuadro", async () => {
    const loans = JSON.parse(textOf(await call("get_loans"))) as Array<Record<string, unknown>>;
    expect(seen.map((s) => s.path)).toEqual(["/api/loans", "/api/loans/hipoteca"]);
    expect(loans).toHaveLength(1);
    expect(loans[0]).toMatchObject({
      id: "hipoteca",
      myPendingCents: 6_000_000,
      interestPaidCents: 2_000_000,
      interestLeftText: "50.000,00 €",
    });
    expect(loans[0]).not.toHaveProperty("rows");
    expect(loans[0]).not.toHaveProperty("terms");
  });

  it("get_loans con id da las 12 cuotas siguientes y, con year, las de ese año; nunca el cuadro entero", async () => {
    const one = jsonOf(await call("get_loans", { loanId: "hipoteca" }));
    const next = one.nextRows as Array<{ n: number }>;
    expect(next).toHaveLength(12);
    expect(next[0]?.n).toBe(71);
    expect(one).not.toHaveProperty("rows");
    expect(one).not.toHaveProperty("yearRows");
    const withYear = jsonOf(await call("get_loans", { loanId: "hipoteca", year: 2030 }));
    const yearRows = withYear.yearRows as Array<{ dueOn: string }>;
    expect(yearRows).toHaveLength(12);
    expect(yearRows.every((r) => r.dueOn.startsWith("2030-"))).toBe(true);
    expect(seen.at(-1)?.path).toBe("/api/loans/hipoteca");
  });

  it("simulate_prepayment hace POST a simulate con el cuerpo, sin loanId, y devuelve la cifra de la API", async () => {
    const result = jsonOf(
      await call("simulate_prepayment", {
        loanId: "hipoteca",
        amountCents: 1_000_000,
        on: "2026-12-01",
        mode: "REDUCE_TERM",
      }),
    );
    expect(seen).toEqual([
      {
        method: "POST",
        path: "/api/loans/hipoteca/simulate",
        query: {},
        auth: `Bearer ${TOKEN}`,
        body: { amountCents: 1_000_000, on: "2026-12-01", mode: "REDUCE_TERM" },
      },
    ]);
    expect(result).toMatchObject({ savedInterestCents: 800000, savedInterestText: "8.000,00 €" });
  });

  it("get_investments: el fondo sin participaciones, la regla, las previstas y el PIAS", async () => {
    const r = jsonOf(await call("get_investments"));
    expect(seen.map((s) => s.path)).toEqual(["/api/fund", "/api/net-worth"]);
    const fund = r.fund as { position: Record<string, unknown>; plannedCount: number };
    expect(fund.position).toMatchObject({ valueCents: 3_000_000, gainBasisPoints: 2_000 });
    expect(fund.position).not.toHaveProperty("unitsE6");
    expect(fund.position).not.toHaveProperty("plannedUnitsE6");
    expect(fund.plannedCount).toBe(2);
    expect(r.pias).toMatchObject({
      name: "PIAS de ejemplo",
      valueCents: 2_000_000,
      asOf: "2026-09-30",
    });
  });

  it("get_investments sin fondo da el PIAS, y sin nada da una frase (no un error)", async () => {
    missing.add("GET /api/fund");
    routeOverrides["GET /api/net-worth"] = [200, bigNetWorth];
    const onlyPias = jsonOf(await call("get_investments"));
    expect(onlyPias.fund).toBeNull();
    expect(onlyPias.pias).toMatchObject({ name: "PIAS de ejemplo" });
    routeOverrides["GET /api/net-worth"] = [
      200,
      { ...bigNetWorth, assets: bigNetWorth.assets.slice(0, 2) },
    ];
    const none = await call("get_investments");
    expect(none.isError ?? false).toBe(false);
    expect(textOf(none)).toBe("No hay fondo de inversión ni PIAS en el libro.");
  });

  it("get_investments con un error de la API que no es 404 lo deja pasar", async () => {
    routeOverrides["GET /api/fund"] = [500, { error: "Fallo." }];
    const result = await call("get_investments");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Error 500: Fallo.");
  });
});

describe("get_review_queue: resumen y páginas (encargo 009, H2)", () => {
  beforeEach(() => {
    routeOverrides["GET /api/review"] = [200, bigReview];
  });

  it("sin section da los recuentos y los 20 comercios con más movimientos, sin listas", async () => {
    const text = textOf(await call("get_review_queue", { month: "2026-10" }));
    const r = JSON.parse(text) as {
      counts: Record<string, number>;
      topGroups: Array<Record<string, unknown>>;
      months: unknown[];
      aiBudgetReached: boolean;
      hint: string;
    };
    expect(seen[0]?.query).toEqual({ month: "2026-10" });
    expect(r.counts).toEqual({
      uncategorizedGroups: 300,
      uncategorizedEntries: 600,
      pending: 0,
      transfers: 30,
      matches: 0,
      notifications: 40,
      fund: 0,
      loans: 0,
    });
    expect(r.topGroups).toHaveLength(20);
    expect(r.topGroups[0]).toMatchObject({
      merchant: "comercio 1",
      count: 2,
      proposal: { categoryId: "supermercado" },
    });
    expect(r.topGroups[0]).not.toHaveProperty("entries");
    expect(r.months).toHaveLength(2);
    expect(r.aiBudgetReached).toBe(false);
    expect(r.hint).toMatch(/section/);
    expect(text.length).toBeLessThanOrEqual(NORMAL_TOOL_CHARS);
  });

  it("con section da páginas de 20 y un nextCursor; los grupos, con 5 movimientos como mucho", async () => {
    routeOverrides["GET /api/review"] = [
      200,
      {
        ...bigReview,
        uncategorized: bigReview.uncategorized.map((g, i) =>
          i === 0 ? { ...g, count: 8, entries: Array.from({ length: 8 }, () => g.entries[0]) } : g,
        ),
      },
    ];
    const first = jsonOf(await call("get_review_queue", { section: "uncategorized" })) as {
      section: string;
      total: number;
      items: Array<{ merchant: string; entries: unknown[]; count: number }>;
      nextCursor: string | null;
    };
    expect(first).toMatchObject({ section: "uncategorized", total: 300 });
    // Hasta 20 por página y, si no caben en el tamaño, menos: el cursor sigue donde se quedó.
    expect(first.items.length).toBeGreaterThan(5);
    expect(first.items.length).toBeLessThanOrEqual(20);
    expect(first.nextCursor).toBe(String(first.items.length));
    expect(first.items[0]).toMatchObject({ merchant: "comercio 1", count: 8 });
    expect(first.items[0]?.entries).toHaveLength(5);
    const second = jsonOf(
      await call("get_review_queue", { section: "uncategorized", cursor: first.nextCursor ?? "" }),
    ) as unknown as { items: Array<{ merchant: string }>; nextCursor: string | null };
    expect(second.items[0]?.merchant).toBe(`comercio ${first.items.length + 1}`);
    // Se recorre toda la lista de 300 grupos sin saltarse ninguno.
    let cursor: string | null = "0";
    const merchants: string[] = [];
    while (cursor !== null) {
      const page = jsonOf(
        await call("get_review_queue", { section: "uncategorized", cursor }),
      ) as unknown as { items: Array<{ merchant: string }>; nextCursor: string | null };
      merchants.push(...page.items.map((g) => g.merchant));
      cursor = page.nextCursor;
    }
    expect(merchants).toEqual(Array.from({ length: 300 }, (_, i) => `comercio ${i + 1}`));
  });

  it("las demás secciones también paginan: nada se salta y cada página cabe", async () => {
    type Page = { total: number; items: Array<{ id: string }>; nextCursor: string | null };
    for (const [section, total] of [
      ["transfers", 30],
      ["notifications", 40],
      ["pending", 0],
    ] as const) {
      let cursor: string | null = null;
      let seenItems = 0;
      let pages = 0;
      do {
        const result = await call("get_review_queue", {
          section,
          ...(cursor === null ? {} : { cursor }),
        });
        expect(textOf(result).length).toBeLessThanOrEqual(MAX_TOOL_CHARS);
        const page = jsonOf(result) as unknown as Page;
        expect(page.total).toBe(total);
        expect(page.items.length).toBeLessThanOrEqual(20);
        seenItems += page.items.length;
        cursor = page.nextCursor;
        pages++;
      } while (cursor !== null);
      expect([section, seenItems]).toEqual([section, total]);
      expect(pages).toBeLessThanOrEqual(3);
    }
  });
});

describe("tamaño de las respuestas con un libro enorme (encargo 009, H2)", () => {
  beforeEach(() => {
    routeOverrides["GET /api/review"] = [200, bigReview];
    routeOverrides["GET /api/entries"] = [200, bigEntries];
    routeOverrides["GET /api/net-worth"] = [200, bigNetWorth];
    routeOverrides["GET /api/fund"] = [200, bigFund];
    routeOverrides["GET /api/plan"] = [200, bigPlan];
  });

  const NORMAL: Array<[string, Record<string, unknown>]> = [
    ["get_balances", {}],
    ["list_movements", { limit: 30 }],
    ["spending_by_category", { from: "2026-10-01", to: "2026-10-31" }],
    ["get_review_queue", {}],
    ["list_categories", {}],
    ["list_bills", {}],
    ["get_results", { from: "2026-10" }],
    ["get_net_worth", {}],
    ["get_loans", {}],
    ["get_loans", { loanId: "hipoteca" }],
    ["get_loans", { loanId: "hipoteca", year: 2030 }],
    ["get_investments", {}],
    ["get_profile", {}],
    ["list_alerts", {}],
    ["get_goals", {}],
    [
      "simulate_prepayment",
      { loanId: "hipoteca", amountCents: 100_000, on: "2026-12-01", mode: "REDUCE_TERM" },
    ],
  ];

  it("cada herramienta, con su entrada de uso normal, cabe en 20.000 caracteres (y las de resumen, en 6.000)", async () => {
    for (const [name, args] of NORMAL) {
      const result = await call(name, args);
      const text = textOf(result);
      expect([name, result.isError ?? false]).toEqual([name, false]);
      expect([name, text.length <= MAX_TOOL_CHARS]).toEqual([name, true]);
      // `get_goals` con 50 objetivos es un caso extremo: solo tiene que caber en el tope.
      if (name !== "list_movements" && name !== "get_goals" && !("year" in args)) {
        expect([name, text.length <= NORMAL_TOOL_CHARS]).toEqual([name, true]);
      }
    }
  });

  it("cada sección de la cola (página de 20) cabe en 20.000", async () => {
    for (const section of ["uncategorized", "pending", "transfers", "matches", "notifications"]) {
      const text = textOf(await call("get_review_queue", { section }));
      expect([section, text.length <= MAX_TOOL_CHARS]).toEqual([section, true]);
    }
  });

  it("si la API devolviera 200 movimientos, la respuesta se recorta y lo dice", async () => {
    const text = textOf(await call("list_movements", { limit: 30 }));
    const r = JSON.parse(text) as { entries: unknown[]; recortado?: string };
    expect(text.length).toBeLessThanOrEqual(MAX_TOOL_CHARS);
    expect(r.entries.length).toBeLessThan(200);
    expect(r.recortado).toMatch(/^Mostrando \d+ de 200 en entries\./);
  });

  it("el JSON va compacto, sin sangría", async () => {
    expect(textOf(await call("get_balances"))).not.toMatch(/\n/);
  });

  it("las descripciones de todas las herramientas juntas caben en 6.000 caracteres", async () => {
    const { tools } = await client.listTools();
    const total = tools.reduce((n, t) => n + (t.description?.length ?? 0), 0);
    expect(total).toBeLessThanOrEqual(6_000);
    expect(tools.length).toBe(17);
  });

  it("las nuevas son de solo lectura", async () => {
    const { tools } = await client.listTools();
    for (const name of [
      "get_results",
      "get_net_worth",
      "get_loans",
      "simulate_prepayment",
      "get_investments",
      "get_profile",
      "list_alerts",
      "get_goals",
    ]) {
      expect([name, tools.find((t) => t.name === name)?.annotations?.readOnlyHint]).toEqual([
        name,
        true,
      ]);
    }
  });
});

describe("herramientas de propuesta (R16)", () => {
  it("solo usan POST /api/proposals/* con el cuerpo validado", async () => {
    await call("propose_category", {
      entryId: "je_1",
      categoryId: "supermercado",
      reason: "súper",
    });
    await call("flag_for_review", { entryId: "je_1", reason: "importe raro" });
    await call("propose_rule", {
      match: { field: "description", operator: "CONTAINS", value: "MERCADONA" },
      categoryId: "supermercado",
      reason: "siempre súper",
    });
    expect(seen.map((s) => [s.method, s.path, s.auth])).toEqual([
      ["POST", "/api/proposals/category", `Bearer ${TOKEN}`],
      ["POST", "/api/proposals/flag", `Bearer ${TOKEN}`],
      ["POST", "/api/proposals/rule", `Bearer ${TOKEN}`],
    ]);
    expect(seen.map((s) => s.body)).toEqual([
      { entryId: "je_1", categoryId: "supermercado", reason: "súper" },
      { entryId: "je_1", reason: "importe raro" },
      {
        match: { field: "description", operator: "CONTAINS", value: "MERCADONA" },
        categoryId: "supermercado",
        reason: "siempre súper",
      },
    ]);
  });

  it("una propuesta incompleta o con campos de más no llega a la API", async () => {
    for (const [name, args] of [
      ["propose_category", { entryId: "je_1", categoryId: "supermercado" }],
      ["propose_category", { entryId: "je_1", categoryId: "x", reason: "x", status: "POSTED" }],
      ["flag_for_review", { entryId: "je_1", reason: "" }],
      [
        "propose_rule",
        {
          match: { field: "description", operator: "REGEX", value: "(" },
          categoryId: "x",
          reason: "x",
        },
      ],
    ] as const) {
      const result = await call(name, args);
      expect([name, result.isError]).toEqual([name, true]);
    }
    expect(seen).toEqual([]);
  });
});

describe("ningún asiento directo por el cliente del MCP (H12)", () => {
  it("escribir fuera de /api/proposals/{category,flag,rule} falla con 403 sin salir a la red", async () => {
    const { port } = http.address() as AddressInfo;
    const api = createApiClient({ baseUrl: `http://127.0.0.1:${port}`, token: TOKEN });
    for (const path of [
      "/api/entries/je_1",
      "/api/review/je_1/correct",
      "/api/rules",
      "/api/imports",
      "/api/proposals/rule/rp_1/accept",
      // De los préstamos solo se puede simular (encargo 009, H6).
      "/api/loans",
      "/api/loans/preview",
      "/api/loans/hipoteca/rate",
      "/api/loans/hipoteca/balance",
      "/api/loans/hipoteca/home",
      "/api/loans/hipoteca/simulate/otra",
      "/api/loans//simulate",
    ]) {
      const attempt = api.post(path, { categoryId: "x" }, ApiErrorSchema);
      await expect(attempt).rejects.toBeInstanceOf(ApiError);
      await expect(attempt).rejects.toMatchObject({ status: 403 });
    }
    expect(seen).toEqual([]);
  });

  it("y si la API lo rechaza (403), el error llega tal cual", async () => {
    override = [403, { error: "El asistente solo puede leer y proponer." }];
    const result = await call("propose_category", {
      entryId: "je_1",
      categoryId: "supermercado",
      reason: "x",
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Error 403: El asistente solo puede leer y proponer.");
  });

  it("sin API, avisa sin mostrar la URL ni el token", async () => {
    const api = createApiClient({ baseUrl: "http://127.0.0.1:1", token: TOKEN, timeoutMs: 2000 });
    const attempt = api.get("/api/accounts", ApiErrorSchema);
    await expect(attempt).rejects.toMatchObject({ status: 0 });
    await expect(attempt).rejects.not.toThrow(new RegExp(TOKEN));
  });
});
