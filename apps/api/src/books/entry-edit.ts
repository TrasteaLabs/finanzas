/**
 * La hoja de un movimiento (encargo 014, bloque 6): lo que se puede cambiar desde Movimientos y
 * desde el detalle del mes además de la categoría (que sigue en `correctEntry`).
 *
 * - «Todos los de este comercio»: cuántos cambiaría antes de aplicar (`merchantImpact`) y el
 *   cambio en sí (`recategorizeMerchant`, que llama `correctEntry` con `allOfMerchant`). Los puestos
 *   a mano se respetan: son las excepciones de «solo este».
 * - La regla que puso la categoría: a cuántos afecta (`ruleImpact`), cambiarle la categoría con
 *   sus movimientos (`recategorizeRule`) o quitarla (`deleteRule`: conservan su categoría).
 * - Marcar o desmarcar un traspaso entre cuentas propias (`markTransfer`, `unmarkTransfer`).
 */
import { categorize, normalizeMerchant, ruleFromCorrection } from "@finanzas/categorizer";
import { categoryFits, type Rule, TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import type { EntrySummary, MerchantImpact, RuleImpact } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { UNCATEGORIZED_EXPENSE_ID, UNCATEGORIZED_REVENUE_ID } from "../import/bank-movements";
import { loadEntry, updateEntry } from "../import/ledger";
import { assignableCategory, isLoanCategory } from "./categories";
import {
  type EntryRow,
  getEntryRow,
  getEntrySummary,
  IN_PROPOSED_PAIR_SQL,
  NOTIFICATION_ORIGIN_SQL,
  selectEntryRows,
  toCategorizeInput,
  withChanges,
} from "./entries";
import { conflict } from "./errors";
import { applyRules, fitsExpense, getRule, listRules, saveRule } from "./rules";
import { hasReimbursement } from "./transfers";

/** Los que pueden llevar categoría: ni traspasos, ni en una propuesta, ni borradores del móvil. */
const CATEGORIZABLE_SQL = `e.type <> 'TRANSFER' AND NOT ${IN_PROPOSED_PAIR_SQL} AND NOT ${NOTIFICATION_ORIGIN_SQL}`;

/** La regla del comercio del movimiento (la que hay o la que se crearía); `null` sin comercio. */
function merchantRule(db: Db, row: EntryRow, categoryId: string): Rule | null {
  return (
    ruleFromCorrection(toCategorizeInput(row), categoryId, listRules(db), {
      id: "vista-previa",
      now: "1970-01-01T00:00:00.000Z",
    })?.rule ?? null
  );
}

/** Los otros movimientos del comercio de `rule`: los que cambiaría y los puestos a mano. */
function sameMerchant(db: Db, rule: Rule, exceptId: string) {
  // Encargo 020: un gasto no se pasa a una categoría de ingreso.
  const expenses = fitsExpense(db, rule);
  const rows = selectEntryRows(db, CATEGORIZABLE_SQL, [], "ORDER BY e.id").filter(
    (r) =>
      r.id !== exceptId &&
      (expenses || r.amount_cents >= 0) &&
      categorize(toCategorizeInput(r), [rule]) !== null,
  );
  // Las cuotas y compensaciones de préstamo llevan su categoría por el préstamo, no por el
  // comercio: «todos los de este comercio» no las saca de Préstamos.
  const loan = (r: EntryRow) => r.category_id !== null && isLoanCategory(db, r.category_id);
  return {
    targets: rows.filter((r) => r.category_source !== "MANUAL" && !loan(r)),
    manual: rows.filter((r) => r.category_source === "MANUAL").length,
  };
}

/** `GET /api/entries/:id/merchant`: el comercio y a cuántos más tocaría «todos los de este comercio». */
export function merchantImpact(db: Db, entryId: string): MerchantImpact {
  const row = getEntryRow(db, entryId);
  const merchant = normalizeMerchant(row.description);
  const rule = row.type === "TRANSFER" ? null : merchantRule(db, row, row.category_id ?? "x");
  if (rule === null) return { merchant: merchant || null, others: 0, manual: 0, ruleId: null };
  const { targets, manual } = sameMerchant(db, { ...rule, enabled: true }, entryId);
  const existing = listRules(db).some((r) => r.id === rule.id);
  return { merchant, others: targets.length, manual, ruleId: existing ? rule.id : null };
}

/**
 * Tras guardar la regla del comercio, le pone su categoría a los demás movimientos del comercio
 * que no se pusieron a mano. Devuelve cuántos ha cambiado (también los que no tenían categoría).
 */
export function recategorizeMerchant(db: Db, rule: Rule, exceptId: string): number {
  let changed = 0;
  for (const row of sameMerchant(db, rule, exceptId).targets) {
    const match = categorize(toCategorizeInput(row), [rule]);
    const entry = loadEntry(db, row.id);
    if (!match || !entry) continue;
    updateEntry(
      db,
      withChanges(entry, {
        categoryId: match.categoryId,
        categorySource: "RULE",
        ruleId: rule.id,
        explanation: match.explanation,
      }),
    );
    changed++;
  }
  return changed;
}

/** `GET /api/rules/:id/impact`: cuántos movimientos tienen la categoría puesta por esta regla. */
export function ruleImpact(db: Db, ruleId: string): RuleImpact {
  const rule = getRule(db, ruleId);
  const { n } = db
    .prepare("SELECT COUNT(*) AS n FROM journal_entries WHERE rule_id = ?")
    .get(ruleId) as { n: number };
  return { rule, entries: n };
}

/**
 * `POST /api/rules/:id/recategorize`: la regla pasa a otra categoría y con ella los movimientos que
 * categorizó (los puestos a mano no los categorizó ella). Devuelve cuántos ha cambiado.
 */
export function recategorizeRule(db: Db, ruleId: string, categoryId: string): number {
  const rule = getRule(db, ruleId);
  assignableCategory(db, categoryId);
  saveRule(db, { ...rule, action: { ...rule.action, categoryId } });
  const ids = (
    db
      .prepare("SELECT id FROM journal_entries WHERE rule_id = ? AND category_source = 'RULE'")
      .all(ruleId) as { id: string }[]
  ).map((r) => r.id);
  // Encargo 020: los gastos de la regla no pasan a una categoría de ingreso; conservan la que
  // tenían y se sueltan de la regla, que ya no los toca.
  const toIncome = !categoryFits(-1, assignableCategory(db, categoryId).kind);
  let changed = 0;
  for (const id of ids) {
    const entry = loadEntry(db, id);
    if (!entry) continue;
    const expense = (entry.splits[0]?.amountCents ?? 0) < 0;
    if (toIncome && expense) {
      updateEntry(db, withChanges(entry, { ruleId: undefined }));
      continue;
    }
    updateEntry(db, withChanges(entry, { categoryId }));
    changed++;
  }
  return changed;
}

/** Lo que se dice al intentar atar o marcar uno que está fuera del análisis. */
export const EXCLUDED_CONFLICT = "Está fuera del análisis: vuelve a meterlo antes.";

/**
 * `PATCH /api/entries/:id` con `excludedFromAnalysis` (encargo 020): saca un movimiento del análisis
 * o lo vuelve a meter. Fuera, no cuenta en ingresos ni gastos (`ledgerRows`), sale de la cola de
 * Revisión y de los avisos, y sigue en los saldos: no toca el asiento, solo `excluded_at`. Solo uno
 * asentado que sea gasto o ingreso, sin propuesta de traspaso pendiente ni devolución atada (lo
 * atado ya tiene su forma de contar). El asistente no puede ponerlo: no hay herramienta para ello.
 */
export function setExcluded(db: Db, entryId: string, excluded: boolean, now: string): EntrySummary {
  const row = getEntryRow(db, entryId);
  if (!excluded) {
    if (row.excluded_at === null) throw conflict("Ya cuenta en el análisis.");
    db.prepare("UPDATE journal_entries SET excluded_at = NULL WHERE id = ?").run(entryId);
    return getEntrySummary(db, entryId);
  }
  if (row.excluded_at !== null) throw conflict("Ya está fuera del análisis.");
  if (row.status !== "POSTED" && row.status !== "RECONCILED") {
    throw conflict("El movimiento aún no está asentado: revísalo primero.");
  }
  if (row.type === "TRANSFER") {
    throw conflict("Es un traspaso entre tus cuentas: ya no cuenta como gasto ni ingreso.");
  }
  if (selectEntryRows(db, `e.id = ? AND ${IN_PROPOSED_PAIR_SQL}`, [entryId]).length > 0) {
    throw conflict("Está en un traspaso propuesto: confírmalo o recházalo antes.");
  }
  if (hasReimbursement(db, entryId)) {
    throw conflict("Está atado como devolución: desátalo antes de sacarlo del análisis.");
  }
  db.prepare("UPDATE journal_entries SET excluded_at = ? WHERE id = ?").run(now, entryId);
  // Lo que la IA o el asistente propusieran para él ya no hace falta decidirlo.
  db.prepare(
    "UPDATE category_proposals SET status = 'REJECTED', resolved_at = ? WHERE entry_id = ? AND status = 'PENDING'",
  ).run(now, entryId);
  return getEntrySummary(db, entryId);
}

/** La marca que deja `markTransfer`: solo lo marcado así se puede desmarcar desde la hoja. */
export const MANUAL_TRANSFER_NOTE = "Traspaso entre cuentas propias, marcado a mano.";

/** `POST /api/entries/:id/transfer`: es un traspaso entre cuentas propias (ni gasto ni ingreso). */
export function markTransfer(db: Db, entryId: string, now: string): EntrySummary {
  const row = getEntryRow(db, entryId);
  if (row.type === "TRANSFER") throw conflict("Ya es un traspaso entre cuentas propias.");
  if (row.status !== "POSTED" && row.status !== "RECONCILED") {
    throw conflict("El movimiento aún no está asentado: revísalo primero.");
  }
  if (selectEntryRows(db, `e.id = ? AND ${IN_PROPOSED_PAIR_SQL}`, [entryId]).length > 0) {
    throw conflict("Está en una transferencia propuesta: confírmala o recházala desde Revisión.");
  }
  if (hasReimbursement(db, entryId))
    throw conflict("Tiene una devolución enganchada: quítala antes de marcarlo como traspaso.");
  if (row.excluded_at !== null) throw conflict(EXCLUDED_CONFLICT);
  const entry = loadEntry(db, entryId);
  const [own, counterpart, ...rest] = entry?.splits ?? [];
  if (!entry || !own || !counterpart || rest.length > 0) {
    throw conflict("El movimiento tiene más de una contrapartida: no se puede marcar así.");
  }
  updateEntry(
    db,
    withChanges(entry, {
      type: "TRANSFER",
      categoryId: undefined,
      categorySource: undefined,
      ruleId: undefined,
      reviewedAt: now,
      explanation: MANUAL_TRANSFER_NOTE,
      splits: [own, { ...counterpart, accountId: TRANSFER_BRIDGE_ACCOUNT_ID }],
    }),
  );
  return getEntrySummary(db, entryId);
}

/**
 * `DELETE /api/entries/:id/transfer`: deja de ser un traspaso. Vuelve a ser un gasto o un ingreso
 * sin categoría y pasa por las reglas como cualquier otro.
 */
export function unmarkTransfer(db: Db, entryId: string, now: string): EntrySummary {
  const row = getEntryRow(db, entryId);
  if (row.type !== "TRANSFER") throw conflict("No es un traspaso.");
  const entry = loadEntry(db, entryId);
  const [own, counterpart, ...rest] = entry?.splits ?? [];
  if (!entry || !own || !counterpart || rest.length > 0) {
    throw conflict("El movimiento tiene más de una contrapartida: no se puede desmarcar así.");
  }
  // Solo lo que se marcó a mano desde la hoja: los traspasos de las reglas (aportaciones al fondo,
  // pagos de préstamos, pares deducidos o confirmados) tienen otra pata que seguiría contando, y
  // desmarcarlos descuadraría saldos sin vuelta atrás.
  if (
    entry.explanation !== MANUAL_TRANSFER_NOTE ||
    counterpart.accountId !== TRANSFER_BRIDGE_ACCOUNT_ID
  ) {
    throw conflict(
      "Este traspaso no lo marcaste a mano: se deshace desde su préstamo, su inversión o Revisión.",
    );
  }
  const outflow = own.amountCents < 0;
  updateEntry(
    db,
    withChanges(entry, {
      type: outflow ? "WITHDRAWAL" : "DEPOSIT",
      reviewedAt: now,
      explanation: "Ya no es un traspaso: desmarcado a mano.",
      splits: [
        own,
        {
          ...counterpart,
          accountId: outflow ? UNCATEGORIZED_EXPENSE_ID : UNCATEGORIZED_REVENUE_ID,
        },
      ],
    }),
  );
  applyRules(db, listRules(db), new Set([entryId]));
  return getEntrySummary(db, entryId);
}
