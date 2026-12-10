/**
 * Filtro por mes de la cola de revisión (`GET /api/review?month=YYYY-MM`, spec cola-filtro-mes).
 * Cuentas sintéticas `a` y `b`; el 2026-10-30 es viernes y el 2026-11-02 lunes.
 */
import { postStagingEvent } from "@finanzas/ledger-engine";
import { StagingEvent } from "@finanzas/schema";
import {
  CorrectionResponse,
  type EntrySummary,
  ImportResponse,
  ReviewResponse,
} from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { saveEntry, saveStagingEvent } from "../import/ledger";
import { apiClient, myInvestorCsv, NOW, testManifest } from "../server/test-support";

const manifest = testManifest({ a: ["a.csv"], b: ["b.csv"] });
const A = myInvestorCsv([
  ["30/09/2026", "BAR PEPE", "-10,00"],
  ["02/10/2026", "BAR PEPE", "-20,00"],
  ["15/10/2026", "MERCADONA", "-30,00"],
  ["30/10/2026", "TRASPASO A B", "-100,00"],
  ["01/11/2026", "BAR PEPE", "-5,00"],
]);
const B = myInvestorCsv([["02/11/2026", "TRASPASO A B", "100,00"]]);

let db: Db;
let api: ReturnType<typeof apiClient>;
beforeEach(async () => {
  db = openDb(":memory:");
  api = apiClient(db, manifest);
  expect((await api.upload("a.csv", A)).status).toBe(200);
  const second = ImportResponse.parse((await api.upload("b.csv", B)).body);
  expect(second.transfersProposed).toBe(1);
});
afterEach(() => db.close());

const queue = async (month?: string) =>
  ReviewResponse.parse((await api.get(`/api/review${month ? `?month=${month}` : ""}`)).body);
const datesOf = (r: ReviewResponse) => [
  ...r.uncategorized.flatMap((g) => g.entries.map((e) => e.effectiveDate)),
  ...r.pending.map((e) => e.effectiveDate),
];

/** Un pendiente de la cuenta `a` (como los que crearán las fases 3 y 5). */
function seedPending(id: string, occurredAt: string, settledDate?: string): EntrySummary["id"] {
  const event = StagingEvent.parse({
    id: `se_${id}`,
    source: "ANDROID",
    accountId: "a",
    fingerprint: id,
    rawText: "Has pagado 3 € en ALGO",
    capturedAt: NOW,
    occurredAt,
    amountCents: -300,
    confidence: 0.4,
    status: "PENDING_REVIEW",
  });
  const entry = postStagingEvent(event, "a", "sin-categoria-gastos");
  saveStagingEvent(db, event);
  saveEntry(db, entry);
  if (settledDate) {
    db.prepare("UPDATE journal_entries SET settled_date = ? WHERE id = ?").run(
      settledDate,
      entry.id,
    );
  }
  return entry.id;
}

describe("GET /api/review?month=", () => {
  it("sin mes devuelve toda la cola, con los meses y su número de movimientos", async () => {
    const all = await queue();
    expect(all.uncategorized.reduce((n, g) => n + g.count, 0)).toBe(4);
    expect(all.transfers).toHaveLength(1);
    // Cada mes cuenta sus movimientos; las dos patas de la transferencia, cada una en su mes.
    expect(all.months).toEqual([
      { month: "2026-11", count: 2 },
      { month: "2026-10", count: 3 },
      { month: "2026-09", count: 1 },
    ]);
  });

  it("un mes solo trae lo suyo; un grupo con varios meses se queda con los del mes", async () => {
    const october = await queue("2026-10");
    expect(datesOf(october).sort()).toEqual(["2026-10-02", "2026-10-15"]);
    const bar = october.uncategorized.find((g) => g.merchant === "BAR PEPE");
    expect(bar).toMatchObject({ count: 1, totalCents: -2000 });
    expect(bar?.entries).toHaveLength(1);

    const november = await queue("2026-11");
    expect(datesOf(november)).toEqual(["2026-11-01"]);
    expect(november.uncategorized[0]).toMatchObject({ merchant: "BAR PEPE", count: 1 });

    const september = await queue("2026-09");
    expect(datesOf(september)).toEqual(["2026-09-30"]);
  });

  it("los contadores no cambian al filtrar", async () => {
    const all = await queue();
    expect((await queue("2026-10")).months).toEqual(all.months);
    expect((await queue("2027-01")).months).toEqual(all.months);
  });

  it("una transferencia sale en los dos meses de sus patas, con las dos patas enteras", async () => {
    for (const month of ["2026-10", "2026-11"]) {
      const { transfers } = await queue(month);
      expect(transfers).toHaveLength(1);
      expect(transfers[0]).toMatchObject({
        outgoing: { effectiveDate: "2026-10-30" },
        incoming: { effectiveDate: "2026-11-02" },
      });
    }
    expect((await queue("2026-09")).transfers).toEqual([]);
  });

  it("los pendientes se filtran igual; pagado el 31 y liquidado el 2 cuenta en el mes del 2", async () => {
    seedPending("p_oct", "2026-10-20T10:00:00.000Z");
    const late = seedPending("p_late", "2026-10-31T23:00:00.000Z", "2026-11-02");
    const october = await queue("2026-10");
    expect(october.pending.map((e) => e.effectiveDate)).toEqual(["2026-10-20"]);
    const november = await queue("2026-11");
    expect(november.pending.map((e) => e.id)).toEqual([late]);
    expect((await queue()).months).toEqual([
      { month: "2026-11", count: 3 },
      { month: "2026-10", count: 4 },
      { month: "2026-09", count: 1 },
    ]);
  });

  it("un mes sin nada da listas vacías", async () => {
    const res = await api.get("/api/review?month=2027-01");
    expect(res.status).toBe(200);
    expect(ReviewResponse.parse(res.body)).toMatchObject({
      uncategorized: [],
      pending: [],
      transfers: [],
    });
  });

  it.each(["2026-13", "", "octubre", "2026-1", "2026-10-01"])(
    "mes mal formado (%j) → 400",
    async (month) => {
      const res = await api.get(`/api/review?month=${encodeURIComponent(month)}`);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: expect.stringContaining("YYYY-MM") });
    },
  );

  it("corregir un grupo desde un mes aplica la regla a todos los meses (R4) y los contadores bajan", async () => {
    const bar = (await queue("2026-10")).uncategorized.find((g) => g.merchant === "BAR PEPE");
    const res = await api.post(`/api/review/${bar?.entries[0]?.id}/correct`, {
      categoryId: "ocio-viajes",
    });
    expect(CorrectionResponse.parse(res.body).appliedCount).toBe(2);
    const after = await queue("2026-10");
    expect(datesOf(after)).toEqual(["2026-10-15"]);
    expect(after.months).toEqual([
      { month: "2026-11", count: 1 },
      { month: "2026-10", count: 2 },
    ]);
  });
});
