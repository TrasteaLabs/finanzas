import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Account } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import { inTransaction, openDb } from "../db/db";
import { FakeNavSource } from "../fund/fake-nav-source";
import { saveAccount } from "../import/ledger";
import { loadManifest } from "../import/manifest";
import { ingestEvents } from "../ingest/ingest";
import { start } from "../server";
import { ConfigError, DEV_MANIFEST_PATH, loadConfig } from "./config";
import { FIXTURES, ingestBatch, NOW, sampleNotifications } from "./test-support";

const TOKEN = "a".repeat(32);
const none = () => false;

describe("loadConfig", () => {
  it("sin FINANZAS_TOKEN, vacío, corto o con espacios no arranca", () => {
    expect(() => loadConfig({}, none)).toThrow(ConfigError);
    expect(() => loadConfig({}, none)).toThrow(/Falta FINANZAS_TOKEN/);
    expect(() => loadConfig({ FINANZAS_TOKEN: "" }, none)).toThrow(/Falta FINANZAS_TOKEN/);
    expect(() => loadConfig({ FINANZAS_TOKEN: "a".repeat(31) }, none)).toThrow(/demasiado corto/);
    expect(() => loadConfig({ FINANZAS_TOKEN: `${"a".repeat(32)} b` }, none)).toThrow(/espacios/);
  });

  it("valores por defecto: 127.0.0.1, puerto 8787, base en data/ y manifiesto de desarrollo si existe", () => {
    expect(loadConfig({ FINANZAS_TOKEN: TOKEN }, (p) => p === DEV_MANIFEST_PATH)).toEqual({
      dbPath: "data/finanzas.sqlite",
      host: "127.0.0.1",
      port: 8787,
      token: TOKEN,
      manifestPath: DEV_MANIFEST_PATH,
      aiProvider: "claude",
      aiBudgetEur: null,
    });
    expect(loadConfig({ FINANZAS_TOKEN: TOKEN }, none).manifestPath).toBeUndefined();
  });

  it("lee todas las variables", () => {
    expect(
      loadConfig(
        {
          FINANZAS_TOKEN: TOKEN,
          FINANZAS_DB_PATH: "/data/f.sqlite",
          FINANZAS_HOST: "0.0.0.0",
          FINANZAS_PORT: "9000",
          FINANZAS_MANIFEST: "/config/manifest.json",
          AI_PROVIDER: "none",
          AI_MONTHLY_BUDGET_EUR: "2.50",
        },
        none,
      ),
    ).toEqual({
      dbPath: "/data/f.sqlite",
      host: "0.0.0.0",
      port: 9000,
      token: TOKEN,
      manifestPath: "/config/manifest.json",
      aiProvider: "none",
      aiBudgetEur: 2.5,
    });
  });

  it("IA: sin tope por defecto; admite coma decimal y cero; un proveedor o un tope no válidos no arrancan", () => {
    const ai = (env: Record<string, string>) => loadConfig({ FINANZAS_TOKEN: TOKEN, ...env }, none);
    expect(ai({ AI_MONTHLY_BUDGET_EUR: "1,25" }).aiBudgetEur).toBe(1.25);
    expect(ai({ AI_MONTHLY_BUDGET_EUR: "0" }).aiBudgetEur).toBe(0);
    expect(ai({ AI_PROVIDER: "", AI_MONTHLY_BUDGET_EUR: "" })).toMatchObject({
      aiProvider: "claude",
      aiBudgetEur: null,
    });
    for (const budget of ["-1", "5€", "abc", "1.2.3"]) {
      expect(() => ai({ AI_MONTHLY_BUDGET_EUR: budget })).toThrow(/AI_MONTHLY_BUDGET_EUR/);
    }
    expect(() => ai({ AI_PROVIDER: "gemini" })).toThrow(/AI_PROVIDER no es válido: "gemini"/);
  });

  it("FINANZAS_MCP_TOKEN es opcional; si está, ≥ 32 caracteres, sin espacios y distinto del otro", () => {
    const mcp = (value: string) =>
      loadConfig({ FINANZAS_TOKEN: TOKEN, FINANZAS_MCP_TOKEN: value }, none);
    expect(loadConfig({ FINANZAS_TOKEN: TOKEN }, none).mcpToken).toBeUndefined();
    expect(mcp("").mcpToken).toBeUndefined();
    expect(mcp("m".repeat(32)).mcpToken).toBe("m".repeat(32));
    expect(() => mcp("m".repeat(31))).toThrow(/FINANZAS_MCP_TOKEN es demasiado corto/);
    expect(() => mcp(`${"m".repeat(32)} x`)).toThrow(/FINANZAS_MCP_TOKEN no puede tener espacios/);
    expect(() => mcp(TOKEN)).toThrow(/distinto de FINANZAS_TOKEN/);
  });

  it("FINANZAS_TEST_NOW fija el reloj en UTC; con NODE_ENV=production se ignora", () => {
    const env = { FINANZAS_TOKEN: TOKEN, FINANZAS_TEST_NOW: "2026-11-07T07:02:00+01:00" };
    expect(loadConfig(env, none).testNow).toBe("2026-11-07T06:02:00.000Z");
    expect(loadConfig({ ...env, NODE_ENV: "production" }, none).testNow).toBeUndefined();
    expect(loadConfig({ ...env, NODE_ENV: "test" }, none).testNow).toBe("2026-11-07T06:02:00.000Z");
    expect(loadConfig({ FINANZAS_TOKEN: TOKEN }, none).testNow).toBeUndefined();
    expect(loadConfig({ ...env, FINANZAS_TEST_NOW: "  " }, none).testNow).toBeUndefined();
    expect(() => loadConfig({ ...env, FINANZAS_TEST_NOW: "mañana" }, none)).toThrow(
      /FINANZAS_TEST_NOW no es una fecha/,
    );
    expect(() => loadConfig({ ...env, FINANZAS_TEST_NOW: "2026-13-45T99:99" }, none)).toThrow(
      ConfigError,
    );
    // Una base de producción nunca valida la hora inventada, ni aunque esté mal escrita.
    expect(
      loadConfig({ ...env, FINANZAS_TEST_NOW: "mañana", NODE_ENV: "production" }, none).testNow,
    ).toBeUndefined();
  });

  it("un puerto no válido no arranca", () => {
    for (const port of ["0", "65536", "80a", "-1", ""]) {
      expect(() => loadConfig({ FINANZAS_TOKEN: TOKEN, FINANZAS_PORT: port }, none)).toThrow(
        /FINANZAS_PORT/,
      );
    }
  });
});

describe("start", () => {
  it("sin FINANZAS_TOKEN lanza antes de abrir la base ni escuchar", () => {
    const logs: string[] = [];
    expect(() => start({ FINANZAS_DB_PATH: ":memory:" }, (l) => logs.push(l))).toThrow(ConfigError);
    expect(logs).toEqual([]);
  });

  it("FINANZAS_MANIFEST=none: sin manifiesto aunque exista el de desarrollo (encargo 018)", () => {
    const all = () => true;
    expect(loadConfig({ FINANZAS_TOKEN: TOKEN, FINANZAS_MANIFEST: "none" }, all).manifestPath).toBe(
      undefined,
    );
    expect(loadConfig({ FINANZAS_TOKEN: TOKEN }, all).manifestPath).toBe(DEV_MANIFEST_PATH);
  });

  it("arranca sin manifiesto, con la base vacía, y pide empezar (encargo 018)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "finanzas-start-vacio-"));
    try {
      const running = start(
        {
          FINANZAS_TOKEN: TOKEN,
          FINANZAS_DB_PATH: join(dir, "finanzas.sqlite"),
          FINANZAS_MANIFEST: "none",
          FINANZAS_PORT: "18797",
        },
        () => {},
        { primary: new FakeNavSource("YAHOO"), fallback: new FakeNavSource("FT") },
      );
      try {
        const res = await fetch("http://127.0.0.1:18797/api/setup", {
          headers: { authorization: `Bearer ${TOKEN}` },
        });
        expect(await res.json()).toEqual({
          state: "NEEDED",
          start: null,
          accounts: [],
          archived: [],
        });
      } finally {
        await running.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("start reprocesa las notificaciones en espera", () => {
  it("una tarjeta añadida al manifiesto convierte en borrador lo que esperaba", async () => {
    const dir = mkdtempSync(join(tmpdir(), "finanzas-start-"));
    try {
      const dbPath = join(dir, "finanzas.sqlite");
      const full = loadManifest(`${FIXTURES}manifest.json`);
      const noCards = { ...full, accounts: full.accounts.map(({ cards: _, ...a }) => a) };
      const db = openDb(dbPath);
      const wallet = sampleNotifications().find((n) => n.id === 5);
      if (!wallet) throw new Error("falta la muestra de Wallet");
      inTransaction(db, () =>
        ingestEvents(db, ingestBatch([wallet]), { manifest: noCards, now: NOW }),
      );
      db.close();

      const logs: string[] = [];
      const running = start(
        {
          FINANZAS_TOKEN: TOKEN,
          FINANZAS_DB_PATH: dbPath,
          FINANZAS_MANIFEST: `${FIXTURES}manifest.json`,
          FINANZAS_PORT: "18799",
        },
        (l) => logs.push(l),
        // Ninguna llamada real a Yahoo ni al FT en los tests.
        { primary: new FakeNavSource("YAHOO"), fallback: new FakeNavSource("FT") },
      );
      await running.close();
      expect(logs).toContain("notificaciones en espera: 1 de 1 resueltas");
      // Sin clave de Anthropic arranca igual y lo dice (encargo 001).
      expect(logs).toContain(
        "IA sin configurar (falta ANTHROPIC_API_KEY): lo que no reconozca una regla va a la cola",
      );
      const after = openDb(dbPath);
      const drafts = after
        .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE status = 'DRAFT'")
        .get();
      after.close();
      expect(drafts).toEqual({ n: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("encargo 003, P1: da de alta el fondo y pide el precio al arrancar, una vez al día", async () => {
    const dir = mkdtempSync(join(tmpdir(), "finanzas-start-fondo-"));
    try {
      const dbPath = join(dir, "finanzas.sqlite");
      const db = openDb(dbPath);
      saveAccount(
        db,
        Account.parse({
          id: "myinvestor-cuenta",
          name: "MyInvestor cuenta",
          type: "ASSET",
          openingDate: "2025-09-02",
        }),
      );
      db.close();
      const env = {
        FINANZAS_TOKEN: TOKEN,
        FINANZAS_DB_PATH: dbPath,
        FINANZAS_MANIFEST: `${FIXTURES}manifest.json`,
        FINANZAS_PORT: "18798",
      };
      const yahoo = new FakeNavSource("YAHOO");
      const first = start(env, () => {}, { primary: yahoo, fallback: new FakeNavSource("FT") });
      await first.close();
      expect(yahoo.calls).toHaveLength(1);
      // Hoy ya hubo pasada: otro arranque el mismo día no vuelve a pedir.
      const second = start(env, () => {}, { primary: yahoo, fallback: new FakeNavSource("FT") });
      await second.close();
      expect(yahoo.calls).toHaveLength(1);
      const after = openDb(dbPath);
      expect(after.prepare("SELECT account_id FROM funds").all()).toEqual([
        { account_id: "myinvestor-fondo" },
      ]);
      expect(after.prepare("SELECT COUNT(*) AS n FROM fund_price_runs").get()).toEqual({ n: 1 });
      after.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
