/**
 * Propuestas de Claude por el MCP (encargo 001, P3, H12): cada propuesta deja algo pendiente y no
 * cambia ningún asiento ni saldo; solo el usuario las acepta.
 */
import type {
  AcceptRuleProposalResponse,
  CorrectionResponse,
  EntriesResponse,
  EntryProposalResponse,
  ProposalsResponse,
  ReviewResponse,
  RuleProposalResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { apiClient, myInvestorCsv, NOW, testManifest } from "../server/test-support";
import { reviewPendingCount } from "./review";

const manifest = testManifest({ a: ["a.csv"], b: ["b.csv"] });

let db: Db;
let api: ReturnType<typeof apiClient>;

beforeEach(async () => {
  db = openDb(":memory:");
  // Un reloj que avanza un segundo en cada lectura: proponer y revisar no caen en el mismo instante.
  let tick = 0;
  api = apiClient(db, manifest, () => new Date(Date.parse(NOW) + ++tick * 1000).toISOString());
  await api.upload(
    "a.csv",
    myInvestorCsv([
      ["01/10/2026", "MERCADONA VALENCIA", "-30,00"],
      ["02/10/2026", "MERCADONA VALENCIA", "-12,50"],
      ["03/10/2026", "LIBRERIA INVENTADA", "-8,00"],
    ]),
  );
});
afterEach(() => db.close());

/** Lo que importa del libro: asientos, apuntes y saldos. */
const ledger = async () => ({
  entries: db.prepare("SELECT * FROM journal_entries ORDER BY id").all(),
  splits: db.prepare("SELECT * FROM splits ORDER BY entry_id, position").all(),
  rules: db.prepare("SELECT * FROM rules ORDER BY id").all(),
  accounts: (await api.get("/api/accounts")).body,
});

async function entryId(text: string): Promise<string> {
  const { body } = await api.get<EntriesResponse>("/api/entries");
  const entry = body.entries.find((e) => e.description.includes(text));
  if (!entry) throw new Error(`no hay movimiento con ${text}`);
  return entry.id;
}

const proposeCategory = (entryId: string, categoryId = "supermercado") =>
  api.post<EntryProposalResponse>("/api/proposals/category", {
    entryId,
    categoryId,
    reason: "Mercadona es un supermercado.",
  });
const proposeRule = () =>
  api.post<RuleProposalResponse>("/api/proposals/rule", {
    match: { field: "description", operator: "CONTAINS", value: "MERCADONA" },
    categoryId: "supermercado",
    reason: "Todos los de Mercadona son súper.",
  });

describe("propuestas del MCP: no cambian el libro (R16)", () => {
  it("categoría, revisión y regla dejan filas PENDING y el libro y los saldos igual", async () => {
    const id = await entryId("MERCADONA");
    const before = await ledger();

    const category = await proposeCategory(id);
    expect(category.status).toBe(201);
    expect(category.body.proposal).toMatchObject({
      kind: "CATEGORY",
      categoryId: "supermercado",
      status: "PENDING",
      reason: "Mercadona es un supermercado.",
      entry: { id, categoryId: null },
    });
    const flag = await api.post<EntryProposalResponse>("/api/proposals/flag", {
      entryId: await entryId("LIBRERIA"),
      reason: "Este importe parece raro.",
    });
    expect(flag.status).toBe(201);
    expect(flag.body.proposal).toMatchObject({ kind: "FLAG", categoryId: null });
    const rule = await proposeRule();
    expect(rule.status).toBe(201);
    expect(rule.body.proposal).toMatchObject({ status: "PENDING", categoryId: "supermercado" });

    expect(await ledger()).toEqual(before);
    const pending = db
      .prepare("SELECT source, status FROM category_proposals ORDER BY created_at")
      .all();
    expect(pending).toEqual([
      { source: "MCP", status: "PENDING" },
      { source: "MCP", status: "PENDING" },
    ]);
    const { body } = await api.get<ProposalsResponse>("/api/proposals");
    expect(body.entries.map((p) => p.kind).sort()).toEqual(["CATEGORY", "FLAG"]);
    expect(body.rules).toHaveLength(1);
  });

  it("lo que propone el asistente cuenta en «Por decidir» una vez, igual en el menú que en la zona (023)", async () => {
    const cola = async (month = "") =>
      (await api.get<ReviewResponse>(`/api/review${month && `?month=${month}`}`)).body;
    expect((await cola()).total).toBe(2);
    // Sobre un movimiento que ya está en la cola no cuenta dos veces.
    await proposeCategory(await entryId("MERCADONA"));
    expect(await cola()).toMatchObject({ total: 2, assistant: 1 });
    // Sobre uno que ya no espera, sí: es otra cosa que decidir. Y una regla también.
    const libro = await entryId("LIBRERIA");
    await api.post(`/api/review/${libro}/correct`, { categoryId: "ocio-viajes" });
    expect((await cola()).total).toBe(1);
    const flag = await api.post<EntryProposalResponse>("/api/proposals/flag", {
      entryId: libro,
      reason: "Este importe parece raro.",
    });
    await proposeRule();
    expect(await cola()).toMatchObject({ total: 3, assistant: 3 });
    expect(reviewPendingCount(db)).toBe(3);
    // Con un mes elegido el total no cambia; la regla, que no tiene mes, solo está en «Todos».
    expect(await cola("2026-10")).toMatchObject({ total: 3, decisions: 2 });
    await api.post(`/api/proposals/category/${flag.body.proposal.id}/reject`);
    expect((await cola()).total).toBe(2);
    expect(reviewPendingCount(db)).toBe(2);
  });

  it("la propuesta de categoría se ve en el grupo de la cola, con origen MCP", async () => {
    const id = await entryId("MERCADONA");
    await proposeCategory(id);
    const { body } = await api.get<ReviewResponse>("/api/review");
    const group = body.uncategorized.find((g) => g.entries.some((e) => e.id === id));
    expect(group?.proposal).toMatchObject({ source: "MCP", categoryId: "supermercado" });
  });

  it("una propuesta nueva para el mismo movimiento sustituye a la anterior", async () => {
    const id = await entryId("MERCADONA");
    await proposeCategory(id, "restaurantes");
    await proposeCategory(id, "supermercado");
    const { body } = await api.get<ProposalsResponse>("/api/proposals");
    expect(body.entries.map((p) => p.categoryId)).toEqual(["supermercado"]);
  });

  it("valida: movimiento o categoría inexistentes, categoría archivada, la misma que ya tiene", async () => {
    const id = await entryId("MERCADONA");
    expect((await proposeCategory("no-existe")).status).toBe(404);
    expect((await proposeCategory(id, "no-existe")).status).toBe(400);
    db.prepare("UPDATE categories SET archived = 1 WHERE id = 'ocio'").run();
    expect((await proposeCategory(id, "ocio")).status).toBe(400);
    db.prepare("UPDATE journal_entries SET category_id = 'salud' WHERE id = ?").run(id);
    expect((await proposeCategory(id, "salud")).status).toBe(409);
    const empty = await api.post("/api/proposals/flag", { entryId: id, reason: "  " });
    expect(empty.status).toBe(400);
    const extra = await api.post("/api/proposals/rule", {
      match: { field: "description", operator: "CONTAINS", value: "X" },
      categoryId: "salud",
      reason: "x",
      action: { categoryId: "salud" },
    });
    expect(extra.status).toBe(400);
    expect(db.prepare("SELECT COUNT(*) AS n FROM category_proposals").get()).toEqual({ n: 0 });
  });

  it("ni propone categoría ni pide revisar una transferencia entre cuentas propias", async () => {
    const id = await entryId("LIBRERIA");
    db.prepare("UPDATE journal_entries SET type = 'TRANSFER' WHERE id = ?").run(id);
    expect((await proposeCategory(id)).status).toBe(409);
    const flag = await api.post("/api/proposals/flag", { entryId: id, reason: "x" });
    expect(flag.status).toBe(409);
    expect(db.prepare("SELECT COUNT(*) AS n FROM category_proposals").get()).toEqual({ n: 0 });
  });
});

describe("solo el usuario resuelve las propuestas", () => {
  it("aceptar una propuesta de categoría la pone como corrección y crea la regla", async () => {
    const id = await entryId("LIBRERIA");
    const { body } = await proposeCategory(id, "compras");
    const res = await api.post<CorrectionResponse>(
      `/api/proposals/category/${body.proposal.id}/accept`,
    );
    expect(res.status).toBe(200);
    expect(res.body.entry).toMatchObject({ id, categoryId: "compras", categorySource: "MANUAL" });
    expect(res.body.rule?.action.categoryId).toBe("compras");
    const row = db
      .prepare("SELECT status FROM category_proposals WHERE id = ?")
      .get(body.proposal.id);
    expect(row).toEqual({ status: "ACCEPTED" });
    expect((await api.post(`/api/proposals/category/${body.proposal.id}/accept`)).status).toBe(409);
  });

  it("una petición de revisión no se acepta: se descarta", async () => {
    const id = await entryId("LIBRERIA");
    const { body } = await api.post<EntryProposalResponse>("/api/proposals/flag", {
      entryId: id,
      reason: "Revisa esto.",
    });
    expect((await api.post(`/api/proposals/category/${body.proposal.id}/accept`)).status).toBe(409);
    const rejected = await api.post<EntryProposalResponse>(
      `/api/proposals/category/${body.proposal.id}/reject`,
    );
    expect(rejected.body.proposal.status).toBe("REJECTED");
    expect((await api.post(`/api/proposals/category/${body.proposal.id}/reject`)).status).toBe(409);
    expect((await api.get<ProposalsResponse>("/api/proposals")).body.entries).toEqual([]);
  });

  it("aceptar una propuesta de regla crea la regla; rechazarla, no", async () => {
    const accepted = (await proposeRule()).body.proposal;
    const rejected = (await proposeRule()).body.proposal;
    const rulesBefore = db.prepare("SELECT COUNT(*) AS n FROM rules").get() as { n: number };

    const res = await api.post<AcceptRuleProposalResponse>(
      `/api/proposals/rule/${accepted.id}/accept`,
    );
    expect(res.status).toBe(200);
    expect(res.body.rule).toMatchObject({
      match: { field: "description", operator: "CONTAINS", value: "MERCADONA" },
      action: { categoryId: "supermercado" },
      origin: "MANUAL",
    });
    expect(res.body.proposal.status).toBe("ACCEPTED");
    const no = await api.post<RuleProposalResponse>(`/api/proposals/rule/${rejected.id}/reject`);
    expect(no.body.proposal.status).toBe("REJECTED");

    const rulesAfter = db.prepare("SELECT COUNT(*) AS n FROM rules").get() as { n: number };
    expect(rulesAfter.n).toBe(rulesBefore.n + 1);
    expect((await api.post(`/api/proposals/rule/${accepted.id}/accept`)).status).toBe(409);
    expect((await api.post(`/api/proposals/rule/${rejected.id}/reject`)).status).toBe(409);
    expect((await api.post("/api/proposals/rule/no-existe/accept")).status).toBe(404);
    expect((await api.post("/api/proposals/category/no-existe/reject")).status).toBe(404);
  });

  it("una propuesta de Claude para un movimiento ya categorizado no se cierra al corregir otro", async () => {
    const libreria = await entryId("LIBRERIA");
    await api.patch(`/api/entries/${libreria}`, { categoryId: "ocio" });
    const { body } = await proposeCategory(libreria, "compras");
    // Corregir otro movimiento no la toca.
    await api.patch(`/api/entries/${await entryId("MERCADONA")}`, { categoryId: "supermercado" });
    const status = () =>
      (
        db.prepare("SELECT status FROM category_proposals WHERE id = ?").get(body.proposal.id) as {
          status: string;
        }
      ).status;
    expect(status()).toBe("PENDING");
    // Corregir ese mismo movimiento a otra categoría sí: la da por rechazada.
    await api.patch(`/api/entries/${libreria}`, { categoryId: "salud" });
    expect(status()).toBe("REJECTED");
  });
});
