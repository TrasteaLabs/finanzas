/**
 * «Deshacer» lo que actúa al primer toque (encargo 023): elegir categoría en «Por decidir»,
 * aceptar un grupo entero y «No es un recibo». Cada acción deja apuntado cómo se vuelve atrás; la
 * respuesta lleva su id y `POST /api/undo/:id` lo hace.
 *
 * Se guarda en memoria y solo lo último: el botón dura lo que un aviso en pantalla. Si el servidor
 * se reinicia en medio, dice que ya no se puede, y no pasa nada más.
 */
import { randomUUID } from "node:crypto";
import type { Rule } from "@finanzas/schema";
import type { Db } from "../db/db";
import { loadEntry, updateEntry } from "../import/ledger";
import { withChanges } from "./entries";
import { conflict, notFound } from "./errors";
import { listRules, writeRule } from "./rules";

/** Vuelve atrás una acción; lanza (y no cambia nada) si lo de entonces ya no está igual. */
export type Undo = () => void;

/** Cuántas acciones se recuerdan. */
const KEEP = 20;

export interface UndoStore {
  /** Guarda cómo se deshace y devuelve su id. */
  keep(undo: Undo): string;
  /** Lo deshace; una sola vez. Va dentro de la transacción de quien llama. */
  run(id: string): void;
}

export function createUndoStore(): UndoStore {
  const steps = new Map<string, Undo>();
  return {
    keep(undo) {
      const id = randomUUID();
      steps.set(id, undo);
      for (const old of [...steps.keys()].slice(0, -KEEP)) steps.delete(old);
      return id;
    },
    run(id) {
      const undo = steps.get(id);
      if (!undo) throw notFound("Eso ya no se puede deshacer.");
      undo();
      steps.delete(id);
    },
  };
}

/** Lo que una corrección cambia de un movimiento: nunca su importe, su fecha ni sus apuntes. */
interface EntryState {
  id: string;
  category_id: string | null;
  category_source: string | null;
  rule_id: string | null;
  reviewed_at: string | null;
  explanation: string | null;
}
interface ProposalState {
  id: string;
  status: string;
  resolved_at: string | null;
}

/** Una fila antes y después de la acción; `null` si no existía. */
interface Change<T> {
  before: T | null;
  after: T | null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const readEntries = (db: Db) =>
  db
    .prepare(
      `SELECT id, category_id, category_source, rule_id, reviewed_at, explanation
       FROM journal_entries`,
    )
    .all() as unknown as EntryState[];
const readProposals = (db: Db) =>
  db
    .prepare("SELECT id, status, resolved_at FROM category_proposals")
    .all() as unknown as ProposalState[];

/** Las filas que la acción ha tocado, por id. */
function changes<T extends { id: string }>(
  before: readonly T[],
  after: readonly T[],
): Map<string, Change<T>> {
  const old = new Map(before.map((r) => [r.id, r]));
  const out = new Map<string, Change<T>>();
  for (const r of after) {
    const b = old.get(r.id) ?? null;
    if (!same(b, r)) out.set(r.id, { before: b, after: r });
    old.delete(r.id);
  }
  for (const [id, b] of old) out.set(id, { before: b, after: null });
  return out;
}

/** Si algo de lo que se tocó ha cambiado después, no se deshace a medias. */
function checkUntouched<T extends { id: string }>(
  now: readonly T[],
  touched: Map<string, Change<T>>,
): void {
  const current = new Map(now.map((r) => [r.id, r]));
  for (const [id, { after }] of touched) {
    if (!same(current.get(id) ?? null, after)) {
      throw conflict("Ya no se puede deshacer: algo de eso ha cambiado después.");
    }
  }
}

/**
 * Hace una corrección y apunta cómo volver atrás: categorías, quién las puso, reglas y propuestas
 * quedan como estaban. Compara el antes y el después en vez de saberse cada paso de la corrección,
 * así vale igual para un comercio, un grupo entero o una propuesta aceptada.
 */
export function withUndo<T>(db: Db, action: () => T): { result: T; undo: Undo } {
  const before = { entries: readEntries(db), rules: listRules(db), proposals: readProposals(db) };
  const result = action();
  const entries = changes(before.entries, readEntries(db));
  const rules = changes<Rule>(before.rules, listRules(db));
  const proposals = changes(before.proposals, readProposals(db));

  const undo = () => {
    checkUntouched(readEntries(db), entries);
    checkUntouched(listRules(db), rules);
    checkUntouched(readProposals(db), proposals);
    // Las reglas de antes, primero: los movimientos pueden apuntar a ellas. Las nuevas, al final.
    for (const { before: rule } of rules.values()) if (rule) writeRule(db, rule);
    for (const [id, { before: was }] of entries) {
      const entry = loadEntry(db, id);
      if (!entry || !was) continue;
      updateEntry(
        db,
        withChanges(entry, {
          categoryId: was.category_id ?? undefined,
          categorySource: was.category_source ?? undefined,
          ruleId: was.rule_id ?? undefined,
          reviewedAt: was.reviewed_at ?? undefined,
          explanation: was.explanation ?? undefined,
        }),
      );
    }
    const restore = db.prepare(
      "UPDATE category_proposals SET status = ?, resolved_at = ? WHERE id = ?",
    );
    for (const [id, { before: was }] of proposals) {
      if (was) restore.run(was.status, was.resolved_at, id);
    }
    const remove = db.prepare("DELETE FROM rules WHERE id = ?");
    for (const [id, { before: rule }] of rules) if (!rule) remove.run(id);
  };
  return { result, undo };
}
