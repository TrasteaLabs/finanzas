/**
 * % mensual a revisión (encargo 001, H8), con extractos inventados y el proveedor falso de IA:
 * ninguna llamada real. El «ahora» de los tests es el 2026-11-02.
 */
import { FakeProvider } from "@finanzas/ai/fake";
import { ReviewRateResponse, ReviewResponse, TransferResponse } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AiClassifier, registerClassifier } from "../ai/classifier";
import { type Db, openDb } from "../db/db";
import { apiClient, myInvestorCsv, testManifest } from "../server/test-support";
import { rateBp, reviewRate, shiftMonth } from "./stats";

const manifest = testManifest({ a: ["a.csv", "a2.csv"], b: ["b.csv"] });
const NOW = "2026-11-02T09:00:00.000Z";

/** La IA del test: segura con Mercadona, dudosa con lo demás. */
const fake = () =>
  new FakeProvider((req) =>
    req.movement.description.includes("MERCADONA")
      ? { answer: { categoryId: "supermercado", confidence: 0.95, explanation: "Súper." } }
      : req.movement.description.includes("ZAPATERIA")
        ? { answer: { categoryId: "compras", confidence: 0.6, explanation: "Zapatos." } }
        : { answer: { categoryId: "restaurantes", confidence: 0.5, explanation: "¿Un bar?" } },
  );

let db: Db;
let api: ReturnType<typeof apiClient>;
let classifier: AiClassifier;
beforeEach(() => {
  db = openDb(":memory:");
  api = apiClient(db, manifest, () => NOW);
  let n = 0;
  classifier = new AiClassifier({
    db,
    provider: fake(),
    budgetEur: 5,
    now: () => NOW,
    newId: () => `cp_${++n}`,
    log: () => {},
  });
  registerClassifier(db, classifier);
});
afterEach(() => db.close());

async function upload(file: string, rows: Array<[string, string, string]>) {
  expect((await api.upload(file, myInvestorCsv(rows))).status).toBe(200);
  await classifier.idle();
}
const queue = async () => ReviewResponse.parse((await api.get("/api/review")).body);

/**
 * Octubre: BAR PEPE ×2 (pasaron por la cola con propuesta: uno a mano y el otro por la regla que
 * crea la corrección), MERCADONA (IA segura),
 * CASA PACO (propuesta PENDING), un Bizum (sin categoría, no va a la IA), ZAPATERIA ×2 (propuesta
 * aceptada: uno a mano y el otro por regla) y un traspaso confirmado a la cuenta b (no cuenta).
 * Septiembre: todo a revisión. Agosto: vacío. Noviembre: IA segura y BAR PEPE por regla al importar.
 */
async function seed() {
  await upload("a.csv", [
    ["15/09/2026", "BIZUM DE MARTA", "20,00"],
    ["16/09/2026", "CASA PACO", "-8,00"],
    ["01/10/2026", "BAR PEPE", "-10,00"],
    ["02/10/2026", "BAR PEPE", "-20,00"],
    ["03/10/2026", "MERCADONA", "-30,00"],
    ["04/10/2026", "CASA PACO", "-40,00"],
    ["05/10/2026", "BIZUM A JUAN", "-5,00"],
    ["06/10/2026", "TRASPASO A B", "-100,00"],
    ["07/10/2026", "ZAPATERIA LOLO", "-15,00"],
    ["08/10/2026", "ZAPATERIA LOLO", "-16,00"],
    ["01/11/2026", "MERCADONA", "-12,00"],
  ]);
  await upload("b.csv", [["06/10/2026", "TRASPASO A B", "100,00"]]);

  const { uncategorized, transfers } = await queue();
  const bar = uncategorized.find((g) => g.merchant === "BAR PEPE")?.entries[0];
  const correction = await api.post(`/api/review/${bar?.id}/correct`, {
    categoryId: "restaurantes",
    applyToGroup: true,
  });
  expect(correction.status).toBe(200);
  const zap = uncategorized.find((g) => g.merchant === "ZAPATERIA LOLO")?.proposal;
  expect((await api.post(`/api/review/proposals/${zap?.id}/accept`)).status).toBe(200);
  const transfer = TransferResponse.parse(
    (await api.post(`/api/review/transfers/${transfers[0]?.id}/confirm`)).body,
  );
  expect(transfer.transfer.status).toBe("CONFIRMED");
  // Lo que llega después de corregir se resuelve solo, por la regla.
  await upload("a2.csv", [["03/11/2026", "BAR PEPE", "-9,00"]]);
}

describe("reviewRate (H8)", () => {
  it("con RULE, AI, MANUAL, sin categoría, PENDING y TRANSFER el porcentaje es exacto", async () => {
    await seed();
    expect(reviewRate(db, 4, NOW)).toEqual([
      { month: "2026-08", total: 0, inReview: 0, rateBp: 0 },
      { month: "2026-09", total: 2, inReview: 2, rateBp: 10000 },
      // 6 de 7: todo menos MERCADONA (las dos de BAR PEPE y de ZAPATERIA pasaron por la cola).
      { month: "2026-10", total: 7, inReview: 6, rateBp: 8571 },
      { month: "2026-11", total: 2, inReview: 0, rateBp: 0 },
    ]);
  });

  it("una propuesta de Claude (MCP) sobre algo ya resuelto no lo cuenta como a revisión", async () => {
    await seed();
    const mercadona = db
      .prepare(
        "SELECT id FROM journal_entries WHERE description = 'MERCADONA' AND occurred_at LIKE '2026-10%' LIMIT 1",
      )
      .get() as { id: string };
    const res = await api.post("/api/proposals/flag", {
      entryId: mercadona.id,
      reason: "Revísalo.",
    });
    expect(res.status).toBe(201);
    expect(reviewRate(db, 2, NOW)[0]).toEqual({
      month: "2026-10",
      total: 7,
      inReview: 6,
      rateBp: 8571,
    });
  });

  it("un pendiente de confirmar cuenta como a revisión; un borrador del móvil no cuenta", async () => {
    await upload("a.csv", [["03/10/2026", "MERCADONA", "-30,00"]]);
    db.prepare("UPDATE journal_entries SET status = 'PENDING_REVIEW'").run();
    expect(reviewRate(db, 1, "2026-10-31T00:00:00.000Z")).toEqual([
      { month: "2026-10", total: 1, inReview: 1, rateBp: 10000 },
    ]);
    db.prepare("UPDATE journal_entries SET status = 'DRAFT'").run();
    expect(reviewRate(db, 1, "2026-10-31T00:00:00.000Z")[0]?.total).toBe(0);
  });

  it("redondea los puntos básicos y cruza el año", () => {
    expect(rateBp(1, 3)).toBe(3333);
    expect(rateBp(2, 3)).toBe(6667);
    expect(rateBp(1, 8)).toBe(1250);
    expect(rateBp(0, 0)).toBe(0);
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2025-12", 1)).toBe("2026-01");
    expect(reviewRate(db, 3, "2026-01-15T00:00:00.000Z").map((m) => m.month)).toEqual([
      "2025-11",
      "2025-12",
      "2026-01",
    ]);
  });
});

describe("GET /api/stats/review-rate", () => {
  it("devuelve los meses pedidos, del más antiguo al actual, y por defecto 6", async () => {
    await seed();
    const res = await api.get("/api/stats/review-rate?months=2");
    expect(res.status).toBe(200);
    expect(ReviewRateResponse.parse(res.body)).toEqual([
      { month: "2026-10", total: 7, inReview: 6, rateBp: 8571 },
      { month: "2026-11", total: 2, inReview: 0, rateBp: 0 },
    ]);
    const all = ReviewRateResponse.parse((await api.get("/api/stats/review-rate")).body);
    expect(all.map((m) => m.month)).toEqual([
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
  });

  it("un número de meses fuera de 1..24 o que no es un número da 400", async () => {
    for (const months of ["0", "25", "1.5", "seis"]) {
      expect((await api.get(`/api/stats/review-rate?months=${months}`)).status).toBe(400);
    }
  });
});
