/** «Deshacer» (encargo 023): tras deshacer, la base entera está como antes de la acción. */
import { FakeProvider } from "@finanzas/ai/fake";
import { BillDetail } from "@finanzas/schema";
import {
  AcceptBatchResponse,
  CorrectionResponse,
  RemoveBillResponse,
  ReviewResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AiClassifier } from "../ai/classifier";
import { type Db, openDb } from "../db/db";
import { apiClient, myInvestorCsv, NOW, testManifest } from "../server/test-support";
import { createUndoStore } from "./undo";

const manifest = testManifest({ a: ["a.csv", "a2.csv"], b: ["b.csv"] });

let db: Db;
let api: ReturnType<typeof apiClient>;
beforeEach(async () => {
  db = openDb(":memory:");
  api = apiClient(db, manifest);
  const csv = myInvestorCsv([
    ["02/03/2026", "BAR UNO", "-10,00"],
    ["03/03/2026", "BAR UNO MALAGA", "-12,00"],
    ["04/03/2026", "BAR DOS", "-8,00"],
    ["05/03/2026", "TIENDA TRES", "-30,00"],
  ]);
  expect((await api.upload("a.csv", csv)).status).toBe(200);
});
afterEach(() => db.close());

/** Todas las tablas con todas sus filas. */
function dump(): Record<string, string[]> {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as unknown as Array<{ name: string }>;
  return Object.fromEntries(
    tables.map(({ name }) => [
      name,
      db
        .prepare(`SELECT * FROM "${name}"`)
        .all()
        .map((r) => JSON.stringify(r))
        .sort(),
    ]),
  );
}

const queue = async () => ReviewResponse.parse((await api.get("/api/review")).body);
const idOf = async (merchant: string) =>
  (await queue()).uncategorized.find((g) => g.merchant === merchant)?.entries[0]?.id ?? "";
const correct = async (entryId: string, categoryId: string) =>
  CorrectionResponse.parse(
    (await api.post(`/api/review/${entryId}/correct`, { categoryId, applyToGroup: true })).body,
  );
const undo = (id: string | undefined) => api.post(`/api/undo/${id}`, {});

describe("deshacer una categoría puesta en «Por decidir»", () => {
  it("quita la regla creada y deja el comercio entero como estaba", async () => {
    const before = dump();
    const r = await correct(await idOf("BAR UNO"), "restaurantes");
    expect(r).toMatchObject({ ruleCreated: true, appliedCount: 1 });
    expect(dump()).not.toEqual(before);
    expect((await undo(r.undo)).status).toBe(200);
    expect(dump()).toEqual(before);
    // Una sola vez.
    expect((await undo(r.undo)).status).toBe(404);
  });

  it("una regla que ya existía vuelve a decir lo que decía", async () => {
    const bar = (await queue()).uncategorized.find((g) => g.merchant === "BAR UNO");
    const [first, second] = bar?.entries ?? [];
    await api.post(`/api/review/${first?.id}/correct`, {
      categoryId: "restaurantes",
      applyToGroup: false,
    });
    const before = dump();
    const r = await correct(second?.id ?? "", "compras");
    expect(r.ruleCreated).toBe(false);
    expect(dump().rules).not.toEqual(before.rules);
    expect((await undo(r.undo)).status).toBe(200);
    expect(dump()).toEqual(before);
  });

  it("también si la regla decía una categoría que se ha archivado después", async () => {
    const bar = (await queue()).uncategorized.find((g) => g.merchant === "BAR UNO");
    const [first, second] = bar?.entries ?? [];
    await api.post(`/api/review/${first?.id}/correct`, {
      categoryId: "restaurantes",
      applyToGroup: false,
    });
    const before = dump();
    const r = await correct(second?.id ?? "", "compras");
    db.prepare("UPDATE categories SET archived = 1 WHERE id = 'restaurantes'").run();
    expect((await undo(r.undo)).status).toBe(200);
    expect(dump().rules).toEqual(before.rules);
    expect(dump().entries).toEqual(before.entries);
  });

  it("si algo de eso cambió después, lo dice y no toca nada", async () => {
    const r = await correct(await idOf("BAR UNO"), "restaurantes");
    await api.patch(`/api/entries/${r.entry.id}`, { categoryId: "compras" });
    const later = dump();
    const no = await undo(r.undo);
    expect(no.status).toBe(409);
    expect(JSON.stringify(no.body)).toContain("Ya no se puede deshacer");
    expect(dump()).toEqual(later);
  });

  it("deshace la suya aunque después se haya decidido otra cosa", async () => {
    const r = await correct(await idOf("BAR UNO"), "restaurantes");
    await correct(await idOf("TIENDA TRES"), "compras");
    expect((await undo(r.undo)).status).toBe(200);
    expect((await queue()).uncategorized.map((g) => g.merchant).sort()).toEqual([
      "BAR DOS",
      "BAR UNO",
    ]);
  });
});

describe("deshacer lo que propone la inteligencia artificial", () => {
  beforeEach(async () => {
    let n = 0;
    await new AiClassifier({
      db,
      provider: new FakeProvider(() => ({
        answer: { categoryId: "compras", confidence: 0.6, explanation: "Parece una tienda" },
      })),
      budgetEur: 5,
      now: () => NOW,
      newId: () => `p_${++n}`,
      log: () => {},
    }).runOnce();
  });

  it("«Aceptar todo el grupo»: las propuestas vuelven a esperar", async () => {
    const before = dump();
    const items = (await queue()).uncategorized.map((g) => ({
      entryId: g.entries[0]?.id,
      categoryId: "compras",
    }));
    const r = AcceptBatchResponse.parse(
      (await api.post("/api/review/accept-batch", { items })).body,
    );
    expect(r).toMatchObject({ merchants: 3, entries: 4 });
    expect((await queue()).total).toBe(0);
    expect((await undo(r.undo)).status).toBe(200);
    expect(dump()).toEqual(before);
  });

  it("«Aceptar» una", async () => {
    const before = dump();
    const proposal = (await queue()).uncategorized[0]?.proposal;
    const r = CorrectionResponse.parse(
      (await api.post(`/api/review/proposals/${proposal?.id}/accept`, {})).body,
    );
    expect(dump().category_proposals).not.toEqual(before.category_proposals);
    expect((await undo(r.undo)).status).toBe(200);
    expect(dump()).toEqual(before);
  });
});

describe("deshacer «No es un recibo»", () => {
  const addBill = async () => {
    const r = await api.post("/api/bills", {
      entryId: await idOf("TIENDA TRES"),
      period: "MONTHLY",
    });
    expect(r.status).toBe(201);
    return BillDetail.parse(r.body).id;
  };
  const notABill = async (id: string) =>
    RemoveBillResponse.parse((await api.del(`/api/bills/${id}?dismiss=1`)).body);

  it("el recibo vuelve entero, con el nombre que se le puso, y su origen deja de estar descartado", async () => {
    const id = await addBill();
    await api.patch(`/api/bills/${id}`, { name: "La tienda", categoryId: "compras" });
    const before = dump();
    const r = await notABill(id);
    expect(dump().bill_dismissals).toHaveLength(1);
    expect((await undo(r.undo)).status).toBe(200);
    expect(dump()).toEqual(before);
  });

  it("si el origen ya es de otro recibo, no lo duplica", async () => {
    const r = await notABill(await addBill());
    await addBill();
    const later = dump();
    expect((await undo(r.undo)).status).toBe(409);
    expect(dump()).toEqual(later);
  });
});

describe("lo que se recuerda", () => {
  it("solo lo último, y lo que falla se puede repetir", () => {
    const store = createUndoStore();
    let done = 0;
    const first = store.keep(() => done++);
    let fails = true;
    const picky = store.keep(() => {
      if (fails) throw new Error("no");
      done++;
    });
    expect(() => store.run(picky)).toThrow("no");
    fails = false;
    store.run(picky);
    expect(done).toBe(1);
    for (let i = 0; i < 20; i++) store.keep(() => done++);
    expect(() => store.run(first)).toThrow(/ya no se puede deshacer/);
  });
});
