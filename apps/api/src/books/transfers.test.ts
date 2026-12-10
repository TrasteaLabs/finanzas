/**
 * Casos límite de las transferencias (requisito 3 de 2c), con extractos sintéticos de dos
 * cuentas `a` y `b`. El 2026-03-02 es lunes.
 */
import { TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import {
  ApplyRuleResponse,
  ImportResponse,
  ReviewResponse,
  RuleResponse,
  TransferResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { computeBalances, loadEntry } from "../import/ledger";
import { apiClient, myInvestorCsv, testManifest } from "../server/test-support";

const manifest = testManifest({ a: ["a.csv", "a2.csv"], b: ["b.csv", "b2.csv"] });
const A = myInvestorCsv([["02/03/2026", "TRASPASO A B", "-100,00"]]);
const B = myInvestorCsv([
  ["03/03/2026", "TRASPASO A B", "100,00"],
  ["05/03/2026", "TRASPASO A B", "100,00"],
]);

let db: Db;
let api: ReturnType<typeof apiClient>;
beforeEach(() => {
  db = openDb(":memory:");
  api = apiClient(db, manifest);
});
afterEach(() => db.close());

const importFile = async (name: string, bytes: Uint8Array) =>
  ImportResponse.parse((await api.upload(name, bytes)).body);
const queue = async () => ReviewResponse.parse((await api.get("/api/review")).body);

describe("proponer transferencias", () => {
  it("con dos candidatos gana el más cercano, y reimportar no propone nada nuevo", async () => {
    expect((await importFile("a.csv", A)).transfersProposed).toBe(0);
    expect((await importFile("b.csv", B)).transfersProposed).toBe(1);
    const { transfers, uncategorized } = await queue();
    expect(transfers).toHaveLength(1);
    expect(transfers[0]).toMatchObject({
      status: "PROPOSED",
      amountCents: 10000,
      businessDaysApart: 1,
      outgoing: { accountId: "a", effectiveDate: "2026-03-02" },
      incoming: { accountId: "b", effectiveDate: "2026-03-03" },
    });
    // La otra entrada queda como cualquier movimiento sin categoría.
    expect(uncategorized.flatMap((g) => g.entries.map((e) => e.effectiveDate))).toEqual([
      "2026-03-05",
    ]);

    expect((await importFile("a.csv", A)).transfersProposed).toBe(0);
    expect((await importFile("b.csv", B)).transfersProposed).toBe(0);
  });

  it("una pata ya propuesta no entra en otra propuesta aunque llegue un candidato más cercano", async () => {
    await importFile("a.csv", A);
    await importFile("b.csv", B);
    const before = (await queue()).transfers;
    const closer = myInvestorCsv([["02/03/2026", "TRASPASO A B", "100,00"]]);
    expect((await importFile("b2.csv", closer)).transfersProposed).toBe(0);
    expect((await queue()).transfers).toEqual(before);
  });

  it("tras rechazar un par, sus patas no vuelven y el segundo mejor candidato de otra pata sí se propone", async () => {
    await importFile("a.csv", A);
    await importFile("b.csv", B);
    const [proposal] = (await queue()).transfers;
    const rejected = await api.post(`/api/review/transfers/${proposal?.id}/reject`);
    expect(rejected.status).toBe(200);
    expect(TransferResponse.parse(rejected.body).transfer).toMatchObject({
      status: "REJECTED",
      decidedAt: expect.any(String),
    });
    // Sus patas pasan a la cola como cualquier otro movimiento.
    const legs = (await queue()).uncategorized.flatMap((g) => g.entries.map((e) => e.id));
    expect(legs).toEqual(
      expect.arrayContaining([proposal?.outgoing.id, proposal?.incoming.id] as string[]),
    );

    // Una salida nueva el día 3: su mejor candidato (la entrada del 3) está en un par rechazado,
    // así que se propone con la del 5.
    const a2 = myInvestorCsv([["03/03/2026", "TRASPASO A B", "-100,00"]]);
    expect((await importFile("a2.csv", a2)).transfersProposed).toBe(1);
    const [next] = (await queue()).transfers;
    expect(next).toMatchObject({
      outgoing: { accountId: "a", effectiveDate: "2026-03-03" },
      incoming: { accountId: "b", effectiveDate: "2026-03-05" },
    });
    expect((await api.post(`/api/review/transfers/${proposal?.id}/confirm`)).status).toBe(409);
  });

  it("al rechazar, una regla que ya existía categoriza las patas en el momento", async () => {
    await importFile("a.csv", A);
    await importFile("b.csv", B);
    await api.post("/api/rules", {
      match: { field: "description", operator: "CONTAINS", value: "TRASPASO" },
      action: { categoryId: "otros" },
    });
    const [proposal] = (await queue()).transfers;
    await api.post(`/api/review/transfers/${proposal?.id}/reject`);
    expect(loadEntry(db, proposal?.outgoing.id as string)).toMatchObject({
      categoryId: "otros",
      categorySource: "RULE",
    });
    expect(loadEntry(db, proposal?.incoming.id as string)?.categoryId).toBe("otros");
  });

  it("las patas de un par propuesto no las toca una regla ni se pueden corregir", async () => {
    await importFile("a.csv", A);
    await importFile("b.csv", B);
    const [proposal] = (await queue()).transfers;
    const created = await api.post("/api/rules", {
      match: { field: "description", operator: "CONTAINS", value: "TRASPASO" },
      action: { categoryId: "otros" },
    });
    expect(created.status).toBe(201);
    const rule = RuleResponse.parse(created.body).rule;
    const applied = await api.post(`/api/rules/${rule.id}/apply`);
    expect(ApplyRuleResponse.parse(applied.body).applied).toBe(1);
    expect(loadEntry(db, proposal?.outgoing.id as string)?.categoryId).toBeUndefined();
    expect(loadEntry(db, proposal?.incoming.id as string)?.categoryId).toBeUndefined();

    const res = await api.post(`/api/review/${proposal?.outgoing.id}/correct`, {
      categoryId: "ocio-viajes",
    });
    expect(res.status).toBe(409);
    expect(
      (await api.patch(`/api/entries/${proposal?.incoming.id}`, { categoryId: "ocio-viajes" }))
        .status,
    ).toBe(409);
  });
});

describe("confirmar una transferencia", () => {
  it("cada pata conserva su fecha: el saldo por día de cada cuenta no cambia", async () => {
    await importFile("a.csv", A);
    await importFile("b.csv", B);
    const days = ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-05"];
    const snapshot = () =>
      days.map((d) => {
        const b = computeBalances(db, d);
        return [b.get("a"), b.get("b")];
      });
    const before = snapshot();
    const [proposal] = (await queue()).transfers;
    const res = await api.post(`/api/review/transfers/${proposal?.id}/confirm`);
    expect(res.status).toBe(200);
    expect(snapshot()).toEqual(before);

    // Entre una pata y la otra el dinero "está en camino" en la cuenta puente.
    expect(computeBalances(db, "2026-03-02").get(TRANSFER_BRIDGE_ACCOUNT_ID)).toBe(10000);
    expect(computeBalances(db, "2026-03-03").get(TRANSFER_BRIDGE_ACCOUNT_ID)).toBe(0);

    const out = loadEntry(db, proposal?.outgoing.id as string);
    expect(out).toMatchObject({
      type: "TRANSFER",
      settledDate: "2026-03-02",
      splits: [
        { accountId: "a", amountCents: -10000 },
        { accountId: TRANSFER_BRIDGE_ACCOUNT_ID, amountCents: 10000 },
      ],
    });
    // Ni cola ni corrección para una transferencia confirmada.
    const { transfers, uncategorized } = await queue();
    expect(transfers).toEqual([]);
    const ids = uncategorized.flatMap((g) => g.entries.map((e) => e.id));
    expect(ids).not.toContain(out?.id);
    expect((await api.patch(`/api/entries/${out?.id}`, { categoryId: "ocio-viajes" })).status).toBe(
      409,
    );
    expect((await api.post(`/api/review/${out?.id}/confirm`)).status).toBe(409);
  });

  it("una propuesta que no existe da 404", async () => {
    expect((await api.post("/api/review/transfers/tc_x/confirm")).status).toBe(404);
    expect((await api.post("/api/review/transfers/tc_x/reject")).status).toBe(404);
  });
});
