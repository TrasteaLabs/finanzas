/**
 * Lectura y escritura de los avisos, sus pasadas, los resúmenes semanales, las notificaciones dadas
 * y los ajustes (encargo 008, P2). Solo SQL: las reglas viven en `@finanzas/ledger-engine`
 * (`alerts.ts`) y nada de esto toca `journal_entries` ni `splits` (un aviso no es un asiento).
 */
import type { Candidate, ExistingAlert, Snapshot } from "@finanzas/ledger-engine";
import {
  ALERT_LEVEL,
  AlertFacts,
  type AlertSettings,
  AlertSettings as AlertSettingsSchema,
  type AlertState,
  type AlertType,
  type AlertView,
  DEFAULT_ALERT_SETTINGS,
  WeekFacts,
  type WeekSummary,
} from "@finanzas/schema";
import type { Db } from "../db/db";

interface AlertRow {
  id: number;
  key: string;
  type: AlertType;
  level: "IMPORTANT" | "INFO";
  state: AlertState;
  facts_json: string;
  created_on: string;
  notified_at: string | null;
}

const COLUMNS = "id, key, type, level, state, facts_json, created_on, notified_at";

function toView(r: AlertRow): AlertView {
  return {
    id: r.id,
    key: r.key,
    type: r.type,
    level: r.level,
    state: r.state,
    createdOn: r.created_on,
    facts: AlertFacts.parse(JSON.parse(r.facts_json)),
  };
}

/** Todos los avisos guardados, en cualquier estado, para decidir qué crear y qué resolver. */
export function existingAlerts(db: Db): Array<ExistingAlert & { id: number }> {
  const rows = db
    .prepare("SELECT id, key, type, state, created_on FROM alerts ORDER BY id")
    .all() as unknown as Array<{
    id: number;
    key: string;
    type: AlertType;
    state: AlertState;
    created_on: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    key: r.key,
    type: r.type,
    state: r.state,
    createdOn: r.created_on,
  }));
}

/** Crea los avisos nuevos. La clave es única: si ya existe, no hace nada y no cuenta. */
export function insertAlerts(
  db: Db,
  candidates: readonly Candidate[],
  day: string,
  at: string,
): number {
  const stmt = db.prepare(
    `INSERT INTO alerts (key, type, level, state, facts_json, created_on, created_at)
     VALUES (?, ?, ?, 'OPEN', ?, ?, ?) ON CONFLICT (key) DO NOTHING`,
  );
  let created = 0;
  for (const c of candidates) {
    created += Number(
      stmt.run(c.key, c.type, ALERT_LEVEL[c.type], JSON.stringify(c.facts), day, at).changes,
    );
  }
  return created;
}

/** Pasa a «resuelto» los avisos abiertos con esas claves. */
export function resolveAlerts(db: Db, keys: readonly string[], at: string): number {
  const stmt = db.prepare(
    "UPDATE alerts SET state = 'RESOLVED', resolved_at = ? WHERE key = ? AND state = 'OPEN'",
  );
  let n = 0;
  for (const k of keys) n += Number(stmt.run(at, k).changes);
  return n;
}

export function getAlert(db: Db, id: number): AlertView | undefined {
  const row = db.prepare(`SELECT ${COLUMNS} FROM alerts WHERE id = ?`).get(id) as unknown as
    | AlertRow
    | undefined;
  return row && toView(row);
}

/** «Entendido»: solo un aviso abierto pasa a descartado. Devuelve `false` si no estaba abierto. */
export function dismissAlert(db: Db, id: number, at: string): boolean {
  return (
    Number(
      db
        .prepare(
          "UPDATE alerts SET state = 'DISMISSED', dismissed_at = ? WHERE id = ? AND state = 'OPEN'",
        )
        .run(at, id).changes,
    ) > 0
  );
}

/** «Deshacer»: un aviso descartado vuelve a estar abierto. */
export function undismissAlert(db: Db, id: number): boolean {
  return (
    Number(
      db
        .prepare(
          "UPDATE alerts SET state = 'OPEN', dismissed_at = NULL WHERE id = ? AND state = 'DISMISSED'",
        )
        .run(id).changes,
    ) > 0
  );
}

export function openAlerts(db: Db): AlertView[] {
  return (
    db.prepare(`SELECT ${COLUMNS} FROM alerts WHERE state = 'OPEN'`).all() as unknown as AlertRow[]
  ).map(toView);
}

/** Resueltos y descartados desde `since` (`YYYY-MM-DD HH...` ISO), para «Resueltos esta semana». */
export function recentAlerts(db: Db, since: string): AlertView[] {
  return (
    db
      .prepare(
        `SELECT ${COLUMNS} FROM alerts
          WHERE state IN ('RESOLVED', 'DISMISSED') AND COALESCE(resolved_at, dismissed_at) >= ?
          ORDER BY COALESCE(resolved_at, dismissed_at) DESC, id DESC`,
      )
      .all(since) as unknown as AlertRow[]
  ).map(toView);
}

/** Los importantes abiertos y aún sin notificar. */
export function pendingImportant(db: Db): AlertView[] {
  return (
    db
      .prepare(
        `SELECT ${COLUMNS} FROM alerts
          WHERE state = 'OPEN' AND level = 'IMPORTANT' AND notified_at IS NULL ORDER BY id`,
      )
      .all() as unknown as AlertRow[]
  ).map(toView);
}

export function markNotified(db: Db, ids: readonly number[], at: string): number[] {
  const stmt = db.prepare(
    "UPDATE alerts SET notified_at = ? WHERE id = ? AND notified_at IS NULL AND state = 'OPEN' AND level = 'IMPORTANT'",
  );
  return ids.filter((id) => Number(stmt.run(at, id).changes) > 0);
}

/** Los avisos creados entre dos fechas (ambas incluidas) y cuántos de ellos siguen abiertos. */
export function alertsCreatedBetween(
  db: Db,
  from: string,
  to: string,
): { created: number; open: number } {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS created, COALESCE(SUM(state = 'OPEN'), 0) AS open
         FROM alerts WHERE created_on >= ? AND created_on <= ?`,
    )
    .get(from, to) as unknown as { created: number; open: number };
  return row;
}

// ---------------------------------------------------------------------------------------------
// Pasadas e instantáneas

export interface RunRow {
  day: string;
  ranAt: string;
  created: number;
  resolved: number;
  snapshot: Snapshot;
}

export function lastRun(db: Db): RunRow | undefined {
  const r = db
    .prepare(
      "SELECT day, ran_at, created, resolved, snapshot_json FROM alert_runs ORDER BY day DESC LIMIT 1",
    )
    .get() as unknown as
    | { day: string; ran_at: string; created: number; resolved: number; snapshot_json: string }
    | undefined;
  return r && fromRun(r);
}

/** La última pasada con día ≤ `day`. */
export function runOnOrBefore(db: Db, day: string): RunRow | undefined {
  const r = db
    .prepare(
      "SELECT day, ran_at, created, resolved, snapshot_json FROM alert_runs WHERE day <= ? ORDER BY day DESC LIMIT 1",
    )
    .get(day) as unknown as
    | { day: string; ran_at: string; created: number; resolved: number; snapshot_json: string }
    | undefined;
  return r && fromRun(r);
}

function fromRun(r: {
  day: string;
  ran_at: string;
  created: number;
  resolved: number;
  snapshot_json: string;
}): RunRow {
  return {
    day: r.day,
    ranAt: r.ran_at,
    created: r.created,
    resolved: r.resolved,
    snapshot: JSON.parse(r.snapshot_json) as Snapshot,
  };
}

export function hasRunOn(db: Db, day: string): boolean {
  return db.prepare("SELECT 1 FROM alert_runs WHERE day = ?").get(day) !== undefined;
}

/** Guarda la pasada del día (si hay otra del mismo día, la sustituye). */
export function saveRun(db: Db, run: RunRow): void {
  db.prepare(
    `INSERT INTO alert_runs (day, ran_at, created, resolved, snapshot_json) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (day) DO UPDATE SET ran_at = excluded.ran_at,
       created = alert_runs.created + excluded.created,
       resolved = alert_runs.resolved + excluded.resolved,
       snapshot_json = excluded.snapshot_json`,
  ).run(run.day, run.ranAt, run.created, run.resolved, JSON.stringify(run.snapshot));
}

// ---------------------------------------------------------------------------------------------
// Resumen semanal

function toWeek(r: {
  week_start: string;
  facts_json: string;
  notified_at: string | null;
}): WeekSummary {
  return {
    weekStart: r.week_start,
    facts: WeekFacts.parse(JSON.parse(r.facts_json)),
    notified: r.notified_at !== null,
  };
}

export function getWeek(db: Db, weekStart: string): WeekSummary | undefined {
  const r = db
    .prepare(
      "SELECT week_start, facts_json, notified_at FROM weekly_summaries WHERE week_start = ?",
    )
    .get(weekStart) as unknown as Parameters<typeof toWeek>[0] | undefined;
  return r && toWeek(r);
}

/** El resumen más reciente con `weekStart ≥ since`. */
export function latestWeek(db: Db, since: string): WeekSummary | undefined {
  const r = db
    .prepare(
      "SELECT week_start, facts_json, notified_at FROM weekly_summaries WHERE week_start >= ? ORDER BY week_start DESC LIMIT 1",
    )
    .get(since) as unknown as Parameters<typeof toWeek>[0] | undefined;
  return r && toWeek(r);
}

/** Guarda el resumen de la semana; si ya había uno, no lo toca. */
export function saveWeek(db: Db, facts: WeekFacts, at: string): boolean {
  return (
    Number(
      db
        .prepare(
          "INSERT INTO weekly_summaries (week_start, facts_json, created_at) VALUES (?, ?, ?) ON CONFLICT (week_start) DO NOTHING",
        )
        .run(facts.weekStart, JSON.stringify(facts), at).changes,
    ) > 0
  );
}

export function markWeekNotified(db: Db, weekStart: string, at: string): boolean {
  return (
    Number(
      db
        .prepare(
          "UPDATE weekly_summaries SET notified_at = ? WHERE week_start = ? AND notified_at IS NULL",
        )
        .run(at, weekStart).changes,
    ) > 0
  );
}

// ---------------------------------------------------------------------------------------------
// Notificaciones dadas

export function notificationsOn(db: Db, day: string, kind: "ALERTS" | "WEEK"): number {
  return (
    db
      .prepare("SELECT COUNT(*) AS n FROM alert_notifications WHERE day = ? AND kind = ?")
      .get(day, kind) as unknown as { n: number }
  ).n;
}

export function addNotification(
  db: Db,
  day: string,
  kind: "ALERTS" | "WEEK",
  at: string,
  alertIds: readonly number[],
): void {
  db.prepare(
    "INSERT INTO alert_notifications (day, kind, sent_at, alert_ids) VALUES (?, ?, ?, ?)",
  ).run(day, kind, at, JSON.stringify(alertIds));
}

// ---------------------------------------------------------------------------------------------
// Ajustes

/** Los ajustes guardados, o los de por defecto (también si lo guardado ya no valida). */
export function getSettings(db: Db): AlertSettings {
  const r = db.prepare("SELECT json FROM alert_settings WHERE id = 1").get() as unknown as
    | { json: string }
    | undefined;
  if (!r) return DEFAULT_ALERT_SETTINGS;
  const parsed = AlertSettingsSchema.safeParse(JSON.parse(r.json));
  return parsed.success ? parsed.data : DEFAULT_ALERT_SETTINGS;
}

export function saveSettings(db: Db, settings: AlertSettings, at: string): void {
  db.prepare(
    `INSERT INTO alert_settings (id, json, updated_at) VALUES (1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(settings), at);
}
