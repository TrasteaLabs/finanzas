/** Qué notificar y confirmarlo (encargo 008, P2; H11) con la hora de Madrid fija. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { confirmNotified, notificationFor } from "./notify";
import { getSettings, insertAlerts, saveSettings, saveWeek } from "./store";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const late = (id: string) => ({
  key: `retraso:${id}:2026-11-10`,
  type: "BILL_LATE" as const,
  facts: {
    type: "BILL_LATE" as const,
    billId: id,
    billName: `Recibo ${id}`,
    dueOn: "2026-11-10",
    expectedCents: 1000,
  },
});
const idle = {
  key: "parado:a:2026-11-10",
  type: "IDLE_MONEY" as const,
  facts: {
    type: "IDLE_MONEY" as const,
    accountId: "a",
    accountName: "A",
    days: 60,
    thresholdCents: 1,
    minCents: 2,
  },
};
const week = (weekStart: string) => ({
  weekStart,
  weekEnd: weekStart,
  spentCents: 1,
  avg4Cents: null,
  billsPaid: { count: 0, cents: 0 },
  billsComing: { count: 0, cents: 0 },
  alertsCreated: 0,
  alertsOpen: 0,
  netChangeCents: null,
  good: [],
});

// Martes 17 de noviembre de 2026, en Madrid (UTC+1).
const TUE_2230 = "2026-11-17T21:30:00.000Z";
const TUE_0905 = "2026-11-17T08:05:00.000Z";
const TUE_0910 = "2026-11-17T08:10:00.000Z";
const WED_0905 = "2026-11-18T08:05:00.000Z";
const MON_0905 = "2026-11-23T08:05:00.000Z";

describe("la secuencia de la notificación", () => {
  it("22:30 nada; 09:05 los importantes agrupados; confirmada, 09:10 nada; otro día con uno nuevo, sí", () => {
    insertAlerts(db, [late("a"), late("b"), idle], "2026-11-16", "t");
    expect(notificationFor(db, TUE_2230)).toEqual({ alerts: null, week: null });

    const first = notificationFor(db, TUE_0905);
    expect(first.alerts?.map((a) => a.key)).toEqual([late("a").key, late("b").key]);
    expect(first.week).toBeNull();

    confirmNotified(db, TUE_0905, { alertIds: (first.alerts ?? []).map((a) => a.id) });
    expect(notificationFor(db, TUE_0910)).toEqual({ alerts: null, week: null });

    // Al día siguiente sin nada nuevo, nada; con un aviso nuevo, otra vez.
    expect(notificationFor(db, WED_0905).alerts).toBeNull();
    insertAlerts(db, [late("c")], "2026-11-18", "t");
    expect(notificationFor(db, WED_0905).alerts?.map((a) => a.key)).toEqual([late("c").key]);
  });

  it("confirmar dos veces lo mismo no suma otra notificación (idempotente)", () => {
    insertAlerts(db, [late("a")], "2026-11-16", "t");
    const ids = (notificationFor(db, TUE_0905).alerts ?? []).map((a) => a.id);
    confirmNotified(db, TUE_0905, { alertIds: ids });
    confirmNotified(db, TUE_0905, { alertIds: ids });
    expect(db.prepare("SELECT COUNT(*) AS n FROM alert_notifications").get()).toEqual({ n: 1 });
  });

  it("con otro máximo y otra ventana, manda lo de los ajustes", () => {
    insertAlerts(db, [late("a")], "2026-11-16", "t");
    saveSettings(
      db,
      {
        ...getSettings(db),
        maxPerDay: 2,
        window: { from: "10:00", to: "20:00" },
        weekly: { weekday: 1, from: "10:00" },
      },
      "t",
    );
    expect(notificationFor(db, TUE_0905).alerts).toBeNull();
    expect(notificationFor(db, "2026-11-17T09:05:00.000Z").alerts).toHaveLength(1);
  });

  it("el resumen sale el lunes a las 09:05, una vez, y confirmar lo apunta", () => {
    saveWeek(db, week("2026-11-16"), "t");
    expect(notificationFor(db, TUE_2230).week).toBeNull();
    const monday = notificationFor(db, MON_0905);
    expect(monday.alerts).toBeNull();
    expect(monday.week?.weekStart).toBe("2026-11-16");
    confirmNotified(db, MON_0905, { alertIds: [], weekStart: "2026-11-16" });
    confirmNotified(db, MON_0905, { alertIds: [], weekStart: "2026-11-16" });
    expect(notificationFor(db, MON_0905).week).toBeNull();
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM alert_notifications WHERE kind = 'WEEK'").get(),
    ).toEqual({ n: 1 });
  });

  it("fuera de Tailscale varios días: al volver sale una con todo lo pendiente", () => {
    insertAlerts(db, [late("a")], "2026-11-10", "t");
    insertAlerts(db, [late("b")], "2026-11-13", "t");
    expect(notificationFor(db, WED_0905).alerts).toHaveLength(2);
  });
});
