/**
 * Reglas: CRUD (`/api/rules`) y su aplicación a los movimientos sin categoría.
 *
 * Aplicar reglas (al importar, `POST /api/rules/:id/apply` o una corrección de grupo) solo toca
 * movimientos sin categoría que no son `TRANSFER` ni están en una propuesta de transferencia
 * (requisito 4): una regla nunca pisa una categoría `MANUAL`.
 */
import { categorize } from "@finanzas/categorizer";
import { categoryFits, Rule } from "@finanzas/schema";
import type { CreateRuleRequest, UpdateRuleRequest } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { getAccount, loadEntry, updateEntry } from "../import/ledger";
import { assignableCategory, findCategory } from "./categories";
import { RULE_APPLICABLE_SQL, selectEntryRows, toCategorizeInput, withChanges } from "./entries";
import { conflict, notFound } from "./errors";

interface RuleRow {
  id: string;
  priority: number;
  match_json: string;
  action_json: string;
  origin: string;
  created_at: string;
  enabled: number;
}

const toRule = (r: RuleRow): Rule =>
  Rule.parse({
    id: r.id,
    priority: r.priority,
    match: JSON.parse(r.match_json),
    action: JSON.parse(r.action_json),
    origin: r.origin,
    createdAt: r.created_at,
    enabled: r.enabled === 1,
  });

export function listRules(db: Db): Rule[] {
  const rows = db
    .prepare("SELECT * FROM rules ORDER BY priority DESC, created_at DESC, id")
    .all() as unknown as RuleRow[];
  return rows.map(toRule);
}

export function getRule(db: Db, id: string): Rule {
  const row = db.prepare("SELECT * FROM rules WHERE id = ?").get(id) as RuleRow | undefined;
  if (!row) throw notFound(`No existe la regla ${id}.`);
  return toRule(row);
}

/** Guarda una regla nueva o sustituye la que tiene su mismo id. */
export function saveRule(db: Db, rule: Rule): void {
  if (rule.action.categoryId !== undefined) assignableCategory(db, rule.action.categoryId);
  writeRule(db, rule);
}

/** Deja una regla como estaba, aunque su categoría se haya archivado (solo «Deshacer», 023). */
export function writeRule(db: Db, rule: Rule): void {
  db.prepare(
    `INSERT INTO rules (id, priority, match_json, action_json, origin, created_at, enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET priority = excluded.priority, match_json = excluded.match_json,
       action_json = excluded.action_json, enabled = excluded.enabled`,
  ).run(
    rule.id,
    rule.priority,
    JSON.stringify(rule.match),
    JSON.stringify(rule.action),
    rule.origin,
    rule.createdAt,
    rule.enabled ? 1 : 0,
  );
}

export function createRule(
  db: Db,
  request: CreateRuleRequest,
  ctx: { id: string; now: string },
): Rule {
  const rule = Rule.parse({
    id: ctx.id,
    priority: request.priority ?? 0,
    match: request.match,
    action: request.action,
    origin: "MANUAL",
    createdAt: ctx.now,
    enabled: request.enabled ?? true,
  });
  saveRule(db, rule);
  return rule;
}

export function updateRule(db: Db, id: string, update: UpdateRuleRequest): Rule {
  const current = getRule(db, id);
  const rule = Rule.parse({
    ...current,
    ...(update.priority === undefined ? {} : { priority: update.priority }),
    ...(update.match === undefined ? {} : { match: update.match }),
    ...(update.action === undefined ? {} : { action: update.action }),
    ...(update.enabled === undefined ? {} : { enabled: update.enabled }),
  });
  saveRule(db, rule);
  return rule;
}

/** Borra la regla. Los movimientos que categorizó conservan su categoría (sin `ruleId`). */
export function deleteRule(db: Db, id: string): void {
  getRule(db, id);
  db.prepare("DELETE FROM rules WHERE id = ?").run(id);
}

/**
 * Las reglas limitadas a una cuenta que ya no existe (019), contadas por esa cuenta. Pasa al
 * empezar un libro nuevo: las reglas se copian con los ids de las cuentas de antes.
 */
export function orphanRules(db: Db): Array<{ accountId: string; count: number }> {
  const counts = new Map<string, number>();
  for (const rule of listRules(db)) {
    const id = rule.match.accountId;
    if (id === undefined || getAccount(db, id) !== undefined) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts].map(([accountId, count]) => ({ accountId, count }));
}

/**
 * Pasa las reglas de una cuenta que ya no existe a otra cuenta propia, o a todas (`to: null`), y
 * las aplica a los movimientos sin categoría. Devuelve cuántas se pasaron y cuántos movimientos
 * categorizaron.
 */
export function moveOrphanRules(
  db: Db,
  from: string,
  to: string | null,
): { moved: number; applied: number } {
  if (getAccount(db, from) !== undefined) {
    throw conflict("Esa cuenta existe: sus reglas se cambian una a una en Categorías y reglas.");
  }
  if (to !== null) {
    const target = getAccount(db, to);
    if (target === undefined || target.archived || !["ASSET", "LIABILITY"].includes(target.type)) {
      throw notFound("No existe la cuenta a la que quieres pasar las reglas.");
    }
  }
  const moved: Rule[] = [];
  for (const rule of listRules(db)) {
    if (rule.match.accountId !== from) continue;
    const { accountId: _old, ...rest } = rule.match;
    const match = to === null ? rest : { ...rest, accountId: to };
    db.prepare("UPDATE rules SET match_json = ? WHERE id = ?").run(JSON.stringify(match), rule.id);
    moved.push({ ...rule, match });
  }
  const applied = applyRules(
    db,
    moved.filter((r) => r.enabled),
  );
  return { moved: moved.length, applied };
}

/**
 * Aplica `rules` (con el desempate de `categorize`) a los movimientos aplicables; con `entryIds`,
 * solo a esos. Devuelve cuántos ha categorizado.
 */
export function applyRules(db: Db, rules: readonly Rule[], entryIds?: ReadonlySet<string>): number {
  // Una regla cuya categoría está archivada (o ya no existe) no se aplica.
  const usable = rules.filter(
    (r) =>
      r.action.categoryId === undefined ||
      findCategory(db, r.action.categoryId)?.archived === false,
  );
  if (usable.length === 0 || entryIds?.size === 0) return 0;
  // Encargo 020: a un gasto no le cae una regla con categoría de ingreso (`categoryFits`).
  const forExpenses = usable.filter((r) => fitsExpense(db, r));

  let applied = 0;
  for (const row of selectEntryRows(db, RULE_APPLICABLE_SQL, [], "ORDER BY e.id")) {
    if (entryIds && !entryIds.has(row.id)) continue;
    const match = categorize(toCategorizeInput(row), row.amount_cents < 0 ? forExpenses : usable);
    if (!match) continue;
    const entry = loadEntry(db, row.id);
    if (!entry) continue;
    // Uno pendiente de revisión conserva el aviso con el texto original (regla 3).
    const explanation =
      entry.status === "PENDING_REVIEW" && entry.explanation !== undefined
        ? `${match.explanation}. ${entry.explanation}`
        : match.explanation;
    updateEntry(
      db,
      withChanges(entry, {
        categoryId: match.categoryId,
        categorySource: "RULE",
        ruleId: match.rule.id,
        explanation,
      }),
    );
    applied++;
  }
  return applied;
}

/** ¿La regla puede categorizar un gasto? Sin categoría (solo marca) o con una de gasto. */
export function fitsExpense(db: Db, rule: Rule): boolean {
  const id = rule.action.categoryId;
  return id === undefined || categoryFits(-1, findCategory(db, id)?.kind ?? "EXPENSE");
}

/** `POST /api/rules/:id/apply`. */
export function applyRule(db: Db, id: string): number {
  const rule = getRule(db, id);
  if (!rule.enabled) throw conflict("La regla está desactivada: actívala antes de aplicarla.");
  return applyRules(db, [rule]);
}
