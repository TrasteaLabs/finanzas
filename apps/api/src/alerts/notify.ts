/**
 * Qué notificar ahora y confirmar que se notificó (encargo 008, P2; H11). El servidor decide la
 * ventana, el máximo al día y el agrupado (`notificationPlan`); el móvil solo enseña y confirma.
 */
import { addDays, notificationPlan } from "@finanzas/ledger-engine";
import type { NotificationResponse, NotifiedBody } from "@finanzas/schema";
import { madridClock } from "../bank/schedule";
import { type Db, inTransaction } from "../db/db";
import {
  addNotification,
  getSettings,
  latestWeek,
  markNotified,
  markWeekNotified,
  notificationsOn,
  pendingImportant,
} from "./store";

export function notificationFor(db: Db, now: string): NotificationResponse {
  const clock = madridClock(Date.parse(now));
  const pending = pendingImportant(db);
  const week = latestWeek(db, addDays(clock.date, -13));
  const plan = notificationPlan({
    local: clock,
    settings: getSettings(db),
    pending,
    sentToday: notificationsOn(db, clock.date, "ALERTS"),
    week: week ? { weekStart: week.weekStart, notified: week.notified } : null,
  });
  const ids = new Set(plan.alerts ?? []);
  return {
    alerts: plan.alerts === null ? null : pending.filter((a) => ids.has(a.id)),
    week: plan.week !== null && week?.weekStart === plan.week ? week : null,
  };
}

/** Apunta lo que se notificó. Idempotente: lo ya confirmado no suma otra notificación. */
export function confirmNotified(db: Db, now: string, body: NotifiedBody): void {
  const day = madridClock(Date.parse(now)).date;
  inTransaction(db, () => {
    const done = markNotified(db, body.alertIds, now);
    if (done.length > 0) addNotification(db, day, "ALERTS", now, done);
    if (body.weekStart !== undefined && markWeekNotified(db, body.weekStart, now)) {
      addNotification(db, day, "WEEK", now, []);
    }
  });
}
