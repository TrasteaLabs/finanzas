import { describe, expect, it } from "vitest";
import { maskToken, normalizeBaseUrl, testConnection } from "./connection";
import { computeNotices, formatSince, STALE_AFTER_MS, shouldAlertStale } from "./notices";
import { runSync, type Settings, type StatsQueue } from "./run";

const HOUR = 60 * 60 * 1000;
const NOW = new Date(2026, 10, 4, 12, 0).getTime();

const settings = (over: Partial<Settings> = {}): Settings => ({
  serverUrl: "https://mi-pc.example.ts.net/",
  token: "t".repeat(40),
  device: "android-test",
  lastStaleAlertAt: null,
  ...over,
});

/** Una sola notificación pendiente capturada hace `ageMs`. */
function queueWith(ageMs: number | null): StatsQueue & { sent: string[] } {
  const sent: string[] = [];
  const pending =
    ageMs === null
      ? []
      : [
          {
            localEventId: "00000000-0000-4000-8000-000000000001",
            capturedAt: NOW - ageMs,
            notification: JSON.stringify({
              id: 1,
              package: "com.example.bank",
              postedAt: NOW - ageMs,
              postedAtIso: "2026-11-03T10:00:00.000Z",
              otpDetected: false,
              title: "Pago",
              text: "Has pagado 1,00 €",
              bigText: null,
              subText: null,
              extras: {},
            }),
          },
        ];
  return {
    sent,
    getPending: () => pending.filter((p) => !sent.includes(p.localEventId)),
    markSent: (ids) => sent.push(...ids),
    markFailed: () => {},
    stats: () => {
      const left = pending.filter((p) => !sent.includes(p.localEventId));
      return {
        pending: left.length,
        oldestPendingCapturedAt: left[0]?.capturedAt ?? null,
        failed: 0,
      };
    },
  };
}

function harness(opts: {
  ageMs: number | null;
  settings?: Settings;
  offline?: boolean;
  denyAlerts?: boolean;
}) {
  const queue = queueWith(opts.ageMs);
  const alerts: number[] = [];
  const saved: number[] = [];
  const stored = opts.settings ?? settings();
  const fetchFake: typeof fetch = async (_url, init) => {
    if (opts.offline) throw new TypeError("Network request failed");
    const body = JSON.parse(String(init?.body)) as { events: Array<{ localEventId: string }> };
    return new Response(
      JSON.stringify({
        results: body.events.map((e) => ({ localEventId: e.localEventId, status: "CREATED" })),
      }),
      { status: 200 },
    );
  };
  const run = () =>
    runSync({
      settings: {
        load: async () => ({
          ...stored,
          lastStaleAlertAt: saved.at(-1) ?? stored.lastStaleAlertAt,
        }),
        saveLastStaleAlertAt: async (at) => {
          saved.push(at);
        },
      },
      queue,
      fetch: fetchFake,
      sleep: async () => {},
      now: () => NOW,
      notifyStale: async (n) => {
        if (opts.denyAlerts) return false;
        alerts.push(n);
        return true;
      },
    });
  return { queue, alerts, saved, run };
}

describe("runSync", () => {
  it("envía lo pendiente y no avisa de nada", async () => {
    const { queue, alerts, run } = harness({ ageMs: 5 * 60 * 1000 });
    const result = await run();
    expect(result.report).toMatchObject({ outcome: "DONE", sent: 1 });
    expect(queue.sent).toHaveLength(1);
    expect(alerts).toEqual([]);
  });

  it("sin dirección ni token no envía y lo dice", async () => {
    const { queue, run } = harness({
      ageMs: 1000,
      settings: settings({ serverUrl: "", token: "" }),
    });
    expect((await run()).report.outcome).toBe("NOT_CONFIGURED");
    expect(queue.sent).toEqual([]);
  });

  it("sin red y con lo más antiguo de hace más de 24 h → una notificación de Android", async () => {
    const { alerts, saved, run } = harness({ ageMs: 25 * HOUR, offline: true });
    const result = await run();
    expect(result.report.outcome).toBe("OFFLINE");
    expect(result.alerted).toBe(true);
    expect(alerts).toEqual([1]);
    expect(saved).toEqual([NOW]);
  });

  it("como mucho una al día: la segunda pasada no vuelve a avisar", async () => {
    const { alerts, run } = harness({ ageMs: 30 * HOUR, offline: true });
    await run();
    const second = await run();
    expect(second.alerted).toBe(false);
    expect(alerts).toHaveLength(1);
  });

  it("sin permiso para avisar no da el aviso por hecho: se reintenta en la siguiente pasada", async () => {
    const { saved, run } = harness({ ageMs: 30 * HOUR, offline: true, denyAlerts: true });
    const result = await run();
    expect(result.alerted).toBe(false);
    expect(saved).toEqual([]);
  });

  it("con 23 h sin enviar todavía no avisa", async () => {
    const { alerts, run } = harness({ ageMs: 23 * HOUR, offline: true });
    await run();
    expect(alerts).toEqual([]);
  });

  it("si lo viejo se envía bien, no avisa aunque llevara más de 24 h", async () => {
    const { alerts, run } = harness({ ageMs: 40 * HOUR });
    const result = await run();
    expect(result.report.sent).toBe(1);
    expect(alerts).toEqual([]);
  });
});

describe("shouldAlertStale", () => {
  const stats = (age: number | null, pending = age === null ? 0 : 1) => ({
    pending,
    oldestPendingCapturedAt: age === null ? null : NOW - age,
    failed: 0,
  });

  it("justo 24 h no, 24 h y un milisegundo sí", () => {
    expect(shouldAlertStale({ stats: stats(STALE_AFTER_MS), now: NOW, lastAlertAt: null })).toBe(
      false,
    );
    expect(
      shouldAlertStale({ stats: stats(STALE_AFTER_MS + 1), now: NOW, lastAlertAt: null }),
    ).toBe(true);
  });

  it("espera 24 h desde el último aviso", () => {
    const old = stats(48 * HOUR);
    expect(shouldAlertStale({ stats: old, now: NOW, lastAlertAt: NOW - 23 * HOUR })).toBe(false);
    expect(shouldAlertStale({ stats: old, now: NOW, lastAlertAt: NOW - 24 * HOUR })).toBe(true);
  });

  it("sin pendientes no avisa", () => {
    expect(shouldAlertStale({ stats: stats(null), now: NOW, lastAlertAt: null })).toBe(false);
  });
});

describe("computeNotices", () => {
  const base = {
    captureAvailable: true,
    captureGranted: true,
    stats: { pending: 0, oldestPendingCapturedAt: null, failed: 0 },
    configured: true,
    unauthorized: false,
    hiddenContentLast30Days: 0,
    now: NOW,
  };

  it("todo en orden → sin avisos", () => {
    expect(computeNotices(base)).toEqual([]);
  });

  it("pagos sin enviar desde la hora, en singular y plural", () => {
    const at = new Date(2026, 10, 4, 9, 5).getTime();
    const one = computeNotices({
      ...base,
      stats: { pending: 1, oldestPendingCapturedAt: at, failed: 0 },
    });
    expect(one).toEqual([
      { id: "UNSENT", level: "warning", text: "1 pago sin enviar desde 09:05." },
    ]);
    const many = computeNotices({
      ...base,
      stats: { pending: 3, oldestPendingCapturedAt: at, failed: 0 },
    });
    expect(many[0]?.text).toBe("3 pagos sin enviar desde 09:05.");
  });

  it("pasadas 24 h el aviso sube a error y lleva el día", () => {
    const at = new Date(2026, 10, 2, 9, 5).getTime();
    const [notice] = computeNotices({
      ...base,
      stats: { pending: 2, oldestPendingCapturedAt: at, failed: 0 },
    });
    expect(notice).toMatchObject({
      id: "STALE",
      level: "error",
      text: "2 pagos sin enviar desde 2/11 09:05.",
    });
  });

  it("captura apagada", () => {
    expect(computeNotices({ ...base, captureGranted: false }).map((n) => n.id)).toEqual([
      "CAPTURE_OFF",
    ]);
  });

  it("fuera de Android no se avisa de la captura", () => {
    expect(computeNotices({ ...base, captureAvailable: false, captureGranted: false })).toEqual([]);
  });

  it("BBVA oculta el contenido de N notificaciones", () => {
    const [notice] = computeNotices({ ...base, hiddenContentLast30Days: 4 });
    expect(notice?.id).toBe("HIDDEN_CONTENT");
    expect(notice?.text).toContain(
      "BBVA está ocultando el contenido de 4 notificaciones: cambia este ajuste",
    );
    const [one] = computeNotices({ ...base, hiddenContentLast30Days: 1 });
    expect(one?.text).toContain("de 1 notificación:");
  });

  it("sin haber podido consultar el servidor no se inventa el aviso de BBVA", () => {
    expect(computeNotices({ ...base, hiddenContentLast30Days: null })).toEqual([]);
  });

  it("sin configurar, o con el token rechazado, lo primero", () => {
    expect(computeNotices({ ...base, configured: false })[0]?.id).toBe("NOT_CONFIGURED");
    expect(computeNotices({ ...base, unauthorized: true })[0]?.id).toBe("UNAUTHORIZED");
    // Sin configurar manda sobre «token rechazado».
    expect(
      computeNotices({ ...base, configured: false, unauthorized: true }).map((n) => n.id),
    ).toEqual(["NOT_CONFIGURED"]);
  });

  it("lotes apartados por error", () => {
    const [notice] = computeNotices({
      ...base,
      stats: { pending: 0, oldestPendingCapturedAt: null, failed: 2 },
    });
    expect(notice).toMatchObject({ id: "FAILED", level: "error" });
  });
});

describe("formatSince", () => {
  it("hora si es de hoy y día + hora si no", () => {
    expect(formatSince(new Date(2026, 10, 4, 7, 3).getTime(), NOW)).toBe("07:03");
    expect(formatSince(new Date(2026, 9, 31, 23, 59).getTime(), NOW)).toBe("31/10 23:59");
  });
});

describe("normalizeBaseUrl y maskToken", () => {
  it("normaliza la dirección", () => {
    expect(normalizeBaseUrl(" https://pc.example.ts.net/ ")).toBe(
      "https://pc.example.ts.net",
    );
    expect(normalizeBaseUrl("pc.example.ts.net")).toBe(
      "https://pc.example.ts.net",
    );
    expect(normalizeBaseUrl("http://192.168.1.5:8787")).toBe("http://192.168.1.5:8787");
  });

  it("rechaza lo que no es una dirección", () => {
    expect(normalizeBaseUrl("")).toBeNull();
    expect(normalizeBaseUrl("ftp://host")).toBeNull();
    expect(normalizeBaseUrl("https://")).toBeNull();
    expect(normalizeBaseUrl("no es una url")).toBeNull();
  });

  it("enmascara el token", () => {
    expect(maskToken("abcdefghijklmnop")).toBe("abcd••••mnop");
    expect(maskToken("corto")).toBe("•••••");
  });
});

describe("testConnection", () => {
  const route =
    (handlers: Record<string, () => Response | Promise<Response>>): typeof fetch =>
    async (input) => {
      const path = new URL(String(input)).pathname;
      const handler = handlers[path];
      if (!handler) throw new TypeError("Network request failed");
      return handler();
    };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const deps = { baseUrl: "https://mi-pc.example.ts.net", token: "t".repeat(40) };

  it("health y estado bien → ok con el aviso de contenido oculto", async () => {
    const result = await testConnection({
      ...deps,
      fetch: route({
        "/health": () => json({ status: "ok" }),
        "/api/ingest/status": () => json({ devices: [], hiddenContentLast30Days: 3 }),
      }),
    });
    expect(result).toEqual({ ok: true, hiddenContentLast30Days: 3, devices: 0 });
  });

  it("dirección inválida", async () => {
    const result = await testConnection({ ...deps, baseUrl: "", fetch: route({}) });
    expect(result).toMatchObject({ ok: false, reason: "NO_ADDRESS" });
  });

  it("sin llegar al servidor", async () => {
    expect(await testConnection({ ...deps, fetch: route({}) })).toMatchObject({
      ok: false,
      reason: "UNREACHABLE",
    });
  });

  it("el servidor responde pero el token no vale", async () => {
    const result = await testConnection({
      ...deps,
      fetch: route({ "/health": () => json({}), "/api/ingest/status": () => json({}, 401) }),
    });
    expect(result).toMatchObject({ ok: false, reason: "UNAUTHORIZED" });
  });

  it("respuesta que no cumple el contrato, o health caído", async () => {
    const bad = await testConnection({
      ...deps,
      fetch: route({ "/health": () => json({}), "/api/ingest/status": () => json({ nada: 1 }) }),
    });
    expect(bad).toMatchObject({ ok: false, reason: "UNEXPECTED" });
    const down = await testConnection({
      ...deps,
      fetch: route({ "/health": () => json({}, 503) }),
    });
    expect(down).toMatchObject({ ok: false, reason: "UNEXPECTED" });
  });
});
