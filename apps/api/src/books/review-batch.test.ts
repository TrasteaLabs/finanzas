/**
 * Revisión que se vacía (encargo 014, bloque 3): aceptar en lote, transferencias exactas de una
 * vez, reclasificar, la zona de personas y la insignia. Datos inventados; el 2026-03-02 es lunes.
 */
import { FakeProvider } from "@finanzas/ai/fake";
import {
  AcceptBatchResponse,
  ConfirmExactTransfersResponse,
  ReclassifyResponse,
  ReviewResponse,
  RulesResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AiClassifier, registerClassifier } from "../ai/classifier";
import { type Db, openDb } from "../db/db";
import { apiClient, myInvestorCsv, NOW, testManifest } from "../server/test-support";
import { reviewPendingCount } from "./review";

const manifest = testManifest({ a: ["a.csv", "a2.csv"], b: ["b.csv"] });

let db: Db;
let api: ReturnType<typeof apiClient>;
beforeEach(() => {
  db = openDb(":memory:");
  api = apiClient(db, manifest);
});
afterEach(() => db.close());

const queue = async () => ReviewResponse.parse((await api.get("/api/review")).body);
const upload = async (name: string, rows: Array<[string, string, string]>) =>
  expect((await api.upload(name, myInvestorCsv(rows))).status).toBe(200);

describe("aceptar un grupo entero (POST /api/review/accept-batch)", () => {
  beforeEach(async () => {
    await upload("a.csv", [
      ["02/03/2026", "BAR UNO", "-10,00"],
      ["03/03/2026", "BAR UNO MALAGA", "-12,00"],
      ["04/03/2026", "BAR DOS", "-8,00"],
      ["05/03/2026", "TIENDA TRES", "-30,00"],
    ]);
  });

  it("cada comercio con su categoría, su regla y los suyos categorizados; nada más", async () => {
    const q = await queue();
    const id = (m: string) => q.uncategorized.find((g) => g.merchant === m)?.entries[0]?.id;
    const r = await api.post("/api/review/accept-batch", {
      items: [
        { entryId: id("BAR UNO"), categoryId: "restaurantes" },
        { entryId: id("BAR DOS"), categoryId: "restaurantes" },
      ],
    });
    expect(r.status).toBe(200);
    expect(AcceptBatchResponse.parse(r.body)).toEqual({
      merchants: 2,
      entries: 3,
      rulesCreated: 2,
      rulesUpdated: 0,
      undo: expect.any(String),
    });
    expect((await queue()).uncategorized.map((g) => g.merchant)).toEqual(["TIENDA TRES"]);
    const rules = RulesResponse.parse((await api.get("/api/rules")).body).rules;
    expect(rules.map((x) => x.match.value).sort()).toEqual(["BAR DOS", "BAR UNO"]);
  });

  it("todo o nada: una categoría que no existe no deja ninguno aceptado", async () => {
    const q = await queue();
    const [a, b] = q.uncategorized;
    const r = await api.post("/api/review/accept-batch", {
      items: [
        { entryId: a?.entries[0]?.id, categoryId: "restaurantes" },
        { entryId: b?.entries[0]?.id, categoryId: "no-existe" },
      ],
    });
    expect(r.status).toBe(400);
    expect((await queue()).uncategorized).toHaveLength(q.uncategorized.length);
  });

  it("dos movimientos del mismo comercio en el lote: el segundo ya salió y se salta", async () => {
    const bar = (await queue()).uncategorized.find((g) => g.merchant === "BAR UNO");
    const [x, y] = bar?.entries ?? [];
    const r = AcceptBatchResponse.parse(
      (
        await api.post("/api/review/accept-batch", {
          items: [
            { entryId: x?.id, categoryId: "restaurantes" },
            { entryId: y?.id, categoryId: "compras" },
          ],
        })
      ).body,
    );
    expect(r).toMatchObject({ merchants: 1, entries: 2 });
  });

  it("nada se acepta sin el clic: una propuesta de la IA por debajo de 0,90 espera", async () => {
    const fake = new FakeProvider(() => ({
      answer: { categoryId: "compras", confidence: 0.6, explanation: "Parece una tienda" },
    }));
    const classifier = new AiClassifier({
      db,
      provider: fake,
      budgetEur: 5,
      now: () => NOW,
      newId: (() => {
        let n = 0;
        return () => `p_${++n}`;
      })(),
      log: () => {},
    });
    await classifier.runOnce();
    const q = await queue();
    expect(q.uncategorized.every((g) => g.proposal?.categoryId === "compras")).toBe(true);
    expect(q.uncategorized).toHaveLength(3);
  });
});

describe("transferencias exactas de una vez", () => {
  it("confirma las de como mucho un día hábil; la dudosa se queda", async () => {
    await upload("a.csv", [
      ["02/03/2026", "TRASPASO A B", "-100,00"],
      ["02/03/2026", "TRASPASO A B", "-55,00"],
    ]);
    await upload("b.csv", [
      ["03/03/2026", "TRASPASO A B", "100,00"],
      ["06/03/2026", "TRASPASO A B", "55,00"],
    ]);
    expect((await queue()).transfers).toHaveLength(2);
    // Dos transferencias son dos decisiones, no cuatro patas.
    expect(reviewPendingCount(db)).toBe(2);
    const r = await api.post("/api/review/transfers/confirm-exact", {});
    expect(ConfirmExactTransfersResponse.parse(r.body)).toEqual({ confirmed: 1 });
    const left = (await queue()).transfers;
    expect(left.map((t) => t.amountCents)).toEqual([5500]);
  });
});

describe("Bizum y personas", () => {
  it("los grupos de personas van marcados; los demás no", async () => {
    await upload("a.csv", [
      ["02/03/2026", "BIZUM DE MARTA CENA", "10,00"],
      ["03/03/2026", "BIZUM A LUIS", "-5,00"],
      ["04/03/2026", "BAR UNO", "-8,00"],
    ]);
    const q = await queue();
    const person = Object.fromEntries(q.uncategorized.map((g) => [g.merchant, g.person]));
    expect(person).toEqual({ "DE MARTA CENA": true, "A LUIS": true, "BAR UNO": false });
  });

  it("categoría sin regla (`createRule: false`): solo ese movimiento", async () => {
    await upload("a.csv", [
      ["02/03/2026", "BIZUM A LUIS", "-5,00"],
      ["03/03/2026", "BIZUM A LUIS", "-6,00"],
    ]);
    const [first] = (await queue()).uncategorized[0]?.entries ?? [];
    const r = await api.post(`/api/review/${first?.id}/correct`, {
      categoryId: "restaurantes",
      createRule: false,
    });
    expect(r.body).toMatchObject({ rule: null, appliedCount: 0 });
    expect((await queue()).uncategorized[0]?.count).toBe(1);
    expect(RulesResponse.parse((await api.get("/api/rules")).body).rules).toEqual([]);
  });
});

describe("insignia", () => {
  it("cuenta grupos de comercio, no movimientos", async () => {
    await upload("a.csv", [
      ["02/03/2026", "BAR UNO", "-10,00"],
      ["03/03/2026", "BAR UNO", "-12,00"],
      ["04/03/2026", "BAR UNO SEVILLA", "-8,00"],
      ["05/03/2026", "TIENDA TRES", "-30,00"],
    ]);
    const q = await queue();
    expect(q.months.reduce((n, m) => n + m.count, 0)).toBe(2);
    expect(q.decisions).toBe(2);
    expect(reviewPendingCount(db)).toBe(2);
  });
});

describe("reclasificar (POST /api/review/reclassify)", () => {
  it("caduca las propuestas viejas de la IA y vuelve a mandar esos comercios, dentro del tope", async () => {
    await upload("a.csv", [
      ["02/03/2026", "BAR UNO", "-10,00"],
      ["03/03/2026", "TIENDA TRES", "-30,00"],
    ]);
    let answer = { categoryId: "compras", confidence: 0.5, explanation: "No sé" };
    const fake = new FakeProvider(() => ({ answer }));
    let n = 0;
    const classifier = new AiClassifier({
      db,
      provider: fake,
      budgetEur: 5,
      now: () => NOW,
      newId: () => `p_${++n}`,
      log: () => {},
    });
    registerClassifier(db, classifier);
    await classifier.runOnce();
    expect(fake.calls).toHaveLength(2);
    // Sin reclasificar, otra pasada no vuelve a pagar.
    await classifier.runOnce();
    expect(fake.calls).toHaveLength(2);
    expect((await queue()).aiWaiting).toBe(0);

    answer = { categoryId: "restaurantes", confidence: 0.95, explanation: "Un bar" };
    const r = ReclassifyResponse.parse((await api.post("/api/review/reclassify", {})).body);
    expect(r).toEqual({ superseded: 2, merchants: 2 });
    await classifier.idle();
    expect(fake.calls).toHaveLength(4);
    // Con ≥ 0,90 se categorizan solos; ya no queda nada en la cola.
    expect((await queue()).uncategorized).toEqual([]);
  });
});
