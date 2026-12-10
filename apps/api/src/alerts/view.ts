/**
 * Lo que la API enseña de los avisos (encargo 008, P2): la lista (`GET /api/alerts`) y el trozo del
 * panel de Inicio (`PanelResponse.alerts`). Solo lectura.
 */
import { addDays, sortAlerts, TOP_ALERTS } from "@finanzas/ledger-engine";
import type { AlertSettings, AlertsResponse, PanelAlerts } from "@finanzas/schema";
import { madridClock } from "../bank/schedule";
import type { Db } from "../db/db";
import { getSettings, lastRun, latestWeek, openAlerts, recentAlerts } from "./store";

/** Todos los tipos apagados (el resumen cuenta aparte). */
export function allOff(settings: AlertSettings): boolean {
  const { WEEKLY, ...types } = settings.enabled;
  return WEEKLY === false && Object.values(types).every((on) => !on);
}

export function alertsResponse(db: Db, now: string): AlertsResponse {
  const today = madridClock(Date.parse(now)).date;
  const open = openAlerts(db).sort(sortAlerts);
  const run = lastRun(db);
  return {
    open,
    recent: recentAlerts(db, addDays(today, -7)),
    importantCount: open.filter((a) => a.level === "IMPORTANT").length,
    lastRunAt: run ? new Date(run.ranAt).toISOString() : null,
    allOff: allOff(getSettings(db)),
  };
}

/** `null` mientras no haya habido ninguna pasada: el panel no trae `alerts` y todo sigue igual. */
export function panelAlerts(db: Db, now: string): PanelAlerts | null {
  const run = lastRun(db);
  if (run === undefined) return null;
  const today = madridClock(Date.parse(now)).date;
  const open = openAlerts(db).sort(sortAlerts);
  return {
    top: open.slice(0, TOP_ALERTS),
    openCount: open.length,
    importantCount: open.filter((a) => a.level === "IMPORTANT").length,
    lastRunAt: new Date(run.ranAt).toISOString(),
    allOff: allOff(getSettings(db)),
    week: latestWeek(db, addDays(today, -13)) ?? null,
  };
}
