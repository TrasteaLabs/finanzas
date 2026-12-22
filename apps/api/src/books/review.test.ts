/** Cola de revisión y correcciones (regla 4) con un extracto sintético de la cuenta `a`. */

import { tmpdir } from "node:os";
import { FakeProvider } from "@finanzas/ai/fake";
import { postStagingEvent } from "@finanzas/ledger-engine";
import { Account, JournalEntry, StagingEvent } from "@finanzas/schema";
import {
  CorrectionResponse,
  IgnoreResponse,
  ImportResponse,
  ReviewEntryResponse,
  ReviewResponse,
  RulesResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AiClassifier, registerClassifier } from "../ai/classifier";
import { type Db, openDb } from "../db/db";
import { generatePlannedBuys, putRule } from "../fund/plan";
import { reclassifyFundHistory } from "../fund/reclassify";
import { ensureFundAccount } from "../fund/setup";
import { loadEntry, saveAccount, saveEntry, saveStagingEvent } from "../import/ledger";
import { createLoan } from "../loans/create";
import { classifyLoanMovements } from "../loans/payments";
import { addBank, addMovement, counter, loanInput } from "../loans/test-support";
import { apiClient, myInvestorCsv, NOW, testManifest } from "../server/test-support";
import { acceptFundItem, rejectFundItem, reviewPendingCount, reviewQueue } from "./review";

const manifest = testManifest({ a: ["a.csv", "a2.csv"], b: ["b.csv"] });
const A = myInvestorCsv([
  ["02/03/2026", "Compra Bar Pepé 12/03", "-10,00"],
  ["03/03/2026", "BAR PEPE", "-20,00"],
  ["04/03/2026", "bar pepe", "-30,00"],
  ["05/03/2026", "MERCADONA", "-40,00"],
  ["06/03/2026", "1234", "-5,00"],
]);

let db: Db;
let api: ReturnType<typeof apiClient>;
beforeEach(async () => {
  db = openDb(":memory:");
  api = apiClient(db, manifest);
  expect((await api.upload("a.csv", A)).status).toBe(200);
});
afterEach(() => db.close());

const queue = async () => ReviewResponse.parse((await api.get("/api/review")).body);
const groupOf = async (merchant: string) =>
  (await queue()).uncategorized.find((g) => g.merchant === merchant);

describe("GET /api/review", () => {
  it("reviewPendingCount cuenta lo que la cola pide decidir: un grupo de comercio una vez (014)", async () => {
    const q = await queue();
    // El mes cuenta decisiones, como el total (023): BAR PEPE, tres movimientos, es una.
    expect(q.months).toEqual([{ month: "2026-03", count: 3 }]);
    expect([q.total, q.decisions]).toEqual([3, 3]);
    expect(reviewPendingCount(db)).toBe(3);
    const empty = openDb(":memory:");
    expect(reviewPendingCount(empty)).toBe(0);
    empty.close();
  });

  it("agrupa por comercio normalizado, con número y suma, los grandes primero", async () => {
    const { uncategorized, pending, transfers } = await queue();
    expect(uncategorized.map((g) => [g.merchant, g.count, g.totalCents])).toEqual([
      ["BAR PEPE", 3, -6000],
      ["MERCADONA", 1, -4000],
      ["", 1, -500],
    ]);
    expect(pending).toEqual([]);
    expect(transfers).toEqual([]);
  });
});

describe("corregir", () => {
  it("con applyToGroup categoriza el grupo y nunca toca una categoría MANUAL", async () => {
    const bar = await groupOf("BAR PEPE");
    const [first, second, third] = bar?.entries ?? [];
    // Una corrección sin aplicar al grupo: la regla nace, pero no se aplica.
    const lone = await api.post(`/api/review/${second?.id}/correct`, {
      categoryId: "restaurantes",
      applyToGroup: false,
    });
    expect(CorrectionResponse.parse(lone.body)).toMatchObject({
      ruleCreated: true,
      appliedCount: 0,
      entry: { categoryId: "restaurantes", categorySource: "MANUAL", ruleId: null },
    });
    expect((await groupOf("BAR PEPE"))?.count).toBe(2);

    // Otra corrección del mismo comercio: actualiza la regla y la aplica a los sin categoría.
    const res = await api.post(`/api/review/${first?.id}/correct`, { categoryId: "ocio-viajes" });
    const body = CorrectionResponse.parse(res.body);
    expect(body).toMatchObject({ ruleCreated: false, appliedCount: 1 });
    expect(body.rule?.action.categoryId).toBe("ocio-viajes");
    expect(RulesResponse.parse((await api.get("/api/rules")).body).rules).toHaveLength(1);

    expect(loadEntry(db, second?.id as string)).toMatchObject({
      categoryId: "restaurantes",
      categorySource: "MANUAL",
    });
    expect(loadEntry(db, third?.id as string)).toMatchObject({
      categoryId: "ocio-viajes",
      categorySource: "RULE",
      ruleId: body.rule?.id,
      explanation: 'Regla: el comercio es "BAR PEPE"',
    });
    expect(await groupOf("BAR PEPE")).toBeUndefined();
  });

  it("lo que llega después con ese comercio se categoriza al importar", async () => {
    const bar = await groupOf("BAR PEPE");
    await api.post(`/api/review/${bar?.entries[0]?.id}/correct`, { categoryId: "ocio-viajes" });
    const more = myInvestorCsv([["10/03/2026", "Bar Pepe", "-7,00"]]);
    const report = ImportResponse.parse((await api.upload("a2.csv", more)).body);
    expect(report.categorizedCount).toBe(1);
    expect(await groupOf("BAR PEPE")).toBeUndefined();
  });

  it("un comercio que se normaliza a vacío no crea regla; categoría inexistente o archivada → 400", async () => {
    const empty = await groupOf("");
    const res = await api.post(`/api/review/${empty?.entries[0]?.id}/correct`, {
      categoryId: "compras",
    });
    expect(CorrectionResponse.parse(res.body)).toMatchObject({ rule: null, ruleCreated: false });

    const id = (await groupOf("MERCADONA"))?.entries[0]?.id;
    expect((await api.post(`/api/review/${id}/correct`, { categoryId: "nada" })).status).toBe(400);
    await api.patch("/api/categories/ocio-viajes", { archived: true });
    const archived = await api.post(`/api/review/${id}/correct`, { categoryId: "ocio-viajes" });
    expect(archived.status).toBe(400);
    expect(archived.body).toEqual({ error: "La categoría «Ocio y viajes» está archivada." });
    expect((await api.post("/api/review/je_x/correct", { categoryId: "ocio-viajes" })).status).toBe(
      404,
    );
    expect((await api.post(`/api/review/${id}/correct`, { categoria: "ocio-viajes" })).status).toBe(
      400,
    );
  });

  it("PATCH /api/entries/:id es la misma corrección", async () => {
    const id = (await groupOf("MERCADONA"))?.entries[0]?.id;
    const res = await api.patch(`/api/entries/${id}`, { categoryId: "supermercado" });
    expect(res.status).toBe(200);
    expect(CorrectionResponse.parse(res.body).entry.categoryId).toBe("supermercado");
    expect(await groupOf("MERCADONA")).toBeUndefined();
  });
});

describe("confirmar e ignorar", () => {
  it("uno sin categoría queda revisado sin categoría y sale de la cola", async () => {
    const [a, b] = (await groupOf("BAR PEPE"))?.entries ?? [];
    const confirmed = await api.post(`/api/review/${a?.id}/confirm`);
    expect(ReviewEntryResponse.parse(confirmed.body).entry).toMatchObject({
      categoryId: null,
      reviewedAt: NOW,
    });
    const ignored = await api.post(`/api/review/${b?.id}/ignore`);
    expect(IgnoreResponse.parse(ignored.body).entry?.reviewedAt).toBe(NOW);
    expect((await groupOf("BAR PEPE"))?.count).toBe(1);
    expect((await api.post(`/api/review/${a?.id}/ignore`)).status).toBe(409);
    expect((await api.post("/api/review/je_x/confirm")).status).toBe(404);
  });

  it("ignorar un pendiente borra el asiento y deja su evento IGNORED", async () => {
    const event = StagingEvent.parse({
      id: "se_dudoso",
      source: "ANDROID",
      accountId: "a",
      fingerprint: "dudoso",
      rawText: "Has pagado 3 € en ALGO",
      capturedAt: NOW,
      occurredAt: "2026-03-07T10:00:00.000Z",
      amountCents: -300,
      confidence: 0.4,
      status: "PENDING_REVIEW",
    });
    const entry = postStagingEvent(event, "a", "sin-categoria-gastos");
    saveStagingEvent(db, event);
    saveEntry(db, entry);
    expect((await queue()).pending.map((e) => e.id)).toEqual([entry.id]);

    const res = await api.post(`/api/review/${entry.id}/ignore`);
    expect(res.body).toEqual({ entry: null });
    expect(loadEntry(db, entry.id)).toBeUndefined();
    expect(
      db.prepare("SELECT status, matched_entry_id FROM staging_events WHERE id = ?").get(event.id),
    ).toEqual({
      status: "IGNORED",
      matched_entry_id: null,
    });
    expect((await queue()).pending).toEqual([]);
  });
});

describe("propuestas de la IA (encargo 001, H7)", () => {
  /** La IA del test (falsa): dudosa con todo, sin categoría para lo que no sea bar o súper. */
  async function classify() {
    let n = 0;
    const classifier = new AiClassifier({
      db,
      provider: new FakeProvider((req) =>
        req.movement.description.includes("PEPE")
          ? { answer: { categoryId: "restaurantes", confidence: 0.6, explanation: "Un bar." } }
          : req.movement.description.includes("MERCADONA")
            ? { answer: { categoryId: "supermercado", confidence: 0.7, explanation: "Súper." } }
            : { answer: { categoryId: null, confidence: 0.1, explanation: "Ni idea." } },
      ),
      budgetEur: 5,
      now: () => NOW,
      newId: () => `cp_${++n}`,
      log: () => {},
    });
    registerClassifier(db, classifier);
    await classifier.runOnce();
  }
  const proposalRows = () =>
    db
      .prepare(
        `SELECT e.description, p.status, p.resolved_at FROM category_proposals p
         JOIN journal_entries e ON e.id = p.entry_id ORDER BY p.id`,
      )
      .all() as Array<{ description: string; status: string; resolved_at: string | null }>;
  const categoryOf = (description: string) =>
    db
      .prepare(
        "SELECT category_id, category_source FROM journal_entries WHERE description = ? ORDER BY id",
      )
      .all(description) as Array<{ category_id: string | null; category_source: string | null }>;

  it("aceptar crea la regla CORRECTION, categoriza el grupo y deja la propuesta ACCEPTED", async () => {
    await classify();
    const proposal = (await groupOf("BAR PEPE"))?.proposal;
    expect(proposal).toMatchObject({ categoryId: "restaurantes", source: "AI" });
    const res = await api.post(`/api/review/proposals/${proposal?.id}/accept`);
    expect(res.status).toBe(200);
    const body = CorrectionResponse.parse(res.body);
    expect(body.rule).toMatchObject({
      origin: "CORRECTION",
      action: { categoryId: "restaurantes" },
    });
    expect(body.ruleCreated).toBe(true);
    expect(body.appliedCount).toBe(2);
    expect(body.entry).toMatchObject({ categoryId: "restaurantes", categorySource: "MANUAL" });
    expect(await groupOf("BAR PEPE")).toBeUndefined();
    const bar = proposalRows().filter((p) => /pep/i.test(p.description));
    expect(bar.map((p) => [p.status, p.resolved_at])).toEqual([
      ["ACCEPTED", NOW],
      ["ACCEPTED", NOW],
      ["ACCEPTED", NOW],
    ]);
    // Aceptarla otra vez ya no se puede.
    expect((await api.post(`/api/review/proposals/${proposal?.id}/accept`)).status).toBe(409);
  });

  it("corregir con otra categoría crea la regla con esa y deja la propuesta REJECTED", async () => {
    await classify();
    const group = await groupOf("MERCADONA");
    expect(group?.proposal?.categoryId).toBe("supermercado");
    const res = await api.post(`/api/review/${group?.entries[0]?.id}/correct`, {
      categoryId: "ocio-viajes",
      applyToGroup: true,
    });
    expect(res.status).toBe(200);
    expect(CorrectionResponse.parse(res.body).rule?.action.categoryId).toBe("ocio-viajes");
    expect(categoryOf("MERCADONA")).toEqual([
      { category_id: "ocio-viajes", category_source: "MANUAL" },
    ]);
    expect(proposalRows().find((p) => p.description === "MERCADONA")).toEqual({
      description: "MERCADONA",
      status: "REJECTED",
      resolved_at: NOW,
    });
    // Las de otros comercios siguen pendientes.
    expect(proposalRows().filter((p) => p.status === "PENDING")).toHaveLength(3);
  });

  it("dejar sin categoría rechaza la propuesta", async () => {
    await classify();
    const group = await groupOf("MERCADONA");
    expect((await api.post(`/api/review/${group?.entries[0]?.id}/confirm`)).status).toBe(200);
    expect(proposalRows().find((p) => p.description === "MERCADONA")?.status).toBe("REJECTED");
  });

  it("no se acepta una propuesta inexistente (404), sin categoría o ya resuelta (409)", async () => {
    await classify();
    expect((await api.post("/api/review/proposals/no-existe/accept")).status).toBe(404);
    db.prepare(
      `UPDATE category_proposals SET category_id = NULL WHERE entry_id IN
         (SELECT id FROM journal_entries WHERE description = 'MERCADONA')`,
    ).run();
    const none = (await groupOf("MERCADONA"))?.proposal;
    expect(none?.categoryId).toBeNull();
    const res = await api.post<{ error: string }>(`/api/review/proposals/${none?.id}/accept`);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/no propone ninguna categoría/);
    expect(categoryOf("MERCADONA")).toEqual([{ category_id: null, category_source: null }]);
  });
});

describe("avisos del fondo en la cola (encargo 003, P2)", () => {
  /** Una compra del fondo con categoría a mano, como la deja un historial anterior al paso. */
  function manualPurchase(id: string, date: string) {
    saveEntry(
      db,
      JournalEntry.parse({
        id,
        type: "WITHDRAWAL",
        status: "POSTED",
        occurredAt: `${date}T00:00:00Z`,
        settledDate: date,
        description: "FIDELITY MSCI WORLD INDEX P AC",
        splits: [
          { accountId: "myinvestor-cuenta", amountCents: -4999 },
          { accountId: "sin-categoria-gastos", amountCents: 4999 },
        ],
      }),
    );
    db.prepare(
      "UPDATE journal_entries SET category_id = 'compras', category_source = 'MANUAL' WHERE id = ?",
    ).run(id);
  }

  beforeEach(() => {
    saveAccount(
      db,
      Account.parse({
        id: "myinvestor-cuenta",
        name: "MyInvestor",
        type: "ASSET",
        openingDate: "2026-01-01",
      }),
    );
    ensureFundAccount(db);
    manualPurchase("fm1", "2026-03-05");
    manualPurchase("fm2", "2026-04-02");
    reclassifyFundHistory(db, { backupDir: tmpdir(), now: NOW });
  });

  it("cada propuesta cuenta en su mes y el filtro por mes la respeta", async () => {
    const all = await queue();
    expect(all.fund.map((f) => f.entry?.id)).toEqual(["fm1", "fm2"]);
    expect(all.months.find((m) => m.month === "2026-04")?.count).toBeGreaterThanOrEqual(1);
    const total = reviewPendingCount(db);
    const april = ReviewResponse.parse((await api.get("/api/review?month=2026-04")).body);
    expect(april.fund.map((f) => f.entry?.id)).toEqual(["fm2"]);
    expect(reviewPendingCount(db)).toBe(total);
  });

  it("aceptar la pasa a aportación y baja la cuenta de la cola; rechazar la deja y no vuelve", () => {
    const [one, two] = reviewQueue(db).fund;
    const before = reviewPendingCount(db);
    expect(acceptFundItem(db, one?.id as string, NOW)).toMatchObject({
      type: "TRANSFER",
      categoryId: null,
    });
    expect(reviewPendingCount(db)).toBe(before - 1);
    expect(rejectFundItem(db, two?.id as string, NOW)).toMatchObject({
      type: "WITHDRAWAL",
      categoryId: "compras",
    });
    expect(reviewQueue(db).fund).toEqual([]);
    expect(() => acceptFundItem(db, two?.id as string, NOW)).toThrow(/ya está resuelta/);
    expect(() => rejectFundItem(db, "no-existe", NOW)).toThrow(/no existe/);
  });

  it("si la compra cambió después (ya no es una compra), no sale y no se puede aceptar", () => {
    const [one] = reviewQueue(db).fund;
    db.prepare("UPDATE journal_entries SET description = 'OTRA COSA' WHERE id = 'fm1'").run();
    expect(reviewQueue(db).fund.map((f) => f.entry?.id)).toEqual(["fm2"]);
    expect(() => acceptFundItem(db, one?.id as string, NOW)).toThrow(/ya no se puede/);
  });
});

describe("aportaciones previstas que no llegaron (encargo 003, P3)", () => {
  /** Dos previstas (lunes 2 y 9 de nov) que el extracto da por no hechas. */
  function missed() {
    saveAccount(
      db,
      Account.parse({
        id: "myinvestor-cuenta",
        name: "MyInvestor",
        type: "ASSET",
        openingDate: "2026-01-01",
      }),
    );
    ensureFundAccount(db);
    putRule(
      db,
      { amountCents: 5000, weekday: 1 },
      { today: "2026-11-02", now: NOW, newId: () => "rule1" },
    );
    generatePlannedBuys(db, "2026-11-09");
    db.prepare("UPDATE fund_planned_buys SET status = 'MISSED'").run();
  }

  it("salen en la cola con su frase y cuentan en el mes de su fecha", () => {
    const before = reviewPendingCount(db);
    missed();
    const queue = reviewQueue(db);
    expect(queue.fund.map((f) => [f.kind, f.dueDate, f.entry])).toEqual([
      ["MISSED_BUY", "2026-11-02", null],
      ["MISSED_BUY", "2026-11-09", null],
    ]);
    expect(queue.fund[0]?.explanation).toBe(
      "La aportación prevista del 2 nov no está en el extracto de MyInvestor: ¿se pausó o faltó saldo?",
    );
    expect(reviewPendingCount(db)).toBe(before + 2);
    expect(queue.months.find((m) => m.month === "2026-11")?.count).toBe(2);
    expect(reviewQueue(db, "2026-11").fund).toHaveLength(2);
    expect(reviewQueue(db, "2026-10").fund).toEqual([]);
  });

  it("aceptar archiva la que se elige (sin asiento) y rechazar no se puede", () => {
    missed();
    const [one, two] = reviewQueue(db).fund;
    const before = reviewPendingCount(db);
    expect(acceptFundItem(db, one?.id as string, NOW)).toBeNull();
    expect(reviewPendingCount(db)).toBe(before - 1);
    expect(reviewQueue(db).fund.map((f) => f.id)).toEqual([two?.id]);
    expect(() => rejectFundItem(db, two?.id as string, NOW)).toThrow(/solo se archiva/);
    expect(() => acceptFundItem(db, one?.id as string, NOW)).toThrow(/no existe/);
    expect(reviewQueue(db).fund).toHaveLength(1);
  });
});

describe("avisos de préstamos en la cola (encargo 006, P3)", () => {
  it("salen en `loans`, cuentan en su mes y en el total de la cola", () => {
    const db2 = openDb(":memory:");
    try {
      addBank(db2);
      createLoan(db2, loanInput({ statedPending: { on: "2025-12-10", cents: 1_200_000 } }), {
        today: "2026-11-02",
        now: "2026-11-02T09:00:00.000Z",
        newId: counter("t"),
      });
      addMovement(db2, {
        id: "x1",
        date: "2026-01-30",
        cents: -60_000,
        description: "PRESTAMO 0001",
      });
      classifyLoanMovements(db2, {
        newEntryIds: new Set(["x1"]),
        now: "2026-11-02T09:00:00.000Z",
        newId: counter("u"),
      });
      const queue = reviewQueue(db2);
      expect(queue.loans.map((l) => l.kind)).toEqual(["UNMATCHED"]);
      expect(queue.months).toEqual([{ month: "2026-01", count: 1 }]);
      expect(reviewPendingCount(db2)).toBe(1);
      // El cargo ya no está en «sin categoría»: lo trata su aviso.
      expect(queue.uncategorized).toEqual([]);
    } finally {
      db2.close();
    }
  });
});
