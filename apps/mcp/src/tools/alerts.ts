/**
 * `list_alerts` (encargo 009, P3, H1): los avisos abiertos y el resumen de la última semana, con las
 * mismas frases que enseñan la web y el móvil (`@finanzas/panel`). Solo lee: descartar un aviso es
 * cosa del usuario, desde la web o el móvil.
 */

import { alertText, weekLines } from "@finanzas/panel";
import { AlertsResponse, WeekSummary } from "@finanzas/schema";
import { z } from "zod";
import { ApiError } from "../api-client";
import type { ToolSpec } from "./spec";

export const NO_ALERTS_YET = "Aún no hay avisos en el servidor.";
export const NO_OPEN_ALERTS = "No hay avisos abiertos.";

async function orNull<T>(promise: Promise<T>): Promise<T | null> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export const alertTools: readonly ToolSpec[] = [
  {
    name: "list_alerts",
    title: "Avisos",
    description:
      "Los avisos abiertos (importantes primero, con su frase y fecha) y el resumen de la última semana si lo hay. Solo lee: no descarta nada.",
    input: z.strictObject({}),
    readOnly: true,
    run: async (api) => {
      const alerts = await orNull(api.get("/api/alerts", AlertsResponse));
      if (alerts === null) return NO_ALERTS_YET;
      const week = await orNull(api.get("/api/alerts/week", WeekSummary.nullable()));
      const open = alerts.open.map((a) => {
        const text = alertText(a);
        return {
          level: a.level,
          type: a.type,
          createdOn: a.createdOn,
          title: text.title,
          detail: text.detail,
        };
      });
      const weekBlock =
        week === null || week === undefined
          ? null
          : {
              weekStart: week.facts.weekStart,
              weekEnd: week.facts.weekEnd,
              lines: weekLines(week.facts),
            };
      if (open.length === 0 && weekBlock === null) return NO_OPEN_ALERTS;
      return open.length === 0
        ? { note: NO_OPEN_ALERTS, week: weekBlock }
        : { open, week: weekBlock };
    },
  },
];
