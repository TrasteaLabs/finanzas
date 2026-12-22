/**
 * Una pasada de avisos (encargo 008, P2): lee las entradas, deja decidir al motor, guarda lo
 * nuevo, cierra lo que ya no se cumple y, si toca, deja el resumen de la semana. Nunca escribe en
 * el libro (`journal_entries`, `splits`), ni en la cola de revisión, ni en la frase del mes.
 */
import {
  addDays,
  billCandidates,
  capCheck,
  daysBetween,
  goalsCheck,
  type IdleHistory,
  idleCheck,
  milestoneCheck,
  paceCheck,
  planRun,
  savingsCheck,
  weekFacts,
} from "@finanzas/ledger-engine";
import type { AlertSettings, RecomputeResult, WeekFacts } from "@finanzas/schema";
import { madridClock } from "../bank/schedule";
import { billsForWeek } from "../bills/month";
import { dailySpending } from "../books/dashboard";
import { bookStartOf } from "../books/normal";
import { type Db, inTransaction } from "../db/db";
import type { Manifest } from "../import/manifest";
import { type AlertInputs, readInputs } from "./inputs";
import {
  alertsCreatedBetween,
  existingAlerts,
  getSettings,
  getWeek,
  insertAlerts,
  lastRun,
  resolveAlerts,
  runOnOrBefore,
  saveRun,
  saveWeek,
} from "./store";

/** Las claves de «dinero parado» llevan la cuenta: `parado:<cuenta>:<AAAA-MM-DD>`. */
function idleHistory(existing: ReturnType<typeof existingAlerts>): IdleHistory[] {
  return existing
    .filter((e) => e.type === "IDLE_MONEY")
    .map((e) => ({
      accountId: e.key.slice("parado:".length, -11),
      key: e.key,
      createdOn: e.createdOn,
      open: e.state === "OPEN",
    }));
}

/** Lo que dicen las comprobaciones de hoy. Lo comparten la pasada real y el ensayo. */
export function checksFor(
  inputs: AlertInputs,
  settings: AlertSettings,
  existing: ReturnType<typeof existingAlerts>,
  prevSnapshot: AlertInputs["snapshot"],
) {
  const month = inputs.pacePeriods?.current.month ?? inputs.today.slice(0, 7);
  const known = existing.filter((e) => e.key.startsWith(`ritmo:${month}:`)).map((e) => e.key);
  return [
    paceCheck(inputs.spending, inputs.today, inputs.bookStart, known, inputs.pacePeriods),
    savingsCheck(inputs.closes, inputs.today),
    idleCheck(inputs.series, settings.idle, idleHistory(existing), inputs.today),
    inputs.snapshot === null
      ? { create: [], alive: [] }
      : milestoneCheck(prevSnapshot, inputs.snapshot, inputs.loanNames, settings.milestones),
    billCandidates(inputs.bills, inputs.free),
    capCheck(inputs.plan.spentCents, inputs.plan.cap, inputs.plan.period, inputs.today),
    goalsCheck(inputs.plan.shared, inputs.today),
  ];
}

/** El techo gana al ritmo: si en la misma pasada sale el del techo, no sale el de ritmo (H15). */
export const ALERT_SUPPRESS = [{ when: "SPEND_CAP", drop: "PACE" }] as const;

/** El lunes de la semana de `date` (`weekday`: 1 = lunes). */
function mondayOf(date: string, weekday: number): string {
  return addDays(date, -(weekday - 1));
}

const sumRows = (rows: readonly { on: string; cents: number }[], from: string, to: string) =>
  rows.reduce((n, r) => (r.on >= from && r.on <= to ? n + r.cents : n), 0);

/** Los hechos de la semana anterior (lunes a domingo), o `null` si todavía no toca o no hay libro. */
function buildWeek(db: Db, today: string, weekday: number): WeekFacts | null {
  const weekStart = addDays(mondayOf(today, weekday), -7);
  if (getWeek(db, weekStart) !== undefined) return null;
  const weekEnd = addDays(weekStart, 6);
  const bookStart = bookStartOf(db);
  if (bookStart === null) return null;
  const bookDays = daysBetween(bookStart, weekStart);
  const rows = dailySpending(db, addDays(weekStart, -28), weekEnd);
  const spent = sumRows(rows, weekStart, weekEnd);
  // Solo las semanas anteriores que caben dentro del libro (con las 4, hay media).
  const previous: number[] = [];
  for (let k = 1; k <= 4; k++) {
    const from = addDays(weekStart, -7 * k);
    if (from < bookStart) break;
    previous.push(sumRows(rows, from, addDays(from, 6)));
  }
  const avg4 =
    previous.length === 4 ? Math.floor((previous.reduce((a, b) => a + b, 0) * 2 + 4) / 8) : null;
  const belowPacePct =
    avg4 !== null && avg4 > 0 && spent * 10 <= avg4 * 9
      ? Math.round(((avg4 - spent) * 100) / avg4)
      : null;

  const bills = billsForWeek(db, today, { from: weekStart, to: weekEnd });
  const created = alertsCreatedBetween(db, weekStart, weekEnd);
  const first = runOnOrBefore(db, addDays(weekStart, -1));
  const last = runOnOrBefore(db, weekEnd);
  const netChangeCents =
    first && last && first.day !== last.day
      ? last.snapshot.netCents - first.snapshot.netCents
      : null;

  return weekFacts({
    weekStart,
    bookDays,
    spentCents: spent,
    previousWeeks: previous,
    billsPaid: bills.paid,
    billsComing: bills.coming,
    alertsCreated: created.created,
    alertsOpen: created.open,
    netChangeCents,
    belowPacePct,
    billDowns: bills.downs,
  });
}

export interface RunOptions {
  manifest?: Manifest | undefined;
}

/** Una pasada con la hora `now` (ISO). Devuelve cuántos avisos creó y cuántos cerró. */
export function runAlerts(db: Db, now: string, options: RunOptions = {}): RecomputeResult {
  const clock = madridClock(Date.parse(now));
  const today = clock.date;
  const settings = getSettings(db);
  const inputs = readInputs(
    db,
    today,
    { idleDays: settings.idle.days },
    {
      manifest: options.manifest,
      now,
    },
  );
  const existing = existingAlerts(db);
  const previous = lastRun(db);
  const plan = planRun({
    checks: checksFor(inputs, settings, existing, previous?.snapshot ?? null),
    existing,
    enabled: settings.enabled,
    today,
    suppress: ALERT_SUPPRESS,
  });

  // El resumen: desde el día elegido de la semana en adelante, si el de la semana anterior falta.
  const week =
    settings.enabled.WEEKLY && clock.weekday >= settings.weekly.weekday
      ? buildWeek(db, today, clock.weekday)
      : null;

  return inTransaction(db, () => {
    const created = insertAlerts(db, plan.create, today, now);
    const resolved = resolveAlerts(db, plan.resolve, now);
    if (week !== null) saveWeek(db, week, now);
    saveRun(db, {
      day: today,
      ranAt: now,
      created,
      resolved,
      snapshot: inputs.snapshot ?? previous?.snapshot ?? { netCents: 0, loans: {} },
    });
    return { day: today, created, resolved };
  });
}
