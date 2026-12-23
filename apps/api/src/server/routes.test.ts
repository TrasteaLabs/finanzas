/** Endpoints de categorías, reglas, movimientos e importaciones: contratos y errores. */

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AdjustmentPreview,
  AppSettings,
  AssistantProfile,
  BillDetail,
  BillProposal,
  BillsMonth,
  DEFAULT_APP_SETTINGS,
  EditLoanResult,
  FundResponse,
  HomeEstimate,
  JournalEntry,
  LoanDetail,
  LoanPreview,
  LoanSummary,
  NetWorthResponse,
  Period,
  PlanResponse,
  RateChangeResult,
  SimulateResult,
  TransferRule,
  TransferRulesResponse,
  ValuationInfo,
} from "@finanzas/schema";
import {
  AccountsResponse,
  ApplyRuleResponse,
  CategoriesResponse,
  CategoryResponse,
  EntriesResponse,
  EntryDetail,
  EntrySummary,
  FlowResponse,
  ImportResponse,
  ImportsResponse,
  MergeCategoryResponse,
  PanelResponse,
  PaydayCandidatesResponse,
  ResultsResponse,
  ReviewEntryResponse,
  ReviewResponse,
  RuleResponse,
  RulesResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { openBillsDb, seedLedger } from "../bills/test-support";
import { type Db, openDb } from "../db/db";
import { generatePlannedBuys } from "../fund/plan";
import { reclassifyFundHistory } from "../fund/reclassify";
import { ensureFundAccount } from "../fund/setup";
import { ensureAccount, ensureUncategorized } from "../import/importer";
import { computeBalances, loadEntries, saveEntry } from "../import/ledger";
import { type Manifest, parseManifest } from "../import/manifest";
import { backupFileName } from "../loans/reclassify";
import { addBank, addMovement } from "../loans/test-support";
import { createApp } from "./app";
import { MAX_IMPORT_BYTES } from "./routes";
import { apiClient, myInvestorCsv, NOW, rowCounts, TOKEN, testManifest } from "./test-support";

const BILLS_NOW = "2026-11-15T08:00:00.000Z";

const manifest = testManifest({ a: ["a.csv"], b: ["b.csv"] });
const A = myInvestorCsv([
  ["02/03/2026", "Cafetería Ñandú", "-3,50"],
  ["03/03/2026", "MERCADONA", "-40,00"],
  ["03/03/2026", "MERCADONA", "-41,00"],
  ["10/04/2026", "NOMINA 50%_X", "2000,00"],
]);

let db: Db;
let api: ReturnType<typeof apiClient>;
beforeEach(() => {
  db = openDb(":memory:");
  api = apiClient(db, manifest);
});
afterEach(() => db.close());

describe("categorías", () => {
  it("lista el árbol por defecto con color", async () => {
    const { categories } = CategoriesResponse.parse((await api.get("/api/categories")).body);
    expect(categories.find((c) => c.id === "supermercado")).toEqual({
      id: "supermercado",
      name: "Supermercado",
      kind: "EXPENSE",
      parentId: "comida",
      color: "#66bb6a",
      archived: false,
    });
  });

  it("fusionar: mueve todo a la otra y borra la vieja; 400/409 si no se puede", async () => {
    await api.post("/api/categories", { name: "Gasolina", kind: "EXPENSE", color: "#123abc" });
    const merged = await api.post("/api/categories/gasolina/merge", { into: "transporte" });
    expect(merged.status).toBe(200);
    expect(MergeCategoryResponse.parse(merged.body)).toMatchObject({
      into: { id: "transporte" },
      entries: 0,
      children: 0,
    });
    const { categories } = CategoriesResponse.parse((await api.get("/api/categories")).body);
    expect(categories.some((c) => c.id === "gasolina")).toBe(false);
    expect((await api.post("/api/categories/casa/merge", { into: "nomina" })).status).toBe(400);
    expect((await api.post("/api/categories/prestamos/merge", { into: "casa" })).status).toBe(409);
    expect((await api.post("/api/categories/nada/merge", { into: "casa" })).status).toBe(404);
    expect((await api.post("/api/categories/casa/merge", {})).status).toBe(400);
  });

  it("devoluciones: 404 sin asientos ni enganche; 400 sin cuerpo válido", async () => {
    expect(
      (await api.post("/api/reimbursements", { incomeEntryId: "x", expenseEntryId: "y" })).status,
    ).toBe(404);
    expect((await api.post("/api/reimbursements", { incomeEntryId: "x" })).status).toBe(400);
    expect((await api.del("/api/reimbursements/nada")).status).toBe(404);
    expect((await api.get("/api/entries/nada/reimbursement-candidates")).status).toBe(404);
  });

  it("crea, cambia, archiva y borra; valida madre, tipo y ciclos", async () => {
    const created = await api.post("/api/categories", {
      name: "Mascotas y más",
      kind: "EXPENSE",
      color: "#123abc",
    });
    expect(created.status).toBe(201);
    expect(CategoryResponse.parse(created.body).category.id).toBe("mascotas-y-mas");
    const again = await api.post("/api/categories", {
      name: "Mascotas y más",
      kind: "EXPENSE",
      color: "#123abc",
      parentId: "mascotas-y-mas",
    });
    const child = CategoryResponse.parse(again.body).category;
    expect(child).toMatchObject({ id: "mascotas-y-mas-2", parentId: "mascotas-y-mas" });

    const wrongKind = await api.post("/api/categories", {
      name: "X",
      kind: "INCOME",
      color: "#000000",
      parentId: "comida",
    });
    expect(wrongKind.status).toBe(400);
    expect(
      (await api.post("/api/categories", { name: "X", kind: "EXPENSE", color: "rojo" })).status,
    ).toBe(400);
    expect(
      (await api.patch("/api/categories/mascotas-y-mas", { parentId: "mascotas-y-mas-2" })).status,
    ).toBe(400);
    expect((await api.patch("/api/categories/mascotas-y-mas", {})).status).toBe(400);
    expect((await api.patch("/api/categories/nada", { name: "Y" })).status).toBe(404);

    const moved = await api.patch("/api/categories/mascotas-y-mas-2", {
      parentId: null,
      name: "Veterinario",
      color: "#ABCDEF",
    });
    expect(CategoryResponse.parse(moved.body).category).toEqual({
      id: "mascotas-y-mas-2",
      name: "Veterinario",
      kind: "EXPENSE",
      color: "#ABCDEF",
      archived: false,
    });
    const archived = await api.patch("/api/categories/mascotas-y-mas-2", { archived: true });
    expect(CategoryResponse.parse(archived.body).category.archived).toBe(true);

    expect((await api.del("/api/categories/mascotas-y-mas-2")).body).toEqual({ ok: true });
    expect((await api.del("/api/categories/mascotas-y-mas-2")).status).toBe(404);
  });

  it("una categoría con movimientos, hijas o reglas no se borra (409)", async () => {
    await api.upload("a.csv", A);
    const { entries } = EntriesResponse.parse((await api.get("/api/entries?q=mercadona")).body);
    await api.patch(`/api/entries/${entries[0]?.id}`, { categoryId: "supermercado" });

    const withEntries = await api.del("/api/categories/supermercado");
    expect(withEntries.status).toBe(409);
    expect(withEntries.body).toEqual({
      error:
        "La categoría «Supermercado» tiene 2 movimiento(s), 1 regla(s): no se puede borrar. Archívala en su lugar.",
    });
    expect((await api.del("/api/categories/comida")).status).toBe(409);
    expect((await api.del("/api/categories/salud")).status).toBe(200);
  });
});

describe("reglas", () => {
  it("CRUD y aplicar: solo categoriza lo que no tiene categoría", async () => {
    await api.upload("a.csv", A);
    expect(
      (
        await api.post("/api/rules", {
          match: { field: "description", operator: "EQUALS", value: "X" },
          action: { categoryId: "nada" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await api.post("/api/rules", {
          match: { field: "description", operator: "REGEX", value: "(" },
          action: { categoryId: "ocio" },
        })
      ).status,
    ).toBe(400);

    const created = await api.post("/api/rules", {
      priority: 5,
      match: { field: "rawText", operator: "STARTS_WITH", value: "cafeteria" },
      action: { categoryId: "restaurantes" },
      enabled: false,
    });
    const rule = RuleResponse.parse(created.body).rule;
    expect(rule).toMatchObject({ origin: "MANUAL", createdAt: NOW, enabled: false });
    expect((await api.post(`/api/rules/${rule.id}/apply`)).status).toBe(409);

    const enabled = await api.patch(`/api/rules/${rule.id}`, { enabled: true });
    expect(RuleResponse.parse(enabled.body).rule.enabled).toBe(true);
    const applied = await api.post(`/api/rules/${rule.id}/apply`);
    expect(ApplyRuleResponse.parse(applied.body).applied).toBe(1);
    expect(ApplyRuleResponse.parse((await api.post(`/api/rules/${rule.id}/apply`)).body)).toEqual({
      applied: 0,
    });
    const restaurantes = EntriesResponse.parse(
      (await api.get("/api/entries?categoryId=restaurantes")).body,
    ).entries;
    expect(restaurantes.map((e) => [e.description, e.categorySource, e.ruleId])).toEqual([
      ["Cafetería Ñandú", "RULE", rule.id],
    ]);

    expect(RulesResponse.parse((await api.get("/api/rules")).body).rules).toHaveLength(1);

    // Con su categoría archivada, la regla no categoriza nada.
    const mercadona = await api.post("/api/rules", {
      match: { field: "description", operator: "EQUALS", value: "MERCADONA" },
      action: { categoryId: "supermercado" },
    });
    await api.patch("/api/categories/supermercado", { archived: true });
    const archivedRule = RuleResponse.parse(mercadona.body).rule;
    expect(
      ApplyRuleResponse.parse((await api.post(`/api/rules/${archivedRule.id}/apply`)).body),
    ).toEqual({
      applied: 0,
    });
    await api.del(`/api/rules/${archivedRule.id}`);
    expect((await api.del(`/api/rules/${rule.id}`)).body).toEqual({ ok: true });
    expect((await api.del(`/api/rules/${rule.id}`)).status).toBe(404);
    expect((await api.patch(`/api/rules/${rule.id}`, { enabled: false })).status).toBe(404);
    expect((await api.post(`/api/rules/${rule.id}/apply`)).status).toBe(404);
    // El movimiento conserva su categoría, ya sin regla.
    const after = EntriesResponse.parse(
      (await api.get("/api/entries?categoryId=restaurantes")).body,
    );
    expect(after.entries[0]?.ruleId).toBeNull();
  });
});

describe("movimientos", () => {
  beforeEach(async () => {
    await api.upload("a.csv", A);
  });

  it("GET /api/entries.csv: cabeceras, BOM, filtros y 400 con fechas malas (encargo 010, P4)", async () => {
    const get = (query: string) =>
      api.app.request(`/api/entries.csv${query}`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
    const res = await get("?from=2026-03-03&to=2026-03-31");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="movimientos-2026-03-03_2026-03-31.csv"',
    );
    // `text()` quita el BOM: se mira en los bytes.
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    expect(text.startsWith("﻿Fecha;Cuenta;Concepto;Categoría;Importe;Estado\r\n")).toBe(true);
    expect(text.split("\r\n").filter(Boolean)).toHaveLength(3);
    expect((await get("")).headers.get("content-disposition")).toContain("movimientos-inicio_hoy");
    expect((await get("?from=ayer")).status).toBe(400);
    expect((await api.app.request("/api/entries.csv")).status).toBe(401);
  });

  it("filtra por fechas, cuenta, categoría, texto sin acentos y estado", async () => {
    const list = async (query: string) =>
      EntriesResponse.parse((await api.get(`/api/entries${query}`)).body).entries.map(
        (e) => e.description,
      );
    expect(await list("")).toEqual(["NOMINA 50%_X", "MERCADONA", "MERCADONA", "Cafetería Ñandú"]);
    expect(await list("?from=2026-03-03&to=2026-03-31")).toEqual(["MERCADONA", "MERCADONA"]);
    expect(await list("?accountId=b")).toEqual([]);
    expect(await list("?categoryId=none&q=CAFETERIA nandu")).toEqual(["Cafetería Ñandú"]);
    expect(await list("?q=50%25")).toEqual(["NOMINA 50%_X"]);
    expect(await list("?q=0%25_")).toEqual(["NOMINA 50%_X"]);
    expect(await list("?q=_")).toEqual(["NOMINA 50%_X"]);
    expect(await list("?categoryId=ocio")).toEqual([]);
    expect(await list("?status=PENDING_REVIEW")).toEqual([]);
    expect((await api.get("/api/entries?status=RARO")).status).toBe(400);
    expect((await api.get("/api/entries?limit=0")).status).toBe(400);
  });

  it("fuera del análisis por PATCH y filtro `excluded=1`; orden de cuentas por PUT (020)", async () => {
    const [cafe] = EntriesResponse.parse((await api.get("/api/entries?q=cafeteria")).body).entries;
    const out = await api.patch(`/api/entries/${cafe?.id}`, { excludedFromAnalysis: true });
    expect(out.status).toBe(200);
    expect(EntrySummary.parse(out.body).excludedFromAnalysis).toBe(true);
    const excluded = EntriesResponse.parse((await api.get("/api/entries?excluded=1")).body);
    expect(excluded.entries.map((e) => e.id)).toEqual([cafe?.id]);
    expect((await api.patch(`/api/entries/${cafe?.id}`, { excludedFromAnalysis: 1 })).status).toBe(
      400,
    );
    expect(
      (await api.patch(`/api/entries/${cafe?.id}`, { excludedFromAnalysis: false })).status,
    ).toBe(200);

    // «b» está en el manifiesto pero aún sin importar: no está en el libro y no se ordena.
    expect((await api.put("/api/accounts/order", { ids: ["b", "a"] })).status).toBe(400);
    const order = await api.put("/api/accounts/order", { ids: ["a"] });
    expect(order.status).toBe(200);
    expect(AccountsResponse.parse(order.body).accounts[0]?.id).toBe("a");
    expect((await api.put("/api/accounts/order", { ids: ["a", "a"] })).status).toBe(400);
    expect((await api.put("/api/accounts/order", { ids: ["nada"] })).status).toBe(400);
  });

  it("pagina con cursor sin repetir ni saltarse nada", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query: string = cursor === null ? "?limit=1" : `?limit=1&cursor=${cursor}`;
      const page = EntriesResponse.parse((await api.get(`/api/entries${query}`)).body);
      expect(page.entries.length).toBeLessThanOrEqual(1);
      seen.push(...page.entries.map((e) => e.id));
      cursor = page.nextCursor;
    } while (cursor !== null);
    const all = EntriesResponse.parse((await api.get("/api/entries")).body);
    expect(seen).toEqual(all.entries.map((e) => e.id));
    expect(all.nextCursor).toBeNull();
    expect((await api.get("/api/entries?cursor=basura")).status).toBe(400);
  });

  it("el detalle trae apuntes y el texto original; uno que no existe da 404", async () => {
    const [first] = EntriesResponse.parse((await api.get("/api/entries?q=nomina")).body).entries;
    const res = await api.get(`/api/entries/${first?.id}`);
    const detail = EntryDetail.parse(res.body);
    expect(detail).toMatchObject({
      description: "NOMINA 50%_X",
      accountId: "a",
      amountCents: 200000,
      counterpartAccountId: "sin-categoria-ingresos",
      effectiveDate: "2026-04-10",
      splits: [
        { accountId: "a", amountCents: 200000 },
        { accountId: "sin-categoria-ingresos", amountCents: -200000 },
      ],
    });
    expect(detail.sourceEvents).toEqual([
      expect.objectContaining({
        source: "FILE",
        rawText: "NOMINA 50%_X",
        bookingDate: "2026-04-10",
      }),
    ]);
    expect((await api.get("/api/entries/je_x")).status).toBe(404);
  });
});

describe("importaciones", () => {
  it("devuelve el informe y lista los lotes", async () => {
    const res = await api.upload("a.csv", A);
    expect(res.status).toBe(200);
    expect(ImportResponse.parse(res.body)).toEqual({
      fileName: "a.csv",
      parserId: "myinvestor",
      firstTime: true,
      accounts: [
        {
          accountId: "a",
          openingDate: "2026-01-01",
          movements: 4,
          newCount: 4,
          duplicateCount: 0,
          ignoredCount: 0,
        },
      ],
      warnings: [],
      categorizedCount: 0,
      transfersProposed: 0,
    });
    // Un fichero con otro nombre necesita la cuenta; con el mismo contenido es el mismo lote.
    const other = ImportResponse.parse((await api.upload("otro.csv", A, "a")).body);
    expect(other.firstTime).toBe(false);
    expect(other.accounts[0]?.duplicateCount).toBe(4);
    const more = myInvestorCsv([["11/04/2026", "OTRO", "-1,00"]]);
    expect((await api.upload("b.csv", more)).status).toBe(200);
    const { batches } = ImportsResponse.parse((await api.get("/api/imports")).body);
    expect(batches.map((b) => [b.fileName, b.accountId, b.newCount]).sort()).toEqual([
      ["a.csv", "a", 4],
      ["b.csv", "b", 1],
    ]);
  });

  it("formato no reconocido → 422; cuenta desconocida → 400; sin fichero → 400", async () => {
    const garbage = await api.upload("a.csv", new TextEncoder().encode("hola\nmundo\n"));
    expect(garbage.status).toBe(422);
    expect(garbage.body).toEqual({ error: "Formato de extracto no reconocido" });

    const unknown = await api.upload("nuevo.csv", A);
    expect(unknown.status).toBe(400);
    expect((unknown.body as { error: string }).error).toContain("elige la cuenta");
    const noAccount = await api.upload("nuevo.csv", A, "zzz");
    expect(noAccount.body).toEqual({ error: 'La cuenta "zzz" no está en el manifiesto' });

    const form = new FormData();
    form.append("accountId", "a");
    const res = await api.app.request("/api/imports", {
      method: "POST",
      headers: { authorization: `Bearer ${"k".repeat(40)}` },
      body: form,
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Falta el fichero (campo «file»)." });
    const json = await api.post("/api/imports", { file: "x" });
    expect(json.status).toBe(400);
  });

  it("un fichero de más de 10 MB → 413", async () => {
    const big = new Uint8Array(MAX_IMPORT_BYTES + 1);
    const res = await api.upload("a.csv", big);
    expect(res.status).toBe(413);
    expect((res.body as { error: string }).error).toContain("10 MB");
  });

  it("sin manifiesto en el servidor → 400", async () => {
    const res = await apiClient(db, undefined).upload("a.csv", A);
    expect(res.status).toBe(400);
  });
});

describe("cuerpos no válidos", () => {
  it("JSON roto → 400 con frase en español", async () => {
    const res = await api.app.request("/api/categories", {
      method: "POST",
      headers: { authorization: `Bearer ${"k".repeat(40)}`, "content-type": "application/json" },
      body: "{",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "El cuerpo de la petición no es JSON válido." });
  });
});

describe("panel (encargo 002)", () => {
  const MCP = "m".repeat(40);
  const get = (authorization?: string) =>
    createApp({ db, token: TOKEN, mcpToken: MCP, manifest, now: () => NOW }).request(
      "/api/panel",
      authorization === undefined ? {} : { headers: { authorization } },
    );

  it("GET /api/panel con token da 200 y valida con PanelResponse", async () => {
    expect((await api.upload("a.csv", A)).status).toBe(200);
    const res = await get(`Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    const panel = PanelResponse.parse(await res.json());
    expect(panel.today).toBe("2026-11-02");
    expect(panel.accounts.map((a) => a.accountId)).toEqual(["a", "b"]);
  });

  it("sin token, 401; con un token que no es, 401", async () => {
    expect((await get()).status).toBe(401);
    expect((await get("Bearer otro-token")).status).toBe(401);
  });

  it("el token del asistente (MCP) también lo lee", async () => {
    const res = await get(`Bearer ${MCP}`);
    expect(res.status).toBe(200);
    expect(PanelResponse.safeParse(await res.json()).success).toBe(true);
  });
});

describe("el fondo de MyInvestor (encargo 003, P2)", () => {
  const fundManifest = parseManifest(
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: "bbva-test",
          name: "BBVA de prueba",
          institution: "BBVA",
          openingDate: "2026-01-01",
          openingBalanceCents: 100000,
          openingSource: { kind: "independent", note: "prueba" },
          files: ["bbva.csv"],
        },
        {
          id: "myinvestor-cuenta",
          name: "MyInvestor cuenta",
          institution: "MyInvestor",
          openingDate: "2026-01-01",
          openingBalanceCents: 0,
          openingSource: { kind: "independent", note: "prueba" },
          files: ["mi.csv", "mi2.csv"],
        },
      ],
    }),
  );
  const BBVA = myInvestorCsv([
    ["03/03/2026", "Transferencia inversión", "-50,00"],
    ["04/03/2026", "MERCADONA", "-12,00"],
  ]);
  const MI = myInvestorCsv([
    ["04/03/2026", "INVERSION", "50,00"],
    ["06/03/2026", "FIDELITY MSCI WORLD INDEX P AC", "-49,99"],
  ]);
  const sum = (ids: string[]) => {
    const all = computeBalances(db);
    return ids.reduce((s, id) => s + (all.get(id) ?? 0), 0);
  };

  /** Las cuentas del manifiesto dadas de alta antes de importar nada (MyInvestor ya existe en producción). */
  const ensureAccountsFor = (database: Db, m: Manifest) => {
    ensureUncategorized(database);
    for (const def of m.accounts) ensureAccount(database, def);
  };

  it("H1: la salida «inversión» sube MyInvestor sin su extracto y luego el CSV no cuenta dos veces", async () => {
    const fund = apiClient(db, fundManifest);
    ensureAccountsFor(db, fundManifest);
    const totalBefore = sum(["bbva-test", "myinvestor-cuenta", "myinvestor-fondo"]);
    expect((await fund.upload("bbva.csv", BBVA)).status).toBe(200);

    expect(computeBalances(db).get("myinvestor-cuenta")).toBe(5000);
    // El total solo baja lo que se gastó en el súper.
    expect(sum(["bbva-test", "myinvestor-cuenta", "myinvestor-fondo"])).toBe(totalBefore - 1200);
    const cola = ReviewResponse.parse((await fund.get("/api/review")).body);
    expect(cola.transfers).toEqual([]);
    expect(cola.uncategorized.flatMap((g) => g.entries.map((e) => e.description))).toEqual([
      "MERCADONA",
    ]);

    const second = ImportResponse.parse((await fund.upload("mi.csv", MI)).body);
    expect(second.accounts[0]?.newCount).toBe(2);
    // La entrada INVERSION se fundió con la pata: sigue habiendo una sola de 50 €.
    const legs = loadEntries(db).filter(
      (e) => e.splits[0]?.accountId === "myinvestor-cuenta" && e.splits[0].amountCents === 5000,
    );
    expect(legs).toHaveLength(1);
    expect(legs[0]?.status).toBe("RECONCILED");
    // La compra del fondo es aportación: la cuenta baja y el fondo guarda lo aportado.
    const after = computeBalances(db);
    expect(after.get("myinvestor-cuenta")).toBe(5000 - 4999);
    expect(after.get("myinvestor-fondo")).toBe(4999);
    expect(sum(["bbva-test", "myinvestor-cuenta", "myinvestor-fondo"])).toBe(totalBefore - 1200);

    // Reimportar: 0 nuevos y nada cambia.
    const stateBefore = JSON.stringify(loadEntries(db));
    const again = ImportResponse.parse((await fund.upload("mi.csv", MI)).body);
    expect(again.accounts[0]).toMatchObject({ newCount: 0 });
    expect(JSON.stringify(loadEntries(db))).toBe(stateBefore);
    // El detalle de la pata deducida lo dice mientras no hay extracto.
    const inferred = EntriesResponse.parse(
      (await fund.get("/api/entries?accountId=myinvestor-cuenta")).body,
    );
    expect(inferred.entries.every((e) => e.inferred !== true)).toBe(true);
  });

  it("la pata deducida sale con `inferred` hasta que el extracto la confirma", async () => {
    const fund = apiClient(db, fundManifest);
    ensureAccountsFor(db, fundManifest);
    await fund.upload("bbva.csv", BBVA);
    const entries = EntriesResponse.parse(
      (await fund.get("/api/entries?accountId=myinvestor-cuenta")).body,
    );
    expect(entries.entries).toHaveLength(1);
    expect(entries.entries[0]).toMatchObject({ type: "TRANSFER", inferred: true });
  });

  it("aceptar o rechazar una compra con categoría puesta a mano", async () => {
    const fund = apiClient(db, fundManifest);
    ensureAccountsFor(db, fundManifest);
    // Una compra anterior al paso: importada con categoría a mano y sin pasar por el clasificador.
    await fund.upload("mi2.csv", myInvestorCsv([["06/03/2026", "OTRO CARGO", "-10,00"]]));
    const entry = loadEntries(db).find((e) => e.description === "OTRO CARGO") as JournalEntry;
    const make = (id: string, description: string) => {
      const copy = { ...entry, id, description, stagingEventIds: [] };
      saveEntry(db, JournalEntry.parse(copy));
      db.prepare(
        "UPDATE journal_entries SET category_id = 'compras', category_source = 'MANUAL' WHERE id = ?",
      ).run(id);
    };
    make("compra-1", "FIDELITY MSCI WORLD INDEX P AC");
    make("compra-2", "FIDELITY MSCI WORLD INDEX P AC");
    reclassifyFundHistory(db, { backupDir: tmpdir(), now: NOW });
    const proposed = ReviewResponse.parse((await fund.get("/api/review")).body);
    expect(proposed.fund.map((f) => f.kind)).toEqual(["RECLASSIFY", "RECLASSIFY"]);
    expect(proposed.fund[0]?.explanation).toContain("Compras");
    expect(proposed.months.reduce((s, m) => s + m.count, 0)).toBeGreaterThanOrEqual(2);

    const [one, two] = proposed.fund;
    const ok = await fund.post(`/api/review/fund/${one?.id}/accept`);
    expect(ok.status).toBe(200);
    expect(ReviewEntryResponse.parse(ok.body).entry).toMatchObject({
      id: one?.entry?.id,
      type: "TRANSFER",
      categoryId: null,
    });
    const no = await fund.post(`/api/review/fund/${two?.id}/reject`);
    expect(ReviewEntryResponse.parse(no.body).entry).toMatchObject({
      id: two?.entry?.id,
      type: "WITHDRAWAL",
      categoryId: "compras",
    });
    expect(ReviewResponse.parse((await fund.get("/api/review")).body).fund).toEqual([]);
    // Ya resueltas, o inexistentes: 409 y 404.
    expect((await fund.post(`/api/review/fund/${one?.id}/accept`)).status).toBe(409);
    expect((await fund.post(`/api/review/fund/${two?.id}/reject`)).status).toBe(409);
    expect((await fund.post("/api/review/fund/nada/accept")).status).toBe(404);
    expect((await fund.post("/api/review/fund/nada/reject")).status).toBe(404);
  });
});

describe("la aportación programada de MyInvestor (encargo 003, P3)", () => {
  const fundManifest = parseManifest(
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: "myinvestor-cuenta",
          name: "MyInvestor cuenta",
          institution: "MyInvestor",
          openingDate: "2026-01-01",
          openingBalanceCents: 0,
          openingSource: { kind: "independent", note: "prueba" },
          files: ["mi.csv", "mi2.csv"],
        },
      ],
    }),
  );
  // NOW es el lunes 2 de noviembre de 2026, a las 9:00 UTC.
  const BUY = myInvestorCsv([["02/11/2026", "FIDELITY MSCI WORLD INDEX P AC", "-50,00"]]);
  let fund: ReturnType<typeof apiClient>;

  beforeEach(() => {
    fund = apiClient(db, fundManifest, () => NOW);
    ensureUncategorized(db);
    for (const def of fundManifest.accounts) ensureAccount(db, def);
    ensureFundAccount(db);
  });

  const putTo = async (client: ReturnType<typeof apiClient>, body: unknown) => {
    const res = await client.app.request("/api/fund/rule", {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  const put = (body: unknown) => putTo(fund, body);
  const price = (date: string, navE4: number) =>
    db
      .prepare(
        "INSERT INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES ('fidelity-msci-world', ?, ?, 'YAHOO', ?)",
      )
      .run(date, navE4, NOW);

  it("H2: define la regla, se apunta la compra de la semana y no entra en el libro", async () => {
    const empty = FundResponse.parse((await fund.get("/api/fund")).body);
    expect(empty.rule).toBeNull();
    expect(empty.planned).toEqual([]);

    const entriesBefore = loadEntries(db).length;
    const res = await put({ amountCents: 5000, weekday: 1 });
    expect(res.status).toBe(200);
    const body = FundResponse.parse(res.body);
    expect(body.rule).toMatchObject({ amountCents: 5000, weekday: 1, paused: false });
    expect(body.planned).toHaveLength(1);
    expect(body.planned[0]).toMatchObject({ dueDate: "2026-11-02", status: "PLANNED" });
    expect(body.position.plannedCents).toBe(5000);
    expect(loadEntries(db)).toHaveLength(entriesBefore);
    expect(computeBalances(db).get("myinvestor-cuenta")).toBe(0);
  });

  it("pausa y reanuda; cuerpos mal formados dan 400 y pausar sin regla 409", async () => {
    expect((await fund.post("/api/fund/rule/pause", { paused: true })).status).toBe(409);
    expect((await put({ amountCents: 0, weekday: 1 })).status).toBe(400);
    expect((await put({ amountCents: 5000, weekday: 9 })).status).toBe(400);
    await put({ amountCents: 5000, weekday: 1 });
    const paused = FundResponse.parse(
      (await fund.post("/api/fund/rule/pause", { paused: true })).body,
    );
    expect(paused.rule?.paused).toBe(true);
    const resumed = FundResponse.parse(
      (await fund.post("/api/fund/rule/pause", { paused: false })).body,
    );
    expect(resumed.rule).toMatchObject({ paused: false, validFrom: "2026-11-03" });
    expect((await fund.post("/api/fund/rule/pause", { paused: "sí" })).status).toBe(400);
  });

  it("H5: el extracto confirma la prevista, reimportar da 0 nuevos y nada cambia", async () => {
    await put({ amountCents: 5000, weekday: 1 });
    const first = ImportResponse.parse((await fund.upload("mi.csv", BUY)).body);
    expect(first.accounts[0]?.newCount).toBe(1);
    const confirmed = FundResponse.parse((await fund.get("/api/fund")).body);
    expect(confirmed.planned[0]).toMatchObject({ dueDate: "2026-11-02", status: "CONFIRMED" });
    // Ya la cuenta el asiento real: lo aportado sube y la prevista deja de sumar.
    expect(confirmed.position).toMatchObject({ contributedCents: 5000, plannedCents: 0 });

    const before = JSON.stringify([loadEntries(db), confirmed.planned]);
    const again = ImportResponse.parse((await fund.upload("mi.csv", BUY)).body);
    expect(again.accounts[0]).toMatchObject({ newCount: 0 });
    const after = FundResponse.parse((await fund.get("/api/fund")).body);
    expect(JSON.stringify([loadEntries(db), after.planned])).toBe(before);
  });

  it("H5: una prevista sin compra en el extracto sale en la cola; aceptarla la archiva", async () => {
    await put({ amountCents: 5000, weekday: 1 });
    generatePlannedBuys(db, "2026-11-09");
    // El extracto llega hasta el 12 y no trae la compra del lunes 9.
    await fund.upload("mi.csv", BUY);
    await fund.upload(
      "mi2.csv",
      myInvestorCsv([
        ["06/11/2026", "OTRO CARGO", "-2,00"],
        ["12/11/2026", "OTRO CARGO", "-1,00"],
      ]),
    );
    const queue = ReviewResponse.parse((await fund.get("/api/review")).body);
    const missed = queue.fund.filter((f) => f.kind === "MISSED_BUY");
    expect(missed).toHaveLength(1);
    expect(missed[0]).toMatchObject({
      entry: null,
      dueDate: "2026-11-09",
      amountCents: 5000,
      explanation:
        "La aportación prevista del 9 nov no está en el extracto de MyInvestor: ¿se pausó o faltó saldo?",
    });
    expect(queue.months.some((m) => m.month === "2026-11")).toBe(true);
    const id = missed[0]?.id;

    expect((await fund.post(`/api/review/fund/${id}/reject`)).status).toBe(409);
    const ok = await fund.post(`/api/review/fund/${id}/accept`);
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true });
    expect(
      ReviewResponse.parse((await fund.get("/api/review")).body).fund.filter(
        (f) => f.kind === "MISSED_BUY",
      ),
    ).toEqual([]);
    // Ya archivada: no se puede volver a aceptar, y deja de salir en las previstas.
    expect((await fund.post(`/api/review/fund/${id}/accept`)).status).toBe(404);
    const list = FundResponse.parse((await fund.get("/api/fund")).body);
    expect(list.planned.map((p) => p.dueDate)).toEqual(["2026-11-02"]);
  });

  it("H4: el ajuste en dos pasos, con la diferencia antes de guardar", async () => {
    await fund.upload("mi.csv", BUY);
    price("2026-11-02", 100_000); // 50 € a 10 € → 5 participaciones
    const request = { asOf: "2026-11-02", unitsE6: 4_000_000 };

    const preview = AdjustmentPreview.parse(
      (await fund.post("/api/fund/adjustment", request)).body,
    );
    expect(preview).toEqual({
      asOf: "2026-11-02",
      computedUnitsE6: 5_000_000,
      unitsE6: 4_000_000,
      diffUnitsE6: -1_000_000,
    });
    expect(FundResponse.parse((await fund.get("/api/fund")).body).position.unitsE6).toBe(5_000_000);

    const saved = AdjustmentPreview.parse(
      (await fund.post("/api/fund/adjustment", { ...request, confirm: true })).body,
    );
    expect(saved).toEqual(preview);
    const after = FundResponse.parse((await fund.get("/api/fund")).body);
    expect(after.position.unitsE6).toBe(4_000_000);
    expect(after.position.contributedCents).toBe(5000); // el libro no se toca

    const future = await fund.post("/api/fund/adjustment", { ...request, asOf: "2026-11-03" });
    expect(future.status).toBe(409);
    expect((await fund.post("/api/fund/adjustment", { asOf: "ayer", unitsE6: 1 })).status).toBe(
      400,
    );
  });

  it("H4b: el ajuste con lo invertido corrige «aportado» sin tocar el libro", async () => {
    await fund.upload("mi.csv", BUY);
    price("2026-11-02", 100_000);
    const request = { asOf: "2026-11-02", unitsE6: 5_000_000, investedCents: 7_000 };

    const preview = AdjustmentPreview.parse(
      (await fund.post("/api/fund/adjustment", request)).body,
    );
    expect(preview).toMatchObject({
      computedContributedCents: 5000,
      investedCents: 7_000,
      diffInvestedCents: 2_000,
    });
    expect(FundResponse.parse((await fund.get("/api/fund")).body).position.contributedCents).toBe(
      5000,
    );

    await fund.post("/api/fund/adjustment", { ...request, confirm: true });
    const after = FundResponse.parse((await fund.get("/api/fund")).body);
    expect(after.position.contributedCents).toBe(7_000);
    expect(after.position.valueCents).toBe(5_000);
    expect(after.position.gainCents).toBe(-2_000);
    const entries = db.prepare("SELECT COUNT(*) AS n FROM journal_entries").get() as { n: number };
    expect(entries.n).toBe(1); // sigue la compra del CSV: no se creó ningún asiento

    expect(
      (await fund.post("/api/fund/adjustment", { ...request, investedCents: -5 })).status,
    ).toBe(400);
  });

  it("sin el fondo dado de alta, la API lo dice", async () => {
    const fresh = openDb(":memory:");
    const client = apiClient(fresh, fundManifest);
    expect((await client.get("/api/fund")).status).toBe(404);
    expect((await putTo(client, { amountCents: 5000, weekday: 1 })).status).toBe(409);
    fresh.close();
  });
});

describe("préstamos (encargo 006, P2)", () => {
  // NOW es el lunes 2 de noviembre de 2026. Cifras inventadas: el cuadro A de ledger-engine.
  const loanBody = (over: Record<string, unknown> = {}) => ({
    name: "Hipoteca de prueba",
    lender: "Banco de prueba",
    payAccountId: "a",
    conceptPattern: "prestamo 0001",
    sharePct: 100,
    terms: {
      principalCents: 1_200_000,
      signedOn: "2025-12-10",
      firstDueOn: "2026-01-31",
      termMonths: 24,
      rateE6: 30_000,
      dueRule: "EOM",
      dueDay: null,
      businessDay: "PREVIOUS",
      dayCount: "30_360",
      adjustment: "WITH_FIRST",
    },
    feeTiers: [
      { pctE6: 5_000, basis: "YEARS_SINCE_SIGNING", fromMonths: 0, toMonths: 60, isMax: true },
    ],
    statedPending: { on: "2026-10-31", cents: 710_806 },
    ...over,
  });
  let loans: ReturnType<typeof apiClient>;
  beforeEach(() => {
    loans = apiClient(db, manifest, () => NOW);
    ensureUncategorized(db);
    for (const def of manifest.accounts) ensureAccount(db, def);
  });

  it("sin préstamos: la lista va vacía", async () => {
    const res = await loans.get("/api/loans");
    expect(res.status).toBe(200);
    expect(z.array(LoanSummary).parse(res.body)).toEqual([]);
  });

  it("la vista previa dice «la app calculaba X; tú dices Y» y no guarda nada", async () => {
    const res = await loans.post("/api/loans/preview", loanBody());
    expect(res.status).toBe(200);
    expect(LoanPreview.parse(res.body)).toMatchObject({
      computedPendingCents: 710_806,
      statedPendingCents: 710_806,
      diffCents: 0,
    });
    expect(((await loans.get("/api/loans")).body as unknown[]).length).toBe(0);
  });

  it("el alta devuelve la ficha, y la lista y la ficha la traen", async () => {
    const created = await loans.post("/api/loans", loanBody());
    expect(created.status).toBe(201);
    const detail = LoanDetail.parse(created.body);
    expect(detail).toMatchObject({ id: "hipoteca-de-prueba", pendingCents: 710_806 });
    expect(detail.rows).toHaveLength(24);
    const list = z.array(LoanSummary).parse((await loans.get("/api/loans")).body);
    expect(list.map((l) => l.id)).toEqual(["hipoteca-de-prueba"]);
    const one = await loans.get("/api/loans/hipoteca-de-prueba");
    expect(LoanDetail.parse(one.body).rows).toEqual(detail.rows);
  });

  it("PATCH corrige un alta: enseña antes lo que cambia y solo con «confirm» lo guarda (024)", async () => {
    const created = LoanDetail.parse((await loans.post("/api/loans", loanBody())).body);
    const url = "/api/loans/hipoteca-de-prueba";
    const cambios = { name: "Casa", due: { rule: "DAY", day: 5 } };
    const seen = EditLoanResult.parse((await loans.patch(url, cambios)).body);
    expect(seen.applied).toBe(false);
    expect(seen.after.nextOn).not.toBe(seen.before.nextOn);
    expect(LoanDetail.parse((await loans.get(url)).body).rows).toEqual(created.rows);
    const done = await loans.patch(url, { ...cambios, confirm: true });
    expect(done.status).toBe(200);
    expect(EditLoanResult.parse(done.body)).toEqual({ ...seen, applied: true });
    const after = LoanDetail.parse((await loans.get(url)).body);
    expect(after.name).toBe("Casa");
    expect(after.rows.find((r) => r.next)?.dueOn).toBe(seen.after.nextOn);
    // El saldo puesto sigue tras la misma cuota: lo que se paga cada mes no cambia.
    expect(after.pendingCents).toBe(created.pendingCents);
    const left = (d: LoanDetail) =>
      d.rows.filter((r) => r.n > 10).map((r) => [r.n, r.paymentCents]);
    expect(left(after)).toEqual(left(created));
    expect((await loans.patch(url, {})).status).toBe(400);
    expect((await loans.patch("/api/loans/no-existe", { name: "X" })).status).toBe(404);
  });

  it("P9: marcar y desmarcar la deuda de la vivienda; 404 si no existe; el alta lo admite", async () => {
    const created = LoanDetail.parse((await loans.post("/api/loans", loanBody())).body);
    expect(created.securesHome).toBe(false);
    const on = await loans.post("/api/loans/hipoteca-de-prueba/home", { securesHome: true });
    expect(on.status).toBe(200);
    expect(LoanDetail.parse(on.body).securesHome).toBe(true);
    const list = z.array(LoanSummary).parse((await loans.get("/api/loans")).body);
    expect(list[0]?.securesHome).toBe(true);
    const off = await loans.post("/api/loans/hipoteca-de-prueba/home", { securesHome: false });
    expect(LoanDetail.parse(off.body).securesHome).toBe(false);
    expect((await loans.post("/api/loans/no-existe/home", { securesHome: true })).status).toBe(404);
    expect((await loans.post("/api/loans/hipoteca-de-prueba/home", {})).status).toBe(400);
  });

  it("P9: un alta sin el campo (la app ya instalada) queda sin vincular, y con él, vinculada", async () => {
    const body = loanBody() as Record<string, unknown>;
    body.securesHome = undefined;
    const plain = LoanDetail.parse((await loans.post("/api/loans", body)).body);
    expect(plain.securesHome).toBe(false);
    const other = await loans.post(
      "/api/loans",
      loanBody({ name: "Otra", conceptPattern: "prestamo 0009", securesHome: true }),
    );
    expect(LoanDetail.parse(other.body).securesHome).toBe(true);
  });

  it("patrimonio (P5): el neto resta mi parte de la deuda y suma la vivienda; el saldo total no se mueve", async () => {
    const total = async () =>
      (
        (await loans.get("/api/accounts")).body as { accounts: Array<{ balanceCents: number }> }
      ).accounts.reduce((n, a) => n + a.balanceCents, 0);
    const empty = NetWorthResponse.parse((await loans.get("/api/net-worth")).body);
    expect(empty).toMatchObject({ debtsCents: 0, loans: [], missingPending: [] });
    const before = await total();
    await loans.post("/api/loans", loanBody());
    await loans.app.request("/api/valuations", {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ target: "home", valueCents: 21_500_000, asOf: "2026-03-14" }),
    });
    const worth = NetWorthResponse.parse((await loans.get("/api/net-worth")).body);
    expect(worth.debtsCents).toBe(710_806);
    expect(worth.netCents).toBe(worth.assetsCents - 710_806);
    expect(worth.assets.find((a) => a.kind === "HOME")?.valueCents).toBe(21_500_000);
    expect(await total()).toBe(before);
    const panel = PanelResponse.parse((await loans.get("/api/panel")).body);
    expect(panel.netWorth?.debtsCents).toBe(710_806);
    expect(panel.balance.totalCents).toBe(before);
  });

  it("simulador (P5): calcula y no apunta nada; cuerpo mal, 400; préstamo que no existe, 404", async () => {
    await loans.post("/api/loans", loanBody());
    const entriesBefore = ((await loans.get("/api/entries")).body as { entries: unknown[] }).entries
      .length;
    const ok = await loans.post("/api/loans/hipoteca-de-prueba/simulate", {
      amountCents: 200_000,
      on: "2026-11-30",
      mode: "REDUCE_TERM",
    });
    expect(ok.status).toBe(200);
    const result = SimulateResult.parse(ok.body);
    expect(result.savedInterestCents).toBeGreaterThan(0);
    expect(result.feeIsMax).toBe(true);
    expect(((await loans.get("/api/entries")).body as { entries: unknown[] }).entries.length).toBe(
      entriesBefore,
    );
    const bad = await loans.post("/api/loans/hipoteca-de-prueba/simulate", { amountCents: -1 });
    expect(bad.status).toBe(400);
    const missing = await loans.post("/api/loans/nada/simulate", {
      amountCents: 1,
      on: "2026-11-30",
      mode: "REDUCE_TERM",
    });
    expect(missing.status).toBe(404);
  });

  it("dar de alta un préstamo no cambia el saldo total (H14) ni la lista de cuentas", async () => {
    const before = (await loans.get<{ balance: { totalCents: number } }>("/api/panel")).body;
    const accountsBefore = (await loans.get<{ accounts: Array<{ id: string }> }>("/api/accounts"))
      .body;
    await loans.post("/api/loans", loanBody());
    const after = (await loans.get<{ balance: { totalCents: number } }>("/api/panel")).body;
    const accountsAfter = (await loans.get<{ accounts: Array<{ id: string }> }>("/api/accounts"))
      .body;
    expect(after.balance.totalCents).toBe(before.balance.totalCents);
    expect(accountsAfter).toEqual(accountsBefore);
  });

  it("errores: 404 si no existe, 400 con un cuerpo que no vale o una cuenta que no existe", async () => {
    expect((await loans.get("/api/loans/nada")).status).toBe(404);
    expect((await loans.post("/api/loans", { name: "x" })).status).toBe(400);
    const noAccount = await loans.post("/api/loans", loanBody({ payAccountId: "no-existe" }));
    expect(noAccount.status).toBe(400);
    expect(JSON.stringify(noAccount.body)).toMatch(/cuenta desde la que pagas/);
    expect(
      (await loans.post("/api/loans/nada/rate", { rateE6: 1, fromInstallment: 1 })).status,
    ).toBe(404);
  });

  it("cambio del tipo: vista previa y, con confirm, queda apuntado", async () => {
    await loans.post("/api/loans", loanBody());
    const preview = await loans.post("/api/loans/hipoteca-de-prueba/rate", {
      rateE6: 20_000,
      fromInstallment: 12,
    });
    expect(RateChangeResult.parse(preview.body)).toMatchObject({ applied: false });
    const done = await loans.post("/api/loans/hipoteca-de-prueba/rate", {
      rateE6: 20_000,
      fromInstallment: 12,
      confirm: true,
    });
    expect(RateChangeResult.parse(done.body).applied).toBe(true);
    const detail = LoanDetail.parse((await loans.get("/api/loans/hipoteca-de-prueba")).body);
    expect(detail.rows[11]?.paymentCents).toBe(RateChangeResult.parse(done.body).paymentAfterCents);
  });

  it("ajustar el saldo: la vista previa y, con confirm, la deuda queda en ese saldo", async () => {
    await loans.post("/api/loans", loanBody());
    const preview = await loans.post("/api/loans/hipoteca-de-prueba/balance", {
      on: "2026-11-30",
      pendingCents: 665_000,
    });
    expect(LoanPreview.parse(preview.body).statedPendingCents).toBe(665_000);
    expect(
      LoanDetail.parse((await loans.get("/api/loans/hipoteca-de-prueba")).body).pendingCents,
    ).toBe(710_806);
    await loans.post("/api/loans/hipoteca-de-prueba/balance", {
      on: "2026-11-30",
      pendingCents: 665_000,
      confirm: true,
    });
    expect(
      LoanDetail.parse((await loans.get("/api/loans/hipoteca-de-prueba")).body).pendingCents,
    ).toBe(665_000);
  });
});

describe("préstamos: cada pago baja la deuda (encargo 006, P3)", () => {
  // NOW es el lunes 2 de noviembre de 2026. Cifras inventadas: el cuadro A de ledger-engine.
  const body = {
    name: "Hipoteca de prueba",
    lender: "Banco de prueba",
    payAccountId: "a",
    conceptPattern: "prestamo 0001",
    sharePct: 100,
    terms: {
      principalCents: 1_200_000,
      signedOn: "2025-12-10",
      firstDueOn: "2026-01-31",
      termMonths: 24,
      rateE6: 30_000,
      dueRule: "EOM",
      dueDay: null,
      businessDay: "PREVIOUS",
      dayCount: "30_360",
      adjustment: "WITH_FIRST",
    },
    feeTiers: [],
    statedPending: { on: "2025-12-10", cents: 1_200_000 },
  };
  let loans: ReturnType<typeof apiClient>;
  beforeEach(() => {
    loans = apiClient(db, manifest, () => NOW);
    ensureUncategorized(db);
    for (const def of manifest.accounts) ensureAccount(db, def);
  });

  it("H3 de punta a punta: el extracto con la cuota baja la deuda sin pasar por la cola; lo raro, sí", async () => {
    await loans.post("/api/loans", body);
    const csv = myInvestorCsv([
      ["30/01/2026", "PRESTAMO 0001 CUOTA", "-515,77"],
      ["05/02/2026", "PRESTAMO 0001 EXTRA", "-600,00"],
    ]);
    expect((await loans.upload("a.csv", csv, "a")).status).toBe(200);
    const detail = LoanDetail.parse((await loans.get("/api/loans/hipoteca-de-prueba")).body);
    expect(detail.pendingCents).toBe(1_153_453);
    expect(detail.rows[0]).toMatchObject({ n: 1, paid: true, next: false });
    expect(detail.rows[1]).toMatchObject({ n: 2, paid: false, next: true });
    const review = ReviewResponse.parse((await loans.get("/api/review")).body);
    const unmatched = review.loans.filter((l) => l.kind === "UNMATCHED");
    expect(unmatched).toHaveLength(1);
    expect(unmatched[0]?.entry?.description).toBe("PRESTAMO 0001 EXTRA");
    // Las cuotas 2 a 9 ya vencieron hace más de 5 días hábiles y no han llegado.
    expect(review.loans.filter((l) => l.kind === "MISSED")).toHaveLength(8);
    const dash = (
      await loans.get<{ categories: Array<{ categoryId: string; totalCents: number }> }>(
        "/api/dashboard?month=2026-01",
      )
    ).body;
    expect(dash.categories.find((c) => c.categoryId === "prestamos")?.totalCents).toBe(51_577);
  });

  it("resolver un aviso y deshacerlo por la API; errores con su código", async () => {
    await loans.post("/api/loans", body);
    await loans.upload(
      "a.csv",
      myInvestorCsv([["05/02/2026", "PRESTAMO 0001 EXTRA", "-600,00"]]),
      "a",
    );
    const item = ReviewResponse.parse((await loans.get("/api/review")).body).loans.find(
      (l) => l.kind === "UNMATCHED",
    );
    const id = item?.id as string;
    const resolved = await loans.post(`/api/review/loans/${id}/resolve`, {
      resolution: "NOT_LOAN",
    });
    expect(resolved).toEqual({ status: 200, body: { ok: true } });
    expect(
      ReviewResponse.parse((await loans.get("/api/review")).body).loans.some((l) => l.id === id),
    ).toBe(false);
    expect(
      (await loans.post(`/api/review/loans/${id}/resolve`, { resolution: "NOT_LOAN" })).status,
    ).toBe(409);
    expect((await loans.post(`/api/review/loans/${id}/undo`)).status).toBe(200);
    expect(
      ReviewResponse.parse((await loans.get("/api/review")).body).loans.some((l) => l.id === id),
    ).toBe(true);
    expect((await loans.post("/api/review/loans/nada/resolve", { resolution: "ACK" })).status).toBe(
      404,
    );
    expect((await loans.post("/api/review/loans/nada/undo")).status).toBe(404);
    expect(
      (await loans.post(`/api/review/loans/${id}/resolve`, { resolution: "PREPAYMENT" })).status,
    ).toBe(400);
    expect(
      (await loans.post(`/api/review/loans/${id}/resolve`, { resolution: "ACK" })).status,
    ).toBe(400);
  });

  it("la vista previa del alta cuenta lo ya importado, y el alta hace la copia antes de reescribir", async () => {
    const dir = mkdtempSync(join(tmpdir(), "finanzas-route-"));
    const file = openDb(join(dir, "data", "f.sqlite"));
    try {
      ensureUncategorized(file);
      addBank(file, "a");
      addMovement(file, {
        id: "h1",
        date: "2026-01-30",
        cents: -51_577,
        description: "PRESTAMO 0001",
        account: "a",
      });
      addMovement(file, {
        id: "h2",
        date: "2026-02-03",
        cents: -60_000,
        description: "PRESTAMO 0001 EXTRA",
        account: "a",
      });
      const client = apiClient(file, undefined, () => NOW);
      const preview = LoanPreview.parse((await client.post("/api/loans/preview", body)).body);
      expect(preview).toMatchObject({ matchedPayments: 1, toReview: 1 });
      expect(existsSync(join(dir, "data", backupFileName(NOW)))).toBe(false);
      const created = await client.post("/api/loans", body);
      expect(created.status).toBe(201);
      // La copia es de antes de reescribir: el cargo sigue con dos apuntes.
      const copy = openDb(join(dir, "data", backupFileName(NOW)));
      expect(copy.prepare("SELECT COUNT(*) AS n FROM splits WHERE entry_id = 'h1'").get()).toEqual({
        n: 2,
      });
      copy.close();
      expect(file.prepare("SELECT COUNT(*) AS n FROM splits WHERE entry_id = 'h1'").get()).toEqual({
        n: 3,
      });
    } finally {
      file.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("reglas de transferencia y valores a mano (encargo 006, P4)", () => {
  // NOW es el lunes 2 de noviembre de 2026.
  const piasManifest = parseManifest(
    JSON.stringify({
      version: 1,
      accounts: [
        ...[
          ["bbva-test", "BBVA de prueba", "b.csv"],
          ["bbva-pias", "BBVA PIAS", "p.csv"],
        ].map(([id, name, file]) => ({
          id,
          name,
          institution: "BBVA",
          openingDate: "2026-01-01",
          openingBalanceCents: 0,
          openingSource: { kind: "independent", note: "prueba" },
          files: [file],
        })),
      ],
    }),
  );
  let pias: ReturnType<typeof apiClient>;
  beforeEach(() => {
    pias = apiClient(db, piasManifest, () => NOW);
  });
  const put = async (path: string, body: unknown) => {
    const res = await pias.app.request(path, {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };

  it("GET /api/transfer-rules: las dos reglas sembradas", async () => {
    const res = await pias.get("/api/transfer-rules");
    expect(res.status).toBe(200);
    const { rules } = TransferRulesResponse.parse(res.body);
    expect(rules.map((r) => [r.id, r.pattern, r.toAccountId])).toEqual([
      ["tr_inversion", "inversion", "myinvestor-cuenta"],
      ["tr_pias", "cuotas sucesivas", "bbva-pias"],
    ]);
  });

  it("PUT /api/transfer-rules/:id activa, desactiva y cambia el texto; errores con su código", async () => {
    const off = await put("/api/transfer-rules/tr_pias", {
      active: true,
      pattern: "  Cuotas SUCESIVAS ",
    });
    expect(TransferRule.parse(off.body)).toEqual({
      id: "tr_pias",
      pattern: "cuotas sucesivas",
      toAccountId: "bbva-pias",
      active: true,
    });
    expect((await put("/api/transfer-rules/nada", { active: true })).status).toBe(404);
    expect((await put("/api/transfer-rules/tr_pias", {})).status).toBe(400);
    expect((await put("/api/transfer-rules/tr_pias", { pattern: " " })).status).toBe(400);
  });

  it("valores a mano: sin valor es null; al ponerlo sale con su fecha y no cambia ingresos ni gastos", async () => {
    const empty = ValuationInfo.parse((await pias.get("/api/valuations?target=home")).body);
    expect(empty).toMatchObject({ valueCents: null, asOf: null, stale: false });
    const dashBefore = (await pias.get("/api/dashboard?month=2026-11")).body;
    const done = await put("/api/valuations", {
      target: "home",
      valueCents: 21_500_000,
      asOf: "2025-10-01",
    });
    expect(done.status).toBe(200);
    expect(ValuationInfo.parse(done.body)).toMatchObject({
      valueCents: 21_500_000,
      asOf: "2025-10-01",
      stale: true,
    });
    expect((await pias.get("/api/dashboard?month=2026-11")).body).toEqual(dashBefore);
    expect(((await pias.get("/api/entries")).body as { entries: unknown[] }).entries).toHaveLength(
      0,
    );
  });

  it("vivienda que se actualiza sola: se enciende con comunidad y punto de partida (encargo 021)", async () => {
    const off = HomeEstimate.parse((await pias.get("/api/home-estimate")).body);
    expect(off).toEqual({
      enabled: false,
      region: null,
      base: null,
      quarter: null,
      waitingBaseQuarter: false,
      lastCheck: null,
    });
    expect((await put("/api/home-estimate", { enabled: true })).status).toBe(400);
    expect((await put("/api/home-estimate", { enabled: true, region: "marte" })).status).toBe(400);
    expect((await put("/api/home-estimate", { enabled: true, region: "galicia" })).status).toBe(
      400,
    );
    const on = await put("/api/home-estimate", {
      enabled: true,
      region: "galicia",
      base: { valueCents: 18_000_000, asOf: "2025-04-01" },
    });
    expect(on.status).toBe(200);
    expect(HomeEstimate.parse(on.body)).toMatchObject({
      enabled: true,
      region: "galicia",
      base: { valueCents: 18_000_000, asOf: "2025-04-01" },
    });
    // El valor de partida es un valor a mano más: Patrimonio ya lo enseña.
    const home = ValuationInfo.parse((await pias.get("/api/valuations?target=home")).body);
    expect(home).toMatchObject({ valueCents: 18_000_000, source: "MANUAL", quarter: null });
    const offAgain = await put("/api/home-estimate", { enabled: false });
    expect(HomeEstimate.parse(offAgain.body)).toMatchObject({ enabled: false, region: "galicia" });
  });

  it("valores a mano: errores", async () => {
    expect((await pias.get("/api/valuations")).status).toBe(400);
    expect((await pias.get("/api/valuations?target=coche")).status).toBe(400);
    expect((await pias.get("/api/valuations?target=account:nada")).status).toBe(404);
    expect(
      (await put("/api/valuations", { target: "home", valueCents: -1, asOf: "2026-03-14" })).status,
    ).toBe(400);
    expect(
      (await put("/api/valuations", { target: "home", valueCents: 1, asOf: "2026-11-03" })).status,
    ).toBe(400);
    expect(
      (await put("/api/valuations", { target: "account:nada", valueCents: 1, asOf: "2026-03-14" }))
        .status,
    ).toBe(400);
  });

  it("los PIAS a su valor a mano más lo aportado: la cuenta lo dice y el saldo total lo suma", async () => {
    ensureUncategorized(db);
    for (const def of piasManifest.accounts) ensureAccount(db, def);
    await pias.upload(
      "p.csv",
      myInvestorCsv([["05/03/2026", "APORT. PERIOD.", "50,00"]]),
      "bbva-pias",
    );
    const before = (await pias.get<{ balance: { totalCents: number } }>("/api/panel")).body.balance
      .totalCents;
    expect(before).toBe(5_000);
    await put("/api/valuations", {
      target: "account:bbva-pias",
      valueCents: 71_340,
      asOf: "2026-03-10",
    });
    const accounts = (
      await pias.get<{
        accounts: Array<{ id: string; balanceCents: number; marketValueCents?: number }>;
      }>("/api/accounts")
    ).body.accounts;
    expect(accounts.find((a) => a.id === "bbva-pias")).toMatchObject({
      balanceCents: 5_000,
      marketValueCents: 71_340,
    });
    expect(
      (await pias.get<{ balance: { totalCents: number } }>("/api/panel")).body.balance.totalCents,
    ).toBe(71_340);
    expect(
      ValuationInfo.parse((await pias.get("/api/valuations?target=account:bbva-pias")).body),
    ).toMatchObject({
      valueCents: 71_340,
      asOf: "2026-03-10",
    });
  });

  it("H11 de punta a punta: «Cuotas sucesivas» sube los PIAS sin esperar a su extracto; el extracto luego no duplica", async () => {
    ensureUncategorized(db);
    for (const def of piasManifest.accounts) ensureAccount(db, def);
    await put("/api/transfer-rules/tr_pias", { active: true });
    const total = async () =>
      (await pias.get<{ balance: { totalCents: number } }>("/api/panel")).body.balance.totalCents;
    const before = await total();
    // La sincronización (aquí, un extracto del banco): una salida «Cuotas sucesivas».
    await pias.upload(
      "b.csv",
      myInvestorCsv([["02/11/2026", "CUOTAS SUCESIVAS", "-50,00"]]),
      "bbva-test",
    );
    const balances = async () =>
      Object.fromEntries(
        (
          await pias.get<{ accounts: Array<{ id: string; balanceCents: number }> }>("/api/accounts")
        ).body.accounts.map((a) => [a.id, a.balanceCents]),
      );
    expect(await balances()).toMatchObject({ "bbva-test": -5_000, "bbva-pias": 5_000 });
    expect(await total()).toBe(before);
    expect(
      ((await pias.get("/api/review")).body as { uncategorized: unknown[] }).uncategorized,
    ).toEqual([]);
    const entries = async () =>
      (
        await pias.get<{ entries: Array<{ status: string; type: string }> }>(
          "/api/entries?accountId=bbva-pias",
        )
      ).body.entries;
    expect(await entries()).toMatchObject([{ type: "TRANSFER", status: "POSTED" }]);
    // Después llega el extracto de los PIAS: se casa con esa aportación, no cuenta dos veces.
    await pias.upload(
      "p.csv",
      myInvestorCsv([["02/11/2026", "APORT. PERIOD.", "50,00"]]),
      "bbva-pias",
    );
    expect(await entries()).toMatchObject([{ type: "TRANSFER", status: "RECONCILED" }]);
    expect(await balances()).toMatchObject({ "bbva-pias": 5_000 });
    expect(await total()).toBe(before);
  });
});

describe("recibos y recurrentes (encargo 007, P2)", () => {
  let bills: ReturnType<typeof apiClient>;
  let book: Db;
  const put = async (path: string, body: unknown) => {
    const res = await bills.app.request(path, {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  beforeEach(() => {
    book = openBillsDb();
    seedLedger(book);
    bills = apiClient(book, undefined, () => BILLS_NOW);
  });
  afterEach(() => book.close());

  it("el mes sale con propuestas y, tras añadir una, sin ella; el libro no cambia", async () => {
    const before = rowCounts(book);
    const month = BillsMonth.parse((await bills.get("/api/bills")).body);
    expect(month).toMatchObject({ month: "2026-11", today: "2026-11-15", proposalsCount: 6 });
    const proposals = z.array(BillProposal).parse((await bills.get("/api/bills/proposals")).body);
    expect(proposals).toHaveLength(6);
    const created = await bills.post("/api/bills", {
      proposal: { key: "FORMA GIMNASIO", bandCents: 3500 },
    });
    expect(created.status).toBe(201);
    const detail = BillDetail.parse(created.body);
    expect(detail.name).toBe("Gimnasio forma");
    const after = BillsMonth.parse((await bills.get("/api/bills?month=2026-10")).body);
    expect(after.proposalsCount).toBe(5);
    expect(after.bills).toHaveLength(1);
    const counts = rowCounts(book);
    expect({ ...counts, bills: 0, bill_keys: 0 }).toEqual({ ...before, bills: 0, bill_keys: 0 });
  });

  it("editar, parar, unir, quitar y descartar", async () => {
    const a = BillDetail.parse(
      (await bills.post("/api/bills", { proposal: { key: "FORMA GIMNASIO", bandCents: 3500 } }))
        .body,
    );
    const b = BillDetail.parse(
      (await bills.post("/api/bills", { proposal: { key: "LUZ SUR", bandCents: 0 } })).body,
    );
    const patched = await bills.patch(`/api/bills/${a.id}`, { name: "Gym", paused: true });
    expect(BillDetail.parse(patched.body).name).toBe("Gym");
    const merged = await bills.post(`/api/bills/${a.id}/merge`, { otherId: b.id });
    expect(BillDetail.parse(merged.body).keys).toHaveLength(2);
    expect((await bills.get(`/api/bills/${b.id}`)).status).toBe(404);
    expect((await bills.del(`/api/bills/${a.id}?dismiss=1`)).status).toBe(200);
    const proposals = z.array(BillProposal).parse((await bills.get("/api/bills/proposals")).body);
    expect(proposals.some((p) => p.key === "FORMA GIMNASIO")).toBe(false);
    await bills.post("/api/bills/proposals/undismiss", { key: "FORMA GIMNASIO", bandCents: 3500 });
    await bills.post("/api/bills/proposals/dismiss", { key: "LUZ SUR", bandCents: 0 });
    const again = z.array(BillProposal).parse((await bills.get("/api/bills/proposals")).body);
    expect(again.map((p) => p.key)).toContain("FORMA GIMNASIO");
    expect(again.map((p) => p.key)).not.toContain("LUZ SUR");
  });

  it("errores: propuesta que ya no existe (404), cuerpo inválido (400), mes inválido (400), repetido (409)", async () => {
    const body = { proposal: { key: "FORMA GIMNASIO", bandCents: 3500 } };
    await bills.post("/api/bills", body);
    expect((await bills.post("/api/bills", body)).status).toBe(404);
    expect((await bills.post("/api/bills", { nada: 1 })).status).toBe(400);
    expect((await bills.get("/api/bills?month=2026-13")).status).toBe(400);
    expect((await bills.get("/api/bills/no-existe")).status).toBe(404);
    expect((await bills.patch("/api/bills/no-existe", { name: "x" })).status).toBe(404);
    const out = book
      .prepare("SELECT id FROM journal_entries WHERE description LIKE '%GIMNASIO%' LIMIT 1")
      .get() as { id: string };
    expect((await bills.post("/api/bills", { entryId: out.id, period: "MONTHLY" })).status).toBe(
      409,
    );
  });

  it("la nómina: candidatos, elegir, reponer", async () => {
    const list = PaydayCandidatesResponse.parse(
      (await bills.get("/api/bills/payday-candidates")).body,
    );
    expect(list.candidates.map((c) => c.key)).toContain("BETA EMPRESA NOMINA");
    expect((await put("/api/bills/payday", { key: "NO EXISTE" })).status).toBe(400);
    expect((await put("/api/bills/payday", { key: "ALFA EMPRESA NOMINA" })).status).toBe(200);
    const chosen = BillsMonth.parse((await bills.get("/api/bills")).body);
    expect(chosen.payday).toMatchObject({ key: "ALFA EMPRESA NOMINA", chosen: true });
    expect((await bills.del("/api/bills/payday")).status).toBe(200);
    expect(BillsMonth.parse((await bills.get("/api/bills")).body).payday?.chosen).toBe(false);
  });

  it("sin token no hay nada", async () => {
    const res = await bills.app.request("/api/bills");
    expect(res.status).toBe(401);
  });
});

describe("GET /api/reports/results (encargo 009)", () => {
  it("200 con el periodo y la comparación; 400 con frase si la entrada no vale", async () => {
    await api.upload("a.csv", A);
    const ok = await api.get("/api/reports/results?from=2026-03&compare=avg3");
    expect(ok.status).toBe(200);
    expect(ResultsResponse.parse(ok.body)).toMatchObject({
      from: "2026-03-01",
      to: "2026-03-31",
      partial: false,
    });
    const reversed = await api.get("/api/reports/results?from=2026-03&to=2026-02");
    expect(reversed.status).toBe(400);
    expect((reversed.body as { error: string }).error).toMatch(/anterior a «from»/);
    const long = await api.get("/api/reports/results?from=2024-01&to=2026-01");
    expect(long.status).toBe(400);
    expect((long.body as { error: string }).error).toMatch(/24 meses/);
    expect((await api.get("/api/reports/results")).status).toBe(400);
    expect((await api.get("/api/reports/results?from=2026-03&compare=x")).status).toBe(400);
  });
});

describe("GET /api/reports/flow (encargo 010, P4)", () => {
  it("200 con el diagrama que cuadra; 400 con un mes que no vale", async () => {
    await api.upload("a.csv", A);
    const ok = await api.get("/api/reports/flow?month=2026-03");
    expect(ok.status).toBe(200);
    const f = FlowResponse.parse(ok.body);
    const total = (nodes: { cents: number }[]) => nodes.reduce((n, x) => n + x.cents, 0);
    expect(total(f.sources)).toBe(total(f.uses));
    expect(f.period.month).toBe("2026-03");
    expect((await api.get("/api/reports/flow")).status).toBe(200);
    expect((await api.get("/api/reports/flow?month=2026-13")).status).toBe(400);
  });
});

describe("perfil del asistente (encargo 009, P2)", () => {
  const putProfile = async (body: unknown) => {
    const res = await api.app.request("/api/assistant/profile", {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };

  it("GET da el perfil sin parte escrita; PUT guarda y devuelve el perfil nuevo", async () => {
    const first = await api.get("/api/assistant/profile");
    expect(first.status).toBe(200);
    expect(AssistantProfile.parse(first.body)).toMatchObject({ written: null, updatedAt: null });

    const saved = await putProfile({ written: "Cobro a final de mes." });
    expect(saved.status).toBe(200);
    const profile = AssistantProfile.parse(saved.body);
    expect(profile.written).toBe("Cobro a final de mes.");
    expect(profile.text).toContain("Cobro a final de mes.");
    expect(AssistantProfile.parse((await api.get("/api/assistant/profile")).body).written).toBe(
      "Cobro a final de mes.",
    );

    const cleared = await putProfile({ written: "" });
    expect(AssistantProfile.parse(cleared.body).written).toBeNull();
  });

  it("2.000 caracteres valen; 2.001 dan 400 con la frase en fields.written y no guardan", async () => {
    const ok = await putProfile({ written: "a".repeat(2000) });
    expect(ok.status).toBe(200);
    const bad = await putProfile({ written: "b".repeat(2001) });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ fields: { written: "Como mucho 2.000 caracteres." } });
    expect(AssistantProfile.parse((await api.get("/api/assistant/profile")).body).written).toBe(
      "a".repeat(2000),
    );
    expect((await putProfile({ otro: 1 })).status).toBe(400);
  });
});

describe("ajustes de la app y periodo (encargo 010, P2)", () => {
  const putSettings = async (body: unknown) => {
    const res = await api.app.request("/api/settings/app", {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };

  it("GET da los de por defecto y PUT guarda solo lo que trae", async () => {
    const first = await api.get("/api/settings/app");
    expect(first.status).toBe(200);
    expect(AppSettings.parse(first.body)).toEqual(DEFAULT_APP_SETTINGS);
    const saved = await putSettings({ monthStart: "PAYDAY" });
    expect(saved.status).toBe(200);
    expect(AppSettings.parse(saved.body)).toEqual({
      ...DEFAULT_APP_SETTINGS,
      monthStart: "PAYDAY",
    });
    expect(AppSettings.parse((await api.get("/api/settings/app")).body).monthStart).toBe("PAYDAY");
  });

  it("400 con frase para un valor desconocido, un PUT vacío y un cuerpo que no es JSON", async () => {
    const bad = await putSettings({ monthStart: "DAY_15" });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toContain("El mes empieza el día 1 o el día que cobras");
    expect((await putSettings({})).status).toBe(400);
    expect((await putSettings("no es json")).status).toBe(400);
  });

  it("GET /api/period: el mes natural de hoy, el de un mes pedido y 400 con un mes mal escrito", async () => {
    const today = Period.parse((await api.get("/api/period")).body);
    expect(today).toMatchObject({ kind: "CALENDAR", late: false, note: null });
    expect(today.from).toMatch(/^\d{4}-\d{2}-01$/);
    const feb = Period.parse((await api.get("/api/period?month=2027-02")).body);
    expect(feb).toMatchObject({ from: "2027-02-01", to: "2027-02-28" });
    expect((await api.get("/api/period?month=febrero")).status).toBe(400);
  });
});

describe("objetivos, cuenta común y techo (encargo 010, P3)", () => {
  let book: Db;
  let plan: ReturnType<typeof apiClient>;
  const put = async (body: unknown) => {
    const res = await plan.app.request("/api/settings/app", {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as { error?: string } };
  };
  const create = (over: Record<string, unknown> = {}) =>
    plan.post<{ id: string; pct: number }>("/api/goals", {
      name: "Viaje",
      targetCents: 100_000,
      dueOn: null,
      ...over,
    });
  beforeEach(() => {
    book = openBillsDb();
    plan = apiClient(book, undefined, () => BILLS_NOW);
  });
  afterEach(() => book.close());

  it("GET /api/plan: sin cuenta común, las candidatas; con ella, el saldo, y el panel trae `plan`", async () => {
    const first = PlanResponse.parse((await plan.get("/api/plan")).body);
    expect(first.shared).toBeNull();
    expect(first.candidates.map((c) => c.accountId).sort()).toEqual(["ahorro", "banco"]);
    expect(first.cap.on).toBe(false);
    expect(PanelResponse.parse((await plan.get("/api/panel")).body).plan ?? null).toBeNull();
    expect((await put({ sharedAccountId: "ahorro" })).status).toBe(200);
    const second = PlanResponse.parse((await plan.get("/api/plan")).body);
    expect(second.shared).toMatchObject({ accountId: "ahorro", balanceCents: 500_000 });
    expect(PanelResponse.parse((await plan.get("/api/panel")).body).plan?.shared?.name).toBe(
      "Cuenta del banco",
    );
  });

  it("los ajustes: la cuenta común tiene que ser tuya y el techo, mayor que 0 (400 con frase)", async () => {
    const bad = await put({ sharedAccountId: "no-existe" });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe("La cuenta común tiene que ser una de tus cuentas.");
    const zero = await put({ spendCap: { on: true, cents: 0 } });
    expect(zero.status).toBe(400);
    expect(zero.body.error).toBe("El techo de gasto tiene que ser mayor que 0.");
    expect((await put({ spendCap: { on: true, cents: 80_000 } })).status).toBe(200);
  });

  it("crear (201), editar, apartar, quitar, borrar y «Deshacer»", async () => {
    await put({ sharedAccountId: "ahorro" });
    const made = await create();
    expect(made.status).toBe(201);
    const id = made.body.id;
    const patched = await plan.patch<{ name: string }>(`/api/goals/${id}`, { name: "Japón" });
    expect(patched.body.name).toBe("Japón");
    const saved = PlanResponse.parse(
      (await plan.post(`/api/goals/${id}/save`, { cents: 30_000 })).body,
    );
    expect(saved.shared?.savedCents).toBe(30_000);
    const released = PlanResponse.parse(
      (await plan.post(`/api/goals/${id}/release`, { cents: 10_000 })).body,
    );
    expect(released.goals[0]?.savedCents).toBe(20_000);
    expect((await plan.del(`/api/goals/${id}`)).status).toBe(200);
    expect(PlanResponse.parse((await plan.get("/api/plan")).body).goals).toEqual([]);
    const back = await plan.post<{ savedCents: number }>(`/api/goals/${id}/restore`);
    expect(back.status).toBe(200);
    expect(back.body.savedCents).toBe(20_000);
  });

  it("400 con frase: nombre de 61, meta 0, importe 0, apartar de más y quitar de más", async () => {
    await put({ sharedAccountId: "ahorro" });
    const long = await create({ name: "a".repeat(61) });
    expect(long.status).toBe(400);
    expect(JSON.stringify(long.body)).toContain("El nombre puede tener hasta 60 caracteres");
    const meta = await create({ targetCents: 0 });
    expect(meta.status).toBe(400);
    expect(JSON.stringify(meta.body)).toContain("La meta tiene que ser mayor que 0");
    const id = (await create()).body.id;
    expect((await plan.post(`/api/goals/${id}/save`, { cents: 0 })).status).toBe(400);
    const over = await plan.post<{ error: string }>(`/api/goals/${id}/save`, { cents: 600_000 });
    expect(over.status).toBe(400);
    expect(over.body.error.replaceAll(" ", " ")).toBe("Solo hay 5.000,00 € libres en la cuenta.");
    const less = await plan.post<{ error: string }>(`/api/goals/${id}/release`, { cents: 1 });
    expect(less.status).toBe(400);
    expect(less.body.error.replaceAll(" ", " ")).toBe("Este objetivo solo tiene 0,00 € apartados.");
  });

  it("404 con un objetivo que no existe", async () => {
    expect((await plan.patch("/api/goals/nope", { name: "X" })).status).toBe(404);
    expect((await plan.del("/api/goals/nope")).status).toBe(404);
    expect((await plan.post("/api/goals/nope/restore")).status).toBe(404);
    expect((await plan.post("/api/goals/nope/save", { cents: 5 })).status).toBe(404);
    expect((await plan.post("/api/goals/nope/release", { cents: 5 })).status).toBe(404);
  });
});
