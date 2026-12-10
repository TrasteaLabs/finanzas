/**
 * Los ajustes de la app (encargo 010): una sola fila en `app_settings` (V17). Sin fila, o con una
 * fila que ya no valida, valen los de por defecto (`DEFAULT_APP_SETTINGS`: el mes empieza el día 1).
 */
import {
  AppSettings,
  type AppSettingsPut,
  DEFAULT_APP_SETTINGS,
  type StartSettings,
} from "@finanzas/schema";
import { invalid } from "../books/errors";
import type { Db } from "../db/db";
import { ownAccounts } from "../panel/history";

export function getAppSettings(db: Db): AppSettings {
  const r = db.prepare("SELECT json FROM app_settings WHERE id = 1").get() as unknown as
    | { json: string }
    | undefined;
  if (!r) return DEFAULT_APP_SETTINGS;
  const parsed = AppSettings.safeParse(JSON.parse(r.json));
  return parsed.success ? parsed.data : DEFAULT_APP_SETTINGS;
}

/** Guarda solo lo que trae `patch`; lo demás se queda como estaba. Devuelve los ajustes nuevos. */
export function putAppSettings(db: Db, patch: AppSettingsPut, now: string): AppSettings {
  const next = AppSettings.parse({ ...getAppSettings(db), ...patch });
  if (
    next.sharedAccountId !== null &&
    !ownAccounts(db).some((a) => a.id === next.sharedAccountId && a.type === "ASSET")
  ) {
    throw invalid("La cuenta común tiene que ser una de tus cuentas.");
  }
  if (next.spendCap.on && (next.spendCap.cents === null || next.spendCap.cents <= 0)) {
    throw invalid("El techo de gasto tiene que ser mayor que 0.");
  }
  writeSettings(db, next, now);
  return next;
}

/** Guarda cómo se empezó (encargo 018); lo demás se queda como estaba. */
export function saveStart(db: Db, start: StartSettings | null, now: string): AppSettings {
  const next = AppSettings.parse({ ...getAppSettings(db), start });
  writeSettings(db, next, now);
  return next;
}

function writeSettings(db: Db, next: AppSettings, now: string): void {
  db.prepare(
    `INSERT INTO app_settings (id, json, updated_at) VALUES (1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(next), now);
}
