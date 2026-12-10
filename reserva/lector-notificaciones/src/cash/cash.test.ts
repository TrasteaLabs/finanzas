import { CashIngestEvent, IngestRequest } from "@finanzas/schema/api";
import { describe, expect, it } from "vitest";
import { type QueuedEvent, type SyncQueue, sendPending } from "../sync/send";
import {
  buildCashEvent,
  chunkText,
  displayedCashBalance,
  joinChunks,
  madridDate,
  newUuid,
  parseAmountCents,
  pendingCashCents,
  previousDay,
  toQueuedRow,
} from "./cash";

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const NOW = Date.UTC(2026, 10, 4, 10, 30, 0);

type Input = Parameters<typeof buildCashEvent>[0];
const base: Input = {
  localEventId: ID,
  now: NOW,
  kind: "EXPENSE",
  amount: "12,50",
  description: "Panadería",
  date: "2026-11-04",
};

describe("parseAmountCents", () => {
  it.each([
    ["12,50", 1250],
    ["12.5", 1250],
    ["12", 1200],
    [" 0,05 ", 5],
    ["1.234,56", null],
    ["", null],
    ["0", null],
    ["0,00", null],
    ["-3", null],
    ["12,345", null],
    ["abc", null],
  ])("%j → %j", (text, expected) => {
    expect(parseAmountCents(text)).toBe(expected);
  });
});

describe("madridDate", () => {
  it("usa la hora de Madrid, no la UTC", () => {
    expect(madridDate(Date.UTC(2026, 10, 4, 23, 30))).toBe("2026-11-05");
    expect(madridDate(Date.UTC(2026, 10, 4, 10, 0))).toBe("2026-11-04");
  });
});

describe("buildCashEvent", () => {
  it("un gasto sale negativo y cumple el contrato", () => {
    const r = buildCashEvent({ ...base, description: "  Panadería  ", categoryId: "cat-1" });
    expect(r).toEqual({
      event: {
        type: "CASH",
        localEventId: ID,
        capturedAt: "2026-11-04T10:30:00.000Z",
        date: "2026-11-04",
        amountCents: -1250,
        description: "Panadería",
        categoryId: "cat-1",
      },
    });
    if ("event" in r) expect(CashIngestEvent.safeParse(r.event).success).toBe(true);
  });

  it("una entrada sale positiva y sin categoría no lleva la clave", () => {
    const r = buildCashEvent({ ...base, kind: "INCOME", amount: "20" });
    expect(r).toMatchObject({ event: { amountCents: 2000 } });
    expect("event" in r && "categoryId" in r.event).toBe(false);
  });

  it("corta el concepto a 200 caracteres", () => {
    const r = buildCashEvent({ ...base, description: "x".repeat(300) });
    expect("event" in r && r.event.description.length).toBe(200);
  });

  it.each([
    ["importe", { amount: "0" }],
    ["importe", { amount: "" }],
    ["concepto", { description: "   " }],
    ["fecha", { date: "4/11/2026" }],
    ["fecha", { date: "2026-13-45" }],
  ])("rechaza %s mal", (field, patch) => {
    const r = buildCashEvent({ ...base, ...patch });
    expect("error" in r && r.error.field).toBe(field);
  });
});

function cashRow(patch: Partial<Input> = {}): QueuedEvent {
  const r = buildCashEvent({ ...base, ...patch });
  if (!("event" in r)) throw new Error("evento inválido");
  return toQueuedRow(r.event);
}

class MemoryQueue implements SyncQueue {
  rows: Array<QueuedEvent & { sent: boolean; error: string | null }> = [];
  add(row: QueuedEvent) {
    // Idempotente por localEventId, como el índice único nativo.
    if (!this.rows.some((r) => r.localEventId === row.localEventId))
      this.rows.push({ ...row, sent: false, error: null });
  }
  getPending(limit: number) {
    return this.rows.filter((r) => !r.sent && r.error === null).slice(0, limit);
  }
  markSent(ids: string[]) {
    for (const r of this.rows) if (ids.includes(r.localEventId)) r.sent = true;
  }
  markFailed(ids: string[], error: string) {
    for (const r of this.rows) if (ids.includes(r.localEventId) && !r.sent) r.error = error;
  }
}

const config = { baseUrl: "https://pc.example.ts.net", token: "t".repeat(40), device: "android-x" };
const sleep = async () => {};

/** Servidor falso: valida el lote con el contrato y contesta `status` a cada evento. */
function server(status: "CREATED" | "DUPLICATE", seen: IngestRequest[] = []): typeof fetch {
  return async (_url, init) => {
    const body = IngestRequest.parse(JSON.parse(String(init?.body)));
    seen.push(body);
    const results = body.events.map((e) => ({
      localEventId: e.localEventId,
      status,
      entryId: "e1",
    }));
    return new Response(JSON.stringify({ results }));
  };
}

describe("envío de efectivo", () => {
  it("la fila se manda como CASH con el mismo localEventId", async () => {
    const queue = new MemoryQueue();
    queue.add(cashRow());
    const seen: IngestRequest[] = [];
    const report = await sendPending({ queue, config, fetch: server("CREATED", seen), sleep });
    expect(report).toMatchObject({ outcome: "DONE", sent: 1, failed: 0 });
    expect(seen[0]?.events[0]).toMatchObject({
      type: "CASH",
      localEventId: ID,
      amountCents: -1250,
    });
    expect(queue.rows[0]?.sent).toBe(true);
  });

  it("sin red queda en cola; al volver, se manda otra vez con el mismo id", async () => {
    const queue = new MemoryQueue();
    queue.add(cashRow());
    const offline: typeof fetch = async () => {
      throw new TypeError("Network request failed");
    };
    const first = await sendPending({ queue, config, fetch: offline, sleep, backoffMs: [] });
    expect(first.outcome).toBe("OFFLINE");
    expect(queue.getPending(10)).toHaveLength(1);

    const seen: IngestRequest[] = [];
    const second = await sendPending({ queue, config, fetch: server("DUPLICATE", seen), sleep });
    expect(second).toMatchObject({ outcome: "DONE", sent: 1, duplicates: 1 });
    expect(seen[0]?.events.map((e) => e.localEventId)).toEqual([ID]);
    expect(queue.getPending(10)).toHaveLength(0);
  });

  it("encolar dos veces el mismo formulario deja una sola fila", () => {
    const queue = new MemoryQueue();
    queue.add(cashRow());
    queue.add(cashRow());
    expect(queue.rows).toHaveLength(1);
  });

  it("una fila CASH que no cumple el contrato se aparta", async () => {
    const queue = new MemoryQueue();
    queue.add({ ...cashRow(), notification: JSON.stringify({ type: "CASH", localEventId: ID }) });
    const never: typeof fetch = async () => {
      throw new Error("no debería llamarse");
    };
    const report = await sendPending({ queue, config, fetch: never, sleep });
    expect(report).toMatchObject({ outcome: "DONE", sent: 0, failed: 1 });
    expect(queue.rows[0]?.error).toMatch(/contrato/);
  });

  it("una fila CASH cuyo id no coincide con el de la fila se aparta", async () => {
    const queue = new MemoryQueue();
    queue.add({ ...cashRow(), localEventId: ID2 });
    const never: typeof fetch = async () => {
      throw new Error("no debería llamarse");
    };
    const report = await sendPending({ queue, config, fetch: never, sleep });
    expect(report.failed).toBe(1);
  });
});

describe("saldo", () => {
  it("cuenta solo las filas de efectivo", () => {
    const rows = [cashRow(), cashRow({ localEventId: ID2, kind: "INCOME", amount: "5" })];
    const notification: QueuedEvent = {
      localEventId: "x",
      capturedAt: 0,
      notification: JSON.stringify({ package: "com.bank", otpDetected: false }),
    };
    const broken: QueuedEvent = { localEventId: "y", capturedAt: 0, notification: "no es json" };
    expect(pendingCashCents([...rows, notification, broken])).toEqual({ cents: -750, count: 2 });
  });

  it("combina servidor y pendientes; sin servidor, solo pendientes", () => {
    const pending = { cents: -1250, count: 1 };
    expect(displayedCashBalance({ serverCents: 10000, pending })).toEqual({
      known: true,
      cents: 8750,
      pendingCount: 1,
    });
    expect(displayedCashBalance({ serverCents: null, pending })).toEqual({
      known: false,
      pendingCents: -1250,
      pendingCount: 1,
    });
  });
});

describe("troceado del almacén", () => {
  it("ida y vuelta, con trozos que caben en 2 KB", () => {
    const items = Array.from({ length: 300 }, (_, i) => ({
      id: `c${i}`,
      name: `Categoría ñ ${i}`,
    }));
    const text = JSON.stringify(items);
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => new TextEncoder().encode(c).length <= 2000)).toBe(true);
    expect(joinChunks(chunks)).toBe(text);
    expect(joinChunks(chunkText(""))).toBe("");
  });
});

describe("newUuid", () => {
  it("es un UUID v4 válido para el contrato", () => {
    for (let i = 0; i < 50; i++) {
      const id = newUuid();
      expect(CashIngestEvent.shape.localEventId.safeParse(id).success).toBe(true);
    }
  });
});

describe("previousDay", () => {
  it("resta un día natural, también en cambios de hora, de mes y de año", () => {
    expect(previousDay("2026-11-04")).toBe("2026-11-03");
    expect(previousDay("2026-03-30")).toBe("2026-03-29");
    expect(previousDay("2026-03-01")).toBe("2026-02-28");
    expect(previousDay("2027-01-01")).toBe("2026-12-31");
    // Hoy a las 00:30 de Madrid tras el cambio de marzo: ayer es el día anterior, no anteayer.
    const justAfterMidnight = Date.UTC(2026, 2, 30, 22, 30); // 2026-03-31 00:30 en Madrid (CEST)
    expect(previousDay(madridDate(justAfterMidnight))).toBe("2026-03-30");
  });
});
