/**
 * La aportación programada y las compras previstas (encargo 003, P3; H2 y H5).
 *
 * Una prevista es una predicción, no un movimiento visto: vive en `fund_planned_buys` y **nunca**
 * se escribe en `journal_entries` (R3 y R10). El extracto de MyInvestor la confirma (`CONFIRMED`,
 * con el asiento real) o, si ya cubre su fecha y no está, pasa a `MISSED` y sale en la cola.
 *
 * - Una sola regla vigente por fondo. Cambiarla cierra la vigente (`valid_to` = hoy) y abre otra
 *   desde mañana; pausar cierra la vigente (`paused = 1`, `valid_to` = hoy) y reanudar abre otra
 *   igual desde mañana. Así lo ya apuntado no cambia y lo pausado no se apunta con retraso.
 * - Las previstas se generan para cada día de la regla hasta hoy (los futuros aún no tocan), sin
 *   repetir (`UNIQUE (rule_id, due_date)`). El reloj llega por parámetro.
 */
import { businessDaysBetween, matchPlannedBuys } from "@finanzas/ledger-engine";
import type { ContributionRule, FundResponse, PutContributionRule } from "@finanzas/schema";
import { conflict, notFound } from "../books/errors";
import type { Db } from "../db/db";
import { FUND } from "./config";
import { fundPosition, loadPrices, plannedBuys } from "./position";

/** Versión de la base desde la que existen las tablas del fondo (V10). */
const FUND_SCHEMA_VERSION = 10;

function fundSchemaReady(db: Db): boolean {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version >= FUND_SCHEMA_VERSION;
}

export interface PlanContext {
  /** Hoy en Madrid (YYYY-MM-DD). */
  today: string;
  /** Instante actual (ISO). */
  now: string;
  /** Id nuevo para una regla. */
  newId: () => string;
}

/** `date` más `days` días (YYYY-MM-DD, en UTC: solo fechas, sin horas). */
export const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Día de la semana ISO: 1 = lunes … 7 = domingo. */
export const isoWeekday = (date: string): number =>
  ((new Date(`${date}T00:00:00.000Z`).getUTCDay() + 6) % 7) + 1;

interface RuleRow {
  id: string;
  amount_cents: number;
  weekday: number;
  valid_from: string;
  valid_to: string | null;
  paused: number;
}

const toRule = (r: RuleRow): ContributionRule => ({
  id: r.id,
  amountCents: r.amount_cents,
  weekday: r.weekday,
  validFrom: r.valid_from,
  paused: r.paused === 1,
});

function currentRow(db: Db): RuleRow | undefined {
  return db
    .prepare(
      `SELECT id, amount_cents, weekday, valid_from, valid_to, paused FROM fund_contribution_rules
        WHERE fund_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    )
    .get(FUND.id) as RuleRow | undefined;
}

/** La regla de aportación vigente (la más reciente, también si está pausada), o `null`. */
export function getRule(db: Db): ContributionRule | null {
  const row = currentRow(db);
  return row === undefined ? null : toRule(row);
}

function insertRule(
  db: Db,
  ctx: PlanContext,
  rule: { amountCents: number; weekday: number; validFrom: string },
): void {
  db.prepare(
    `INSERT INTO fund_contribution_rules (id, fund_id, amount_cents, weekday, valid_from, valid_to, paused, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, 0, ?)`,
  ).run(ctx.newId(), FUND.id, rule.amountCents, rule.weekday, rule.validFrom, ctx.now);
}

/**
 * Define o cambia la regla. Sin regla, empieza hoy; si cambia, la vigente acaba hoy y la nueva
 * empieza mañana; si es igual y está activa, no hace nada. Genera las previstas que toquen.
 */
export function putRule(db: Db, input: PutContributionRule, ctx: PlanContext): void {
  if (db.prepare("SELECT 1 FROM funds WHERE id = ?").get(FUND.id) === undefined) {
    throw conflict("MyInvestor aún no está dado de alta: importa primero su extracto.");
  }
  const current = currentRow(db);
  const tomorrow = addDays(ctx.today, 1);
  if (current === undefined) {
    insertRule(db, ctx, { ...input, validFrom: ctx.today });
  } else if (current.paused === 1) {
    insertRule(db, ctx, { ...input, validFrom: tomorrow });
  } else if (current.amount_cents === input.amountCents && current.weekday === input.weekday) {
    return;
  } else if (current.valid_from > ctx.today) {
    db.prepare("UPDATE fund_contribution_rules SET amount_cents = ?, weekday = ? WHERE id = ?").run(
      input.amountCents,
      input.weekday,
      current.id,
    );
  } else {
    db.prepare("UPDATE fund_contribution_rules SET valid_to = ? WHERE id = ?").run(
      ctx.today,
      current.id,
    );
    insertRule(db, ctx, { ...input, validFrom: tomorrow });
  }
  generatePlannedBuys(db, ctx.today);
}

/** Pausa (`true`) o reanuda (`false`) la regla vigente. Repetir lo mismo no cambia nada. */
export function pauseRule(db: Db, paused: boolean, ctx: PlanContext): void {
  const current = currentRow(db);
  if (current === undefined) throw conflict("No hay ninguna aportación programada.");
  if ((current.paused === 1) === paused) return;
  if (paused) {
    db.prepare("UPDATE fund_contribution_rules SET paused = 1, valid_to = ? WHERE id = ?").run(
      ctx.today,
      current.id,
    );
  } else {
    insertRule(db, ctx, {
      amountCents: current.amount_cents,
      weekday: current.weekday,
      validFrom: addDays(ctx.today, 1),
    });
  }
}

/**
 * Apunta las previstas de cada regla hasta `today`: un día por semana, entre `valid_from` y
 * `valid_to`. Repetir no duplica. Devuelve cuántas son nuevas.
 */
export function generatePlannedBuys(db: Db, today: string): number {
  if (!fundSchemaReady(db)) return 0;
  const rules = db
    .prepare(
      "SELECT id, amount_cents, weekday, valid_from, valid_to, paused FROM fund_contribution_rules WHERE fund_id = ?",
    )
    .all(FUND.id) as unknown as RuleRow[];
  const insert = db.prepare(
    `INSERT OR IGNORE INTO fund_planned_buys (id, rule_id, due_date, amount_cents, status)
     VALUES (?, ?, ?, ?, 'PLANNED')`,
  );
  let created = 0;
  for (const rule of rules) {
    const end = rule.valid_to !== null && rule.valid_to < today ? rule.valid_to : today;
    const shift = (rule.weekday - isoWeekday(rule.valid_from) + 7) % 7;
    for (let day = addDays(rule.valid_from, shift); day <= end; day = addDays(day, 7)) {
      created += Number(
        insert.run(`fpb_${rule.id}_${day}`, rule.id, day, rule.amount_cents).changes,
      );
    }
  }
  return created;
}

/** Cuántos días hábiles después de su fecha tiene que haber extracto para dar por perdida una prevista. */
const MISSED_AFTER_BUSINESS_DAYS = 3;

/**
 * H5, tras importar. 1) Cada prevista `PLANNED` busca una compra real del fondo (`matchPlannedBuys`)
 * y pasa a `CONFIRMED` con su asiento. 2) Una sin pareja cuyo plazo ya cubre el extracto
 * (el último día del extracto está a 3 o más días hábiles de la prevista, y algún extracto empieza
 * a tiempo) pasa a `MISSED`. Devuelve cuántas se confirmaron y cuántas se perdieron.
 */
export function confirmPlannedBuys(db: Db, now: string): { confirmed: number; missed: number } {
  const none = { confirmed: 0, missed: 0 };
  if (!fundSchemaReady(db)) return none;
  const planned = (
    db
      .prepare(
        `SELECT id, due_date, amount_cents, status FROM fund_planned_buys
          WHERE (status = 'PLANNED' OR (status = 'MISSED' AND dismissed_at IS NULL))
          ORDER BY due_date, id`,
      )
      .all() as unknown as Array<{
      id: string;
      due_date: string;
      amount_cents: number;
      status: string;
    }>
  ).map((p) => ({
    id: p.id,
    dueDate: p.due_date,
    amountCents: p.amount_cents,
    missed: p.status === "MISSED",
  }));
  if (planned.length === 0) return none;

  // Aportaciones reales: traspasos de la cuenta de efectivo al fondo que ninguna prevista usa ya.
  const real = (
    db
      .prepare(
        `SELECT je.id AS entry_id,
                COALESCE(je.settled_date, substr(je.occurred_at, 1, 10)) AS value_date,
                s.amount_cents AS amount
           FROM journal_entries je JOIN splits s ON s.entry_id = je.id
          WHERE je.type = 'TRANSFER' AND je.status IN ('POSTED', 'RECONCILED')
            AND s.account_id = ? AND s.amount_cents > 0
            AND EXISTS (SELECT 1 FROM splits c WHERE c.entry_id = je.id AND c.account_id = ?)
            AND je.id NOT IN (SELECT entry_id FROM fund_planned_buys WHERE entry_id IS NOT NULL)
          ORDER BY value_date, je.id`,
      )
      .all(FUND.accountId, FUND.cashAccountId) as unknown as Array<{
      entry_id: string;
      value_date: string;
      amount: number;
    }>
  ).map((r) => ({ entryId: r.entry_id, valueDate: r.value_date, amountCents: r.amount }));

  const matches = matchPlannedBuys(planned, real);
  const confirm = db.prepare(
    "UPDATE fund_planned_buys SET status = 'CONFIRMED', entry_id = ?, decided_at = ? WHERE id = ?",
  );
  for (const m of matches) confirm.run(m.entryId, now, m.id);

  const matched = new Set(matches.map((m) => m.id));
  // Un mismo extracto tiene que cubrir la fecha y sus 3 días hábiles: con huecos entre extractos no se adivina.
  const batches = db
    .prepare(
      "SELECT first_date AS first, last_date AS last FROM import_batches WHERE account_id = ? AND first_date IS NOT NULL AND last_date IS NOT NULL",
    )
    .all(FUND.cashAccountId) as unknown as Array<{ first: string; last: string }>;
  // El orden de las filas del fichero decide cuál es «first» y cuál «last»: se ordenan por fecha.
  const spans = batches.map((b) => ({
    from: b.first < b.last ? b.first : b.last,
    to: b.first < b.last ? b.last : b.first,
  }));
  let missed = 0;
  const miss = db.prepare(
    "UPDATE fund_planned_buys SET status = 'MISSED', decided_at = ? WHERE id = ?",
  );
  for (const p of planned) {
    if (p.missed || matched.has(p.id)) continue;
    const covered = spans.some(
      (b) =>
        b.from <= p.dueDate &&
        b.to > p.dueDate &&
        businessDaysBetween(p.dueDate, b.to) >= MISSED_AFTER_BUSINESS_DAYS,
    );
    if (!covered) continue;
    miss.run(now, p.id);
    missed++;
  }
  return { confirmed: matches.length, missed };
}

/** `GET /api/fund`: la posición, la regla vigente y las previstas. */
export function fundResponse(db: Db, today: string): FundResponse {
  if (db.prepare("SELECT 1 FROM funds WHERE id = ?").get(FUND.id) === undefined) {
    throw notFound("MyInvestor aún no está dado de alta: importa primero su extracto.");
  }
  return {
    position: fundPosition(db, today),
    rule: getRule(db),
    planned: plannedBuys(db, loadPrices(db)),
  };
}
