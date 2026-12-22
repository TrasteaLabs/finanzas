/**
 * Objetivos, cuenta común y techo de gasto (encargo 010, P3). **Nada de esto escribe en el libro**:
 * ni asientos ni `assertBalanced`; los objetivos son una nota aparte (`goals`, V17) sobre una cuenta
 * que el usuario marca como común (`app_settings.sharedAccountId`).
 *
 * - **Apartar** suma a `saved_cents` si la suma de lo apartado cabe en el saldo de la cuenta común;
 *   **quitar** resta, sin bajar de 0. Si el saldo baja después, no se toca nada: «Libre» sale
 *   negativo («Has usado N € de lo apartado», H12).
 * - **Borrar** es lógico (`deleted_at`): lo apartado vuelve a libre y «Deshacer» lo recupera.
 * - **Techo**: el gasto corriente (`dailySpending`, el mismo del ritmo) del periodo del ajuste.
 */
import {
  capState,
  daysBetween,
  type GoalRow,
  goalsSummary,
  type SharedLite,
  suggestCap,
} from "@finanzas/ledger-engine";
import { formatCents } from "@finanzas/panel";
import type {
  FigurePart,
  GoalInput,
  GoalPatch,
  GoalView,
  PlanResponse,
  SpendCapView,
} from "@finanzas/schema";
import { dailySpending } from "../books/dashboard";
import { invalid, notFound } from "../books/errors";
import { bookStartOf } from "../books/normal";
import { periodWithPrevious } from "../books/period";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import type { Manifest } from "../import/manifest";
import { ownAccounts } from "../panel/history";
import { accountSummaries } from "../server/accounts";
import { PIAS_ACCOUNT_ID } from "../worth/valuations";
import { getAppSettings } from "./settings";

interface GoalDbRow {
  id: string;
  name: string;
  target_cents: number;
  saved_cents: number;
  due_on: string | null;
  deleted_at: string | null;
}

export interface GoalContext {
  today: string;
  now: string;
  newId: () => string;
  manifest?: Manifest | undefined;
}

const toRow = (r: GoalDbRow): GoalRow => ({
  id: r.id,
  name: r.name,
  targetCents: r.target_cents,
  savedCents: r.saved_cents,
  dueOn: r.due_on,
});

/** Los objetivos vivos, en orden de creación. */
export function listGoalRows(db: Db): GoalRow[] {
  const rows = db
    .prepare(
      "SELECT id, name, target_cents, saved_cents, due_on, deleted_at FROM goals WHERE deleted_at IS NULL ORDER BY created_at, id",
    )
    .all() as unknown as GoalDbRow[];
  return rows.map(toRow);
}

function findGoal(db: Db, id: string, includeDeleted = false): GoalDbRow {
  const r = db
    .prepare(
      "SELECT id, name, target_cents, saved_cents, due_on, deleted_at FROM goals WHERE id = ?",
    )
    .get(id) as unknown as GoalDbRow | undefined;
  if (!r || (!includeDeleted && r.deleted_at !== null)) {
    throw notFound(`No existe el objetivo ${id}.`);
  }
  return r;
}

const viewOf = (db: Db, id: string, today: string): GoalView =>
  goalsSummary(0, [toRow(findGoal(db, id, true))], today).goals[0] as GoalView;

/** La cuenta común elegida y su saldo (el mismo del panel), o `null`. */
function sharedOf(
  db: Db,
  today: string,
  manifest: Manifest | undefined,
): { accountId: string; name: string; balanceCents: number } | null {
  const id = getAppSettings(db).sharedAccountId;
  if (id === null) return null;
  const summary = accountSummaries(db, manifest, today).find((a) => a.id === id);
  if (!summary) return null;
  return { accountId: id, name: summary.name, balanceCents: summary.balanceCents };
}

export function createGoal(db: Db, input: GoalInput, ctx: GoalContext): GoalView {
  const id = ctx.newId();
  db.prepare(
    `INSERT INTO goals (id, name, target_cents, saved_cents, due_on, created_at, updated_at)
     VALUES (?, ?, ?, 0, ?, ?, ?)`,
  ).run(id, input.name, input.targetCents, input.dueOn, ctx.now, ctx.now);
  return viewOf(db, id, ctx.today);
}

export function patchGoal(db: Db, id: string, patch: GoalPatch, ctx: GoalContext): GoalView {
  const current = findGoal(db, id);
  db.prepare(
    "UPDATE goals SET name = ?, target_cents = ?, due_on = ?, updated_at = ? WHERE id = ?",
  ).run(
    patch.name ?? current.name,
    patch.targetCents ?? current.target_cents,
    patch.dueOn === undefined ? current.due_on : patch.dueOn,
    ctx.now,
    id,
  );
  return viewOf(db, id, ctx.today);
}

/** Borrado lógico: lo apartado deja de contar y «Deshacer» lo trae de vuelta. */
export function deleteGoal(db: Db, id: string, ctx: GoalContext): void {
  findGoal(db, id);
  db.prepare("UPDATE goals SET deleted_at = ?, updated_at = ? WHERE id = ?").run(
    ctx.now,
    ctx.now,
    id,
  );
}

export function restoreGoal(db: Db, id: string, ctx: GoalContext): GoalView {
  findGoal(db, id, true);
  db.prepare("UPDATE goals SET deleted_at = NULL, updated_at = ? WHERE id = ?").run(ctx.now, id);
  return viewOf(db, id, ctx.today);
}

/** Aparta `cents` en un objetivo: la suma de lo apartado no puede pasar del saldo de la cuenta común. */
export function saveToGoal(db: Db, id: string, cents: number, ctx: GoalContext): PlanResponse {
  const goal = findGoal(db, id);
  const shared = sharedOf(db, ctx.today, ctx.manifest);
  if (shared === null) throw invalid("Elige primero tu cuenta común.");
  const saved = listGoalRows(db).reduce((n, g) => n + g.savedCents, 0);
  const free = shared.balanceCents - saved;
  if (cents > free) {
    throw invalid(`Solo hay ${formatCents(Math.max(0, free))} libres en la cuenta.`);
  }
  db.prepare("UPDATE goals SET saved_cents = ?, updated_at = ? WHERE id = ?").run(
    goal.saved_cents + cents,
    ctx.now,
    id,
  );
  return planOf(db, ctx.today, ctx.manifest);
}

/** Quita `cents` de lo apartado de un objetivo (sin bajar de 0). */
export function releaseFromGoal(db: Db, id: string, cents: number, ctx: GoalContext): PlanResponse {
  const goal = findGoal(db, id);
  if (cents > goal.saved_cents) {
    throw invalid(`Este objetivo solo tiene ${formatCents(goal.saved_cents)} apartados.`);
  }
  db.prepare("UPDATE goals SET saved_cents = ?, updated_at = ? WHERE id = ?").run(
    goal.saved_cents - cents,
    ctx.now,
    id,
  );
  return planOf(db, ctx.today, ctx.manifest);
}

/** Lo que `goalsCheck` necesita de la cuenta común hoy (`null` sin cuenta elegida). */
export function sharedLite(db: Db, today: string, manifest?: Manifest): SharedLite | null {
  const shared = sharedOf(db, today, manifest);
  if (shared === null) return null;
  const summary = goalsSummary(shared.balanceCents, listGoalRows(db), today);
  return {
    accountId: shared.accountId,
    accountName: shared.name,
    balanceCents: shared.balanceCents,
    savedCents: summary.savedCents,
    usedCents: summary.usedCents,
  };
}

/** El gasto corriente de un periodo por categorías, de mayor a menor (022). */
function partsIn(db: Db, from: string, to: string): FigurePart[] {
  const sums = new Map<string, FigurePart>();
  for (const r of dailySpending(db, from, to)) {
    const p = sums.get(r.categoryId) ?? {
      categoryId: r.categoryId,
      name: r.categoryName,
      cents: 0,
    };
    p.cents += r.cents;
    sums.set(r.categoryId, p);
  }
  return [...sums.values()].filter((p) => p.cents !== 0).sort((a, b) => b.cents - a.cents);
}

/** Gasto corriente de un periodo (`from`–`to`): la suma de `dailySpending`. */
export function spentIn(db: Db, from: string, to: string): number {
  return dailySpending(db, from, to).reduce((n, r) => n + r.cents, 0);
}

function capView(db: Db, today: string): SpendCapView {
  const settings = getAppSettings(db);
  const { period, previous } = periodWithPrevious(db, today);
  const parts = partsIn(db, period.from, period.to);
  const spentCents = parts.reduce((n, p) => n + p.cents, 0);
  const bookStart = bookStartOf(db);
  // La sugerencia pide 3 periodos completos dentro del libro.
  const totals =
    previous.length === 3 &&
    bookStart !== null &&
    bookStart <= (previous[0] as { from: string }).from
      ? previous.map((p) => spentIn(db, p.from, p.to))
      : [];
  const { on, cents } = settings.spendCap;
  const active = on && cents !== null && cents > 0;
  const state = active ? capState(spentCents, cents as number) : { pct: 0, state: "OK" as const };
  const daysLeft = Math.max(0, daysBetween(today, period.to));
  const leftCents = active ? Math.max(0, (cents as number) - spentCents) : 0;
  return {
    on,
    cents,
    suggestedCents: suggestCap(totals),
    spentCents,
    leftCents,
    pct: state.pct,
    state: state.state,
    daysLeft,
    perDayCents: active && daysLeft > 0 ? Math.floor(leftCents / daysLeft) : null,
    period,
    parts,
  };
}

/** `GET /api/plan`: cuenta común, objetivos y techo. */
export function planOf(db: Db, today: string, manifest?: Manifest): PlanResponse {
  const shared = sharedOf(db, today, manifest);
  const summary = goalsSummary(shared?.balanceCents ?? 0, listGoalRows(db), today);
  const candidates =
    shared === null
      ? ownAccounts(db)
          .filter((a) => a.type === "ASSET" && a.id !== FUND.accountId && a.id !== PIAS_ACCOUNT_ID)
          .map((a) => ({ accountId: a.id, name: a.name }))
      : [];
  return {
    shared:
      shared === null
        ? null
        : {
            accountId: shared.accountId,
            name: shared.name,
            balanceCents: shared.balanceCents,
            savedCents: summary.savedCents,
            freeCents: summary.freeCents,
            usedCents: summary.usedCents,
          },
    candidates,
    goals: summary.goals,
    cap: capView(db, today),
  };
}

/** Lo que enseña el panel: `null` sin nada configurado (ni cuenta, ni objetivos, ni techo). */
export function panelPlan(db: Db, today: string, manifest?: Manifest): PlanResponse | null {
  const plan = planOf(db, today, manifest);
  return plan.shared === null && plan.goals.length === 0 && !plan.cap.on ? null : plan;
}
