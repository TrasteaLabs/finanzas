/**
 * Ciclo completo de extremo a extremo (encargo 001, H9), con el proveedor falso y `apiClient`:
 * ninguna llamada real. Importar → propuesta en la cola → corregir → otro movimiento del mismo
 * comercio se categoriza por regla y la IA no se vuelve a llamar.
 */
import { FakeProvider } from "@finanzas/ai/fake";
import { CorrectionResponse, ReviewResponse } from "@finanzas/schema/api";
import { afterEach, beforeEach, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { apiClient, myInvestorCsv, NOW, testManifest } from "../server/test-support";
import { AiClassifier, registerClassifier } from "./classifier";

const manifest = testManifest({ a: ["a.csv", "a2.csv"], b: [] });

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

it("un comercio desconocido va a la cola, se corrige y el siguiente sale por regla sin llamar a la IA", async () => {
  const api = apiClient(db, manifest);
  const fake = new FakeProvider(() => ({
    answer: { categoryId: "compras", confidence: 0.55, explanation: "Quizá una tienda." },
    searches: ["TALLERES INVENTADOS SL"],
  }));
  let n = 0;
  const classifier = new AiClassifier({
    db,
    provider: fake,
    budgetEur: 5,
    now: () => NOW,
    newId: () => `cp_${++n}`,
    log: () => {},
  });
  registerClassifier(db, classifier);

  // 1. Importar: la IA duda y lo deja en la cola con su propuesta.
  const first = await api.upload(
    "a.csv",
    myInvestorCsv([["02/10/2026", "TALLERES INVENTADOS SL", "-80,00"]]),
  );
  expect(first.status).toBe(200);
  await classifier.idle();
  expect(fake.calls).toHaveLength(1);
  const queue = ReviewResponse.parse((await api.get("/api/review")).body);
  const group = queue.uncategorized.find((g) => g.merchant === "TALLERES INVENTADOS");
  expect(group?.proposal).toMatchObject({
    categoryId: "compras",
    searches: ["TALLERES INVENTADOS SL"],
  });

  // 2. Corregir con otra categoría: nace la regla.
  const corrected = await api.post(`/api/review/${group?.entries[0]?.id}/correct`, {
    categoryId: "transporte",
    applyToGroup: true,
  });
  expect(corrected.status).toBe(200);
  expect(CorrectionResponse.parse(corrected.body).ruleCreated).toBe(true);

  // 3. Otro movimiento del mismo comercio: se categoriza por la regla, sin llamar a la IA.
  const second = await api.upload(
    "a2.csv",
    myInvestorCsv([["20/10/2026", "TALLERES INVENTADOS SL", "-45,00"]]),
  );
  expect(second.status).toBe(200);
  await classifier.idle();
  expect(fake.calls).toHaveLength(1);
  const rows = db
    .prepare(
      "SELECT occurred_at, category_id, category_source FROM journal_entries ORDER BY occurred_at",
    )
    .all() as Array<{ category_id: string; category_source: string }>;
  expect(rows.map((r) => [r.category_id, r.category_source])).toEqual([
    ["transporte", "MANUAL"],
    ["transporte", "RULE"],
  ]);
  expect(ReviewResponse.parse((await api.get("/api/review")).body).uncategorized).toEqual([]);
  // La propuesta quedó rechazada: no se reutiliza para nada.
  expect(
    db.prepare("SELECT status FROM category_proposals").all() as Array<{ status: string }>,
  ).toEqual([{ status: "REJECTED" }]);
});
