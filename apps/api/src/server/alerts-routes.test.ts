/** Rutas de avisos (encargo 008, P2): contratos, errores y la secuencia de la notificación con reloj fijo. */
import {
  AlertSettings,
  AlertsResponse,
  AlertView,
  DEFAULT_ALERT_SETTINGS,
  DryRunResult,
  NotificationResponse,
  RecomputeResult,
  WeekSummary,
} from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { insertAlerts } from "../alerts/store";
import { at, ledgerCounts, openAlertsDb } from "../alerts/test-support";
import type { Db } from "../db/db";
import { apiClient } from "./test-support";

let db: Db;
let clock = at("2026-11-15", "12:00");
let api: ReturnType<typeof apiClient>;

beforeEach(() => {
  ({ db } = openAlertsDb());
  clock = at("2026-11-15", "12:00");
  api = apiClient(db, undefined, () => clock);
});
afterEach(() => db.close());

/** `POST /api/alerts/notified` (204 no trae cuerpo): solo el código. */
const notified = async (body: unknown) =>
  (
    await api.app.request("/api/alerts/notified", {
      method: "POST",
      headers: { authorization: `Bearer ${"k".repeat(40)}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  ).status;

describe("GET /api/alerts y recalcular", () => {
  it("sin ninguna pasada, vacío y sin hora de la última", async () => {
    const { status, body } = await api.get("/api/alerts");
    expect(status).toBe(200);
    expect(AlertsResponse.parse(body)).toEqual({
      open: [],
      recent: [],
      importantCount: 0,
      lastRunAt: null,
      allOff: false,
    });
  });

  it("recalcular crea los avisos, los importantes primero, y no toca el libro", async () => {
    const before = ledgerCounts(db);
    const run = await api.post("/api/alerts/recompute");
    expect(run.status).toBe(200);
    expect(RecomputeResult.parse(run.body)).toMatchObject({ day: "2026-11-15" });
    const { body } = await api.get("/api/alerts");
    const list = AlertsResponse.parse(body);
    expect(list.open.length).toBeGreaterThan(0);
    expect(list.importantCount).toBe(list.open.filter((a) => a.level === "IMPORTANT").length);
    const levels = list.open.map((a) => a.level);
    expect(levels).toEqual([...levels].sort((a, b) => (a === b ? 0 : a === "IMPORTANT" ? -1 : 1)));
    expect(list.lastRunAt).toBe("2026-11-15T11:00:00.000Z");
    expect(ledgerCounts(db)).toEqual(before);
  });

  it("el panel trae `alerts` solo después de una pasada", async () => {
    const empty = (await api.get<{ alerts?: unknown }>("/api/panel")).body;
    expect(empty.alerts).toBeUndefined();
    await api.post("/api/alerts/recompute");
    const panel = (await api.get<{ alerts?: { top: unknown[]; openCount: number } }>("/api/panel"))
      .body;
    expect(panel.alerts?.top.length).toBeLessThanOrEqual(3);
    expect(panel.alerts?.openCount).toBeGreaterThan(0);
  });
});

describe("Entendido y Deshacer", () => {
  const firstOpen = async () => {
    await api.post("/api/alerts/recompute");
    const list = AlertsResponse.parse((await api.get("/api/alerts")).body);
    return list.open[0] as AlertView;
  };

  it("descartar, repetir (no cambia nada) y deshacer", async () => {
    const alert = await firstOpen();
    const dismissed = await api.post(`/api/alerts/${alert.id}/dismiss`);
    expect(AlertView.parse(dismissed.body).state).toBe("DISMISSED");
    expect((await api.post<AlertView>(`/api/alerts/${alert.id}/dismiss`)).body.state).toBe(
      "DISMISSED",
    );
    const list = AlertsResponse.parse((await api.get("/api/alerts")).body);
    expect(list.open.find((a) => a.id === alert.id)).toBeUndefined();
    expect(list.recent.find((a) => a.id === alert.id)?.state).toBe("DISMISSED");
    const undone = await api.post(`/api/alerts/${alert.id}/undismiss`);
    expect(AlertView.parse(undone.body).state).toBe("OPEN");
  });

  it("404 si no existe y 409 al deshacer algo resuelto", async () => {
    const alert = await firstOpen();
    expect((await api.post("/api/alerts/9999/dismiss")).status).toBe(404);
    expect((await api.post("/api/alerts/abc/undismiss")).status).toBe(404);
    db.prepare("UPDATE alerts SET state = 'RESOLVED' WHERE id = ?").run(alert.id);
    expect((await api.post(`/api/alerts/${alert.id}/undismiss`)).status).toBe(409);
  });
});

describe("ajustes", () => {
  it("sin guardar, los de por defecto; se guardan y se leen", async () => {
    expect(AlertSettings.parse((await api.get("/api/alerts/settings")).body)).toEqual(
      DEFAULT_ALERT_SETTINGS,
    );
    const mine = { ...DEFAULT_ALERT_SETTINGS, maxPerDay: 2 };
    const saved = await api.app.request("/api/alerts/settings", {
      method: "PUT",
      headers: { authorization: `Bearer ${"k".repeat(40)}`, "content-type": "application/json" },
      body: JSON.stringify(mine),
    });
    expect(saved.status).toBe(200);
    expect((await api.get<{ maxPerDay: number }>("/api/alerts/settings")).body.maxPerDay).toBe(2);
  });

  const put = (body: string) =>
    api.app.request("/api/alerts/settings", {
      method: "PUT",
      headers: { authorization: `Bearer ${"k".repeat(40)}`, "content-type": "application/json" },
      body,
    });

  it("400 con un mensaje por campo cuando no valida", async () => {
    const bad = {
      ...DEFAULT_ALERT_SETTINGS,
      window: { from: "21:00", to: "09:00" },
      maxPerDay: 9,
    };
    const res = await put(JSON.stringify(bad));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; fields: Record<string, string> };
    expect(Object.keys(body.fields)).toEqual(expect.arrayContaining(["maxPerDay", "window.to"]));
    expect(body.fields["window.to"]).toMatch(/ventana/i);
    expect(body.error).toMatch(/^Petición no válida/);
  });

  it("400 si el cuerpo no es JSON", async () => {
    expect((await put("{no")).status).toBe(400);
  });
});

describe("resumen de la semana", () => {
  it("sin resumen, null; el lunes tras recalcular, el de la semana anterior", async () => {
    expect((await api.get("/api/alerts/week")).body).toBeNull();
    clock = at("2026-11-16", "09:05");
    await api.post("/api/alerts/recompute");
    const week = WeekSummary.parse((await api.get("/api/alerts/week")).body);
    expect(week.weekStart).toBe("2026-11-09");
  });
});

describe("la notificación (H11), con reloj fijo", () => {
  it("22:30 nada; 09:05 los importantes agrupados; notificado, 09:10 nada; al día siguiente con uno nuevo, sí; el lunes, el resumen", async () => {
    // Tras el cierre de noviembre, ya hay recibos que no llegaron.
    clock = at("2026-12-02", "22:30");
    await api.post("/api/alerts/recompute");
    expect(NotificationResponse.parse((await api.get("/api/alerts/notification")).body)).toEqual({
      alerts: null,
      week: null,
    });

    clock = at("2026-12-03", "09:05");
    const first = NotificationResponse.parse((await api.get("/api/alerts/notification")).body);
    expect(first.alerts?.length).toBeGreaterThanOrEqual(2);
    expect(first.alerts?.every((a) => a.level === "IMPORTANT")).toBe(true);

    const confirmed = await notified({
      alertIds: (first.alerts ?? []).map((a) => a.id),
    });
    expect(confirmed).toBe(204);
    // Un aviso nuevo a las 09:10 del mismo día: ya se dio la del día (máximo 1), no suena otra.
    insertAlerts(
      db,
      [
        {
          key: "retraso:tarde:2026-12-03",
          type: "BILL_LATE",
          facts: {
            type: "BILL_LATE",
            billId: "tarde",
            billName: "Recibo tarde",
            dueOn: "2026-12-03",
            expectedCents: 1000,
          },
        },
      ],
      "2026-12-03",
      at("2026-12-03", "09:10"),
    );
    clock = at("2026-12-03", "09:10");
    expect(
      (await api.get<NotificationResponse>("/api/alerts/notification")).body.alerts,
    ).toBeNull();

    clock = at("2026-12-04", "09:05");
    insertAlerts(
      db,
      [
        {
          key: "retraso:nuevo:2026-12-04",
          type: "BILL_LATE",
          facts: {
            type: "BILL_LATE",
            billId: "nuevo",
            billName: "Recibo nuevo",
            dueOn: "2026-12-04",
            expectedCents: 1000,
          },
        },
      ],
      "2026-12-04",
      clock,
    );
    const next = NotificationResponse.parse((await api.get("/api/alerts/notification")).body);
    expect(next.alerts?.map((a) => a.key)).toEqual([
      "retraso:tarde:2026-12-03",
      "retraso:nuevo:2026-12-04",
    ]);
    await notified({ alertIds: (next.alerts ?? []).map((a) => a.id) });

    // El lunes 7 de diciembre a las 09:05 sale el resumen de la semana del 30 de noviembre.
    clock = at("2026-12-07", "09:05");
    await api.post("/api/alerts/recompute");
    const monday = NotificationResponse.parse((await api.get("/api/alerts/notification")).body);
    expect(monday.week?.weekStart).toBe("2026-11-30");
    const done = await notified({ alertIds: [], weekStart: "2026-11-30" });
    expect(done).toBe(204);
    expect((await api.get<NotificationResponse>("/api/alerts/notification")).body.week).toBeNull();
  });

  it("notified con un resumen que no existe es 404 y con un cuerpo malo, 400", async () => {
    expect(await notified({ alertIds: [], weekStart: "2020-01-06" })).toBe(404);
    expect(await notified({ alertIds: "x" })).toBe(400);
  });
});

describe("el ensayo", () => {
  it("GET /api/alerts/dry-run?months=2 da recuentos y no cambia la base", async () => {
    const before = ledgerCounts(db);
    const { status, body } = await api.get("/api/alerts/dry-run?months=2");
    expect(status).toBe(200);
    const result = DryRunResult.parse(body);
    expect(result.months).toHaveLength(2);
    expect(JSON.stringify(result)).not.toMatch(/Recibo|MOVITEL|LUZ/i);
    expect(ledgerCounts(db)).toEqual(before);
    expect(db.prepare("SELECT COUNT(*) AS n FROM alerts").get()).toEqual({ n: 0 });
  });

  it("GET /api/alerts/dry-run?cap=suggested usa el techo sugerido y no cambia la base", async () => {
    const before = ledgerCounts(db);
    const { status, body } = await api.get("/api/alerts/dry-run?months=12&cap=suggested");
    expect(status).toBe(200);
    expect(DryRunResult.parse(body).byType.SPEND_CAP).toBeGreaterThanOrEqual(1);
    expect(ledgerCounts(db)).toEqual(before);
    expect((await api.get("/api/alerts/dry-run?cap=otro")).status).toBe(400);
  });

  it("con meses fuera de 1 a 12, 400", async () => {
    expect((await api.get("/api/alerts/dry-run?months=13")).status).toBe(400);
    expect((await api.get("/api/alerts/dry-run?months=0")).status).toBe(400);
  });
});
