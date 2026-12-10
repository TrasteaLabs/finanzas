/**
 * El ensayo de 12 meses (encargo 008, P2; H15): recorre cada día como si el móvil preguntara a la
 * hora de apertura de la ventana, con los avisos en memoria. No escribe nada en la base y solo
 * devuelve recuentos (ni importes ni nombres). Los hitos no entran: el neto de un día pasado,
 * con valoraciones de hoy, no es fiable.
 */
import { addDays, type ExistingAlert, notificationPlan, planRun } from "@finanzas/ledger-engine";
import { shiftMonth } from "@finanzas/panel";
import { ALERT_LEVEL, type AlertType, type DryRunResult } from "@finanzas/schema";
import type { Db } from "../db/db";
import { ALERT_SUPPRESS, checksFor } from "./compute";
import { loadCache, readInputs } from "./inputs";
import { getSettings } from "./store";

const TYPES: AlertType[] = [
  "PACE",
  "BILL_LATE",
  "BILL_UP",
  "PAYDAY_SHORT",
  "SAVINGS_RATE",
  "IDLE_MONEY",
  "MILESTONE",
  "SPEND_CAP",
  "GOALS_OVERUSED",
];

const zero = (): Record<AlertType, number> =>
  Object.fromEntries(TYPES.map((t) => [t, 0])) as Record<AlertType, number>;

const weekdayOf = (date: string) => {
  const d = new Date(`${date}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
};

type Sim = ExistingAlert & { id: number; notified: boolean };

export function dryRun(
  db: Db,
  today: string,
  months = 12,
  options: { suggestedCap?: boolean } = {},
): DryRunResult {
  const settings = getSettings(db);
  const cache = loadCache(db);
  const first = shiftMonth(today.slice(0, 7), -(months - 1));
  const existing: Sim[] = [];
  const perMonth = new Map<string, { notifications: number; byType: Record<AlertType, number> }>();
  for (let m = first; m <= today.slice(0, 7); m = shiftMonth(m, 1)) {
    perMonth.set(m, { notifications: 0, byType: zero() });
  }
  const total = zero();
  let nextId = 1;
  let sentToday = 0;

  for (let day = `${first}-01`; day <= today; day = addDays(day, 1)) {
    sentToday = 0;
    const inputs = readInputs(
      db,
      day,
      { idleDays: settings.idle.days },
      { asOf: true, cache, ...(options.suggestedCap ? { suggestedCap: true } : {}) },
    );
    const plan = planRun({
      checks: checksFor(inputs, settings, existing, null),
      existing,
      enabled: settings.enabled,
      today: day,
      suppress: ALERT_SUPPRESS,
    });
    const bucket = perMonth.get(day.slice(0, 7)) as {
      notifications: number;
      byType: Record<AlertType, number>;
    };
    for (const c of plan.create) {
      existing.push({
        id: nextId++,
        key: c.key,
        type: c.type,
        state: "OPEN",
        createdOn: day,
        notified: false,
      });
      bucket.byType[c.type] += 1;
      total[c.type] += 1;
    }
    for (const key of plan.resolve) {
      const e = existing.find((x) => x.key === key);
      if (e) e.state = "RESOLVED";
    }

    const pending = existing.filter(
      (e) => e.state === "OPEN" && ALERT_LEVEL[e.type] === "IMPORTANT" && !e.notified,
    );
    const ask = notificationPlan({
      local: { date: day, time: settings.window.from, weekday: weekdayOf(day) },
      settings,
      pending,
      sentToday,
      week: null,
    });
    if (ask.alerts !== null) {
      bucket.notifications += 1;
      sentToday += 1;
      for (const id of ask.alerts) {
        const e = existing.find((x) => x.id === id);
        if (e) e.notified = true;
      }
    }
  }

  const list = [...perMonth.entries()].map(([month, v]) => ({ month, ...v }));
  const sum = list.reduce((n, m) => n + m.notifications, 0);
  return {
    months: list,
    avgNotifications: list.length === 0 ? 0 : sum / list.length,
    byType: total,
    skipped: ["MILESTONE", "GOALS_OVERUSED"],
  };
}
