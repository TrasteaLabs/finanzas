/** Almacén de avisos (encargo 008, P2): claves únicas, estados, pasadas, resúmenes y ajustes. */
import { DEFAULT_ALERT_SETTINGS, type WeekFacts } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import {
  addNotification,
  alertsCreatedBetween,
  dismissAlert,
  existingAlerts,
  getAlert,
  getSettings,
  getWeek,
  hasRunOn,
  insertAlerts,
  lastRun,
  latestWeek,
  markNotified,
  markWeekNotified,
  notificationsOn,
  openAlerts,
  pendingImportant,
  recentAlerts,
  resolveAlerts,
  runOnOrBefore,
  saveRun,
  saveSettings,
  saveWeek,
  undismissAlert,
} from "./store";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const pace = (step: 125 | 150 = 125) => ({
  key: `ritmo:2026-11:${step}`,
  type: "PACE" as const,
  facts: {
    type: "PACE" as const,
    month: "2026-11",
    day: 15,
    currentCents: 100,
    baselineCents: 50,
    pct: 100,
    step,
    topCategory: null,
  },
});
const idle = {
  key: "parado:ahorro:2026-11-15",
  type: "IDLE_MONEY" as const,
  facts: {
    type: "IDLE_MONEY" as const,
    accountId: "ahorro",
    accountName: "Ahorro",
    days: 60,
    thresholdCents: 500000,
    minCents: 600000,
  },
};

describe("avisos", () => {
  it("la clave es única: insertar dos veces no duplica ni cuenta", () => {
    expect(insertAlerts(db, [pace(), idle], "2026-11-15", "t")).toBe(2);
    expect(insertAlerts(db, [pace()], "2026-11-16", "t")).toBe(0);
    expect(existingAlerts(db).map((a) => a.key)).toEqual([pace().key, idle.key]);
  });

  it("el nivel sale del tipo y los hechos vuelven validados", () => {
    insertAlerts(db, [pace(), idle], "2026-11-15", "t");
    const [a, b] = openAlerts(db);
    expect(a).toMatchObject({ level: "IMPORTANT", state: "OPEN", createdOn: "2026-11-15" });
    expect(b?.level).toBe("INFO");
    expect(getAlert(db, 99)).toBeUndefined();
  });

  it("resolver solo cierra lo abierto, y descartar y deshacer van y vuelven", () => {
    insertAlerts(db, [pace(), idle], "2026-11-15", "t");
    expect(resolveAlerts(db, [pace().key, "no-existe"], "t")).toBe(1);
    expect(resolveAlerts(db, [pace().key], "t")).toBe(0);
    const id = (existingAlerts(db).find((a) => a.key === idle.key) as { id: number }).id;
    expect(dismissAlert(db, id, "t")).toBe(true);
    expect(dismissAlert(db, id, "t")).toBe(false);
    expect(getAlert(db, id)?.state).toBe("DISMISSED");
    expect(undismissAlert(db, id)).toBe(true);
    expect(undismissAlert(db, id)).toBe(false);
    expect(getAlert(db, id)?.state).toBe("OPEN");
  });

  it("los resueltos y descartados recientes salen con el más nuevo primero", () => {
    insertAlerts(db, [pace(), idle], "2026-11-15", "t");
    resolveAlerts(db, [pace().key], "2026-11-16T09:00:00Z");
    const id = (existingAlerts(db).find((a) => a.key === idle.key) as { id: number }).id;
    dismissAlert(db, id, "2026-11-17T09:00:00Z");
    expect(recentAlerts(db, "2026-11-10").map((a) => a.state)).toEqual(["DISMISSED", "RESOLVED"]);
    expect(recentAlerts(db, "2026-11-17T10:00:00Z")).toEqual([]);
  });

  it("los pendientes de notificar son los importantes abiertos; notificar es idempotente", () => {
    insertAlerts(db, [pace(), idle], "2026-11-15", "t");
    const pending = pendingImportant(db);
    expect(pending.map((a) => a.key)).toEqual([pace().key]);
    const ids = pending.map((a) => a.id);
    expect(markNotified(db, ids, "t")).toEqual(ids);
    expect(markNotified(db, ids, "t")).toEqual([]);
    expect(pendingImportant(db)).toEqual([]);
  });

  it("cuenta los creados entre dos fechas y cuántos siguen abiertos", () => {
    insertAlerts(db, [pace()], "2026-11-10", "t");
    insertAlerts(db, [idle], "2026-11-12", "t");
    resolveAlerts(db, [pace().key], "t");
    expect(alertsCreatedBetween(db, "2026-11-09", "2026-11-15")).toEqual({ created: 2, open: 1 });
    expect(alertsCreatedBetween(db, "2026-11-11", "2026-11-15")).toEqual({ created: 1, open: 1 });
    expect(alertsCreatedBetween(db, "2026-10-01", "2026-10-31")).toEqual({ created: 0, open: 0 });
  });
});

describe("pasadas", () => {
  const run = (day: string, created = 1, resolved = 0, net = 100) => ({
    day,
    ranAt: `${day}T08:00:00.000Z`,
    created,
    resolved,
    snapshot: { netCents: net, loans: { h: 20 } },
  });

  it("guarda la pasada con su instantánea y la encuentra por día", () => {
    expect(lastRun(db)).toBeUndefined();
    expect(hasRunOn(db, "2026-11-15")).toBe(false);
    saveRun(db, run("2026-11-14", 1, 0, 100));
    saveRun(db, run("2026-11-15", 2, 1, 200));
    expect(hasRunOn(db, "2026-11-15")).toBe(true);
    expect(lastRun(db)?.snapshot).toEqual({ netCents: 200, loans: { h: 20 } });
    expect(runOnOrBefore(db, "2026-11-14")?.day).toBe("2026-11-14");
    expect(runOnOrBefore(db, "2026-11-13")).toBeUndefined();
  });

  it("una segunda pasada del mismo día suma sus recuentos y deja la última instantánea", () => {
    saveRun(db, run("2026-11-15", 2, 0, 100));
    saveRun(db, run("2026-11-15", 1, 3, 150));
    expect(lastRun(db)).toMatchObject({ created: 3, resolved: 3 });
    expect(lastRun(db)?.snapshot.netCents).toBe(150);
  });
});

describe("resumen semanal", () => {
  const facts = (weekStart: string): WeekFacts => ({
    weekStart,
    weekEnd: weekStart,
    spentCents: 100,
    avg4Cents: null,
    billsPaid: { count: 0, cents: 0 },
    billsComing: { count: 0, cents: 0 },
    alertsCreated: 0,
    alertsOpen: 0,
    netChangeCents: null,
    good: [],
  });

  it("guarda uno por semana, no lo pisa y lo marca como notificado una vez", () => {
    expect(saveWeek(db, facts("2026-11-09"), "t")).toBe(true);
    expect(saveWeek(db, facts("2026-11-09"), "t")).toBe(false);
    expect(getWeek(db, "2026-11-09")?.notified).toBe(false);
    expect(markWeekNotified(db, "2026-11-09", "t")).toBe(true);
    expect(markWeekNotified(db, "2026-11-09", "t")).toBe(false);
    expect(getWeek(db, "2026-11-09")?.notified).toBe(true);
    expect(getWeek(db, "2026-11-02")).toBeUndefined();
  });

  it("el más reciente desde una fecha", () => {
    saveWeek(db, facts("2026-11-02"), "t");
    saveWeek(db, facts("2026-11-09"), "t");
    expect(latestWeek(db, "2026-11-01")?.weekStart).toBe("2026-11-09");
    expect(latestWeek(db, "2026-11-10")).toBeUndefined();
  });
});

describe("notificaciones y ajustes", () => {
  it("cuenta las de cada día y clase", () => {
    addNotification(db, "2026-11-15", "ALERTS", "t", [1]);
    addNotification(db, "2026-11-15", "WEEK", "t", []);
    expect(notificationsOn(db, "2026-11-15", "ALERTS")).toBe(1);
    expect(notificationsOn(db, "2026-11-16", "ALERTS")).toBe(0);
  });

  it("sin nada guardado valen los de por defecto; lo guardado se lee; lo que ya no valida, vuelve a los de por defecto", () => {
    expect(getSettings(db)).toEqual(DEFAULT_ALERT_SETTINGS);
    const mine = { ...DEFAULT_ALERT_SETTINGS, maxPerDay: 3 };
    saveSettings(db, mine, "t");
    saveSettings(db, mine, "t2");
    expect(getSettings(db)).toEqual(mine);
    db.prepare("UPDATE alert_settings SET json = ?").run(JSON.stringify({ maxPerDay: 99 }));
    expect(getSettings(db)).toEqual(DEFAULT_ALERT_SETTINGS);
  });
});
