import { IngestRequest } from "@finanzas/schema/api";
import { describe, expect, it } from "vitest";
import { MAX_BATCH, type QueuedEvent, type SyncQueue, sendPending, toIngestEvent } from "./send";

const config = {
  baseUrl: "https://mi-pc.example.ts.net",
  token: "t".repeat(40),
  device: "android-test",
};

/** Cola en memoria con la misma semántica que la nativa: pendiente = sin enviar y sin error. */
class MemoryQueue implements SyncQueue {
  readonly rows: Array<QueuedEvent & { sent: boolean; error: string | null }> = [];

  add(count: number, prefix = "a"): string[] {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const n = this.rows.length + 1;
      const localEventId = `00000000-0000-4000-8000-${prefix}${String(n).padStart(12 - prefix.length, "0")}`;
      ids.push(localEventId);
      this.rows.push({
        localEventId,
        capturedAt: Date.UTC(2026, 10, 4, 10, 0, n),
        notification: JSON.stringify({
          id: n,
          package: "com.example.bank",
          postedAt: Date.UTC(2026, 10, 4, 10, 0, n),
          postedAtIso: "2026-11-04T10:00:00.000Z",
          otpDetected: false,
          title: "Pago",
          text: `Has pagado ${n},00 €`,
          bigText: null,
          subText: null,
          extras: { key: `k${n}` },
        }),
        sent: false,
        error: null,
      });
    }
    return ids;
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
  get unsent() {
    return this.rows.filter((r) => !r.sent && r.error === null).length;
  }
  get sentCount() {
    return this.rows.filter((r) => r.sent).length;
  }
}

/** Servidor falso: valida con el contrato y deduplica por `localEventId`, como el real. */
class FakeServer {
  readonly stored = new Set<string>();
  readonly requests: IngestRequest[] = [];
  headers: Array<Record<string, string>> = [];
  /** Respuestas forzadas, una por llamada; `undefined` = comportamiento normal. */
  script: Array<"offline" | "lose-response" | number | undefined> = [];

  readonly fetch: typeof fetch = async (input, init) => {
    expect(String(input)).toBe(`${config.baseUrl}/api/ingest/events`);
    this.headers.push(init?.headers as Record<string, string>);
    const step = this.script.shift();
    if (step === "offline") throw new TypeError("Network request failed");
    const parsed = IngestRequest.parse(JSON.parse(String(init?.body)));
    this.requests.push(parsed);
    if (typeof step === "number") {
      return new Response(JSON.stringify({ error: "mal" }), { status: step });
    }
    const results = parsed.events.map((event) => {
      const duplicate = this.stored.has(event.localEventId);
      this.stored.add(event.localEventId);
      return {
        localEventId: event.localEventId,
        status: duplicate ? "DUPLICATE" : "CREATED",
        entryId: crypto.randomUUID(),
      };
    });
    // Respuesta perdida: el servidor ya guardó, pero el móvil no se entera.
    if (step === "lose-response") throw new TypeError("Network request failed");
    return new Response(JSON.stringify({ results }), { status: 200 });
  };
}

const sleeps: number[] = [];
const sleep = async (ms: number) => {
  sleeps.push(ms);
};

function setup(rows = 0) {
  const queue = new MemoryQueue();
  queue.add(rows);
  const server = new FakeServer();
  sleeps.length = 0;
  const run = (extra: Partial<Parameters<typeof sendPending>[0]> = {}) =>
    sendPending({ queue, config, fetch: server.fetch, sleep, ...extra });
  return { queue, server, run };
}

describe("sendPending", () => {
  it("manda con el token en la cabecera y marca lo confirmado", async () => {
    const { queue, server, run } = setup(3);
    const report = await run();
    expect(report).toMatchObject({ outcome: "DONE", sent: 3, duplicates: 0, failed: 0 });
    expect(queue.sentCount).toBe(3);
    expect(server.stored.size).toBe(3);
    expect(server.headers[0]?.authorization).toBe(`Bearer ${config.token}`);
    expect(server.requests[0]?.device).toBe("android-test");
    expect(server.requests[0]?.events[0]).toMatchObject({
      type: "NOTIFICATION",
      capturedAt: "2026-11-04T10:00:01.000Z",
    });
  });

  it("con la cola vacía no llama al servidor", async () => {
    const { server, run } = setup(0);
    expect(await run()).toMatchObject({ outcome: "DONE", sent: 0 });
    expect(server.requests).toHaveLength(0);
  });

  it("sin red no marca nada, reintenta con espera creciente y avisa OFFLINE", async () => {
    const { queue, server, run } = setup(2);
    server.script = ["offline", "offline", "offline", "offline"];
    const report = await run();
    expect(report.outcome).toBe("OFFLINE");
    expect(queue.sentCount).toBe(0);
    expect(queue.unsent).toBe(2);
    expect(sleeps).toEqual([1_000, 4_000, 15_000]);
  });

  it("vuelve la red → se envía y se marca; el servidor tiene cada evento una vez", async () => {
    const { queue, server, run } = setup(2);
    server.script = ["offline", "offline", "offline", "offline"];
    expect((await run()).outcome).toBe("OFFLINE");
    const report = await run();
    expect(report).toMatchObject({ outcome: "DONE", sent: 2 });
    expect(queue.unsent).toBe(0);
    expect(server.stored.size).toBe(2);
  });

  it("un corte a mitad (el servidor guardó pero la respuesta se perdió) → reenvío sin duplicados", async () => {
    const { queue, server, run } = setup(3);
    server.script = ["lose-response", "lose-response", "lose-response", "lose-response"];
    expect((await run()).outcome).toBe("OFFLINE");
    // El servidor ya los tiene, el móvil no lo sabe.
    expect(server.stored.size).toBe(3);
    expect(queue.sentCount).toBe(0);
    const report = await run();
    expect(report).toMatchObject({ outcome: "DONE", sent: 3, duplicates: 3 });
    expect(queue.sentCount).toBe(3);
    expect(server.stored.size).toBe(3);
  });

  it("si el corte pasa y a la segunda va bien, el DUPLICATE cuenta como enviado", async () => {
    const { queue, server, run } = setup(1);
    server.script = ["lose-response"];
    const report = await run();
    expect(report).toMatchObject({ outcome: "DONE", sent: 1, duplicates: 1 });
    expect(queue.sentCount).toBe(1);
    expect(server.stored.size).toBe(1);
  });

  it("parte la cola en lotes de como mucho 200", async () => {
    const { queue, server, run } = setup(450);
    const report = await run();
    expect(report.sent).toBe(450);
    expect(server.requests.map((r) => r.events.length)).toEqual([MAX_BATCH, MAX_BATCH, 50]);
    expect(queue.unsent).toBe(0);
  });

  it("nunca pasa de 200 por lote aunque se pida más", async () => {
    const { server, run } = setup(250);
    await run({ batchSize: 1_000 });
    expect(server.requests.map((r) => r.events.length)).toEqual([200, 50]);
  });

  it("401 → pide el token otra vez y no marca nada ni sigue", async () => {
    const { queue, server, run } = setup(450);
    server.script = [401];
    const report = await run();
    expect(report.outcome).toBe("UNAUTHORIZED");
    expect(queue.sentCount).toBe(0);
    expect(server.requests).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("400 → aparta ese lote con su error y sigue con los siguientes", async () => {
    const { queue, server, run } = setup(450);
    server.script = [undefined, 400];
    const report = await run();
    expect(report).toMatchObject({ outcome: "DONE", sent: 250, failed: 200 });
    expect(queue.sentCount).toBe(250);
    const failed = queue.rows.filter((r) => r.error !== null);
    expect(failed).toHaveLength(200);
    expect(failed[0]?.error).toContain("400");
    expect(failed[0]?.error).toContain("mal");
    expect(queue.unsent).toBe(0);
  });

  it("5xx y 429 se reintentan y, si siguen, OFFLINE sin marcar nada", async () => {
    const { queue, server, run } = setup(1);
    server.script = [503, 429, 500, 502];
    const report = await run();
    expect(report.outcome).toBe("OFFLINE");
    expect(queue.sentCount).toBe(0);
    expect(queue.rows[0]?.error).toBeNull();
  });

  it("un 5xx que se arregla al reintentar acaba enviando", async () => {
    const { queue, server, run } = setup(1);
    server.script = [503];
    expect(await run()).toMatchObject({ outcome: "DONE", sent: 1 });
    expect(queue.sentCount).toBe(1);
  });

  it("un 404 (dirección equivocada) no aparta nada ni reintenta", async () => {
    const { queue, server, run } = setup(1);
    server.script = [404];
    const report = await run();
    expect(report.outcome).toBe("SERVER_ERROR");
    expect(queue.rows[0]?.error).toBeNull();
    expect(sleeps).toEqual([]);
  });

  it("una respuesta que no cumple el contrato no marca nada", async () => {
    const { queue, run } = setup(1);
    const report = await run({
      fetch: async () => new Response(JSON.stringify({ results: "nada" }), { status: 200 }),
    });
    expect(report.outcome).toBe("SERVER_ERROR");
    expect(queue.sentCount).toBe(0);
  });

  it("si el servidor no confirma ningún evento del lote, para en vez de dar vueltas", async () => {
    const { queue, run } = setup(1);
    const report = await run({
      fetch: async () => new Response(JSON.stringify({ results: [] }), { status: 200 }),
    });
    expect(report.outcome).toBe("SERVER_ERROR");
    expect(queue.sentCount).toBe(0);
  });

  it("la clave es el localEventId: el entryId que cambie no afecta", async () => {
    const { queue, run } = setup(2);
    const [first, second] = queue.rows.map((r) => r.localEventId);
    // Respuesta en otro orden y con entryId distintos a los de siempre.
    const report = await run({
      fetch: async () =>
        new Response(
          JSON.stringify({
            results: [
              { localEventId: second, status: "MERGED", entryId: crypto.randomUUID() },
              { localEventId: first, status: "DUPLICATE", entryId: crypto.randomUUID() },
            ],
          }),
          { status: 200 },
        ),
    });
    expect(report).toMatchObject({ outcome: "DONE", sent: 2, duplicates: 1 });
    expect(queue.sentCount).toBe(2);
  });

  it("IGNORED y PENDING_REVIEW también cuentan como enviados (el servidor ya los tiene)", async () => {
    const { queue, run } = setup(2);
    const ids = queue.rows.map((r) => r.localEventId);
    await run({
      fetch: async () =>
        new Response(
          JSON.stringify({
            results: [
              { localEventId: ids[0], status: "IGNORED", reason: "OTP" },
              { localEventId: ids[1], status: "PENDING_REVIEW", reason: "UNKNOWN_FORMAT" },
            ],
          }),
          { status: 200 },
        ),
    });
    expect(queue.sentCount).toBe(2);
  });

  it("un evento que no cumple el contrato se aparta solo y no bloquea al resto", async () => {
    const { queue, server, run } = setup(3);
    const bad = queue.rows[1];
    if (bad) bad.notification = JSON.stringify({ package: "com.example.bank" });
    const report = await run();
    expect(report).toMatchObject({ outcome: "DONE", sent: 2, failed: 1 });
    expect(bad?.error).toContain("No cumple el contrato");
    // El mensaje nombra campos, nunca texto de notificaciones.
    expect(bad?.error).not.toContain("pagado");
    expect(server.stored.size).toBe(2);
  });

  it("una notificación que no es JSON se aparta", async () => {
    const { queue, run } = setup(1);
    const row = queue.rows[0];
    if (row) row.notification = "{no";
    expect(await run()).toMatchObject({ outcome: "DONE", sent: 0, failed: 1 });
  });

  it("un OTP llega como marca, sin texto", async () => {
    const { queue, server, run } = setup(0);
    queue.rows.push({
      localEventId: "00000000-0000-4000-8000-000000000099",
      capturedAt: Date.UTC(2026, 10, 4, 10),
      notification: JSON.stringify({
        id: 9,
        package: "com.example.bank",
        postedAt: Date.UTC(2026, 10, 4, 10),
        postedAtIso: "2026-11-04T10:00:00.000Z",
        otpDetected: true,
        title: null,
        text: null,
        bigText: null,
        subText: null,
        extras: {},
      }),
      sent: false,
      error: null,
    });
    expect((await run()).sent).toBe(1);
    const sentEvent = server.requests[0]?.events[0];
    expect(sentEvent?.type).toBe("NOTIFICATION");
    expect(sentEvent?.type === "NOTIFICATION" && sentEvent.notification).toMatchObject({
      otpDetected: true,
      title: null,
      text: null,
    });
  });
});

describe("toIngestEvent", () => {
  it("convierte capturedAt a ISO UTC", () => {
    const queue = new MemoryQueue();
    queue.add(1);
    const row = queue.rows[0] as QueuedEvent;
    const result = toIngestEvent(row);
    expect("event" in result && result.event.capturedAt).toBe("2026-11-04T10:00:01.000Z");
  });
});
