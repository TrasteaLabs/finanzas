/**
 * Categorías: `GET/POST/PATCH/DELETE /api/categories`. Árbol por `parentId`, con color. Una
 * categoría con movimientos, hijas o reglas no se borra: se archiva.
 */
import { Category, categoryFits } from "@finanzas/schema";
import type { CreateCategoryRequest, UpdateCategoryRequest } from "@finanzas/schema/api";
import { type Db, foldText } from "../db/db";
import { conflict, invalid, notFound } from "./errors";

interface CategoryRow {
  id: string;
  name: string;
  kind: string;
  parent_id: string | null;
  color: string;
  archived: number;
}

const toCategory = (r: CategoryRow): Category =>
  Category.parse({
    id: r.id,
    name: r.name,
    kind: r.kind,
    ...(r.parent_id === null ? {} : { parentId: r.parent_id }),
    color: r.color,
    archived: r.archived === 1,
  });

export function listCategories(db: Db): Category[] {
  const rows = db
    .prepare("SELECT * FROM categories ORDER BY position, id")
    .all() as unknown as CategoryRow[];
  return rows.map(toCategory);
}

export function findCategory(db: Db, id: string): Category | undefined {
  const row = db.prepare("SELECT * FROM categories WHERE id = ?").get(id) as
    | CategoryRow
    | undefined;
  return row ? toCategory(row) : undefined;
}

export function getCategory(db: Db, id: string): Category {
  const category = findCategory(db, id);
  if (!category) throw notFound(`No existe la categoría ${id}.`);
  return category;
}

/** Categoría que se puede asignar a un movimiento o a una regla: existe y no está archivada. */
export function assignableCategory(db: Db, id: string): Category {
  const category = findCategory(db, id);
  if (!category) throw invalid(`No existe la categoría ${id}.`);
  if (category.archived) throw invalid(`La categoría «${category.name}» está archivada.`);
  return category;
}

/**
 * Encargo 020: además de asignable, del tipo que admite el movimiento (`categoryFits`): un gasto
 * solo lleva categorías de gasto; un ingreso, cualquiera. Lo usan todos los caminos que ponen una
 * categoría a un movimiento concreto (corrección, aceptar, lote, propuestas del asistente).
 */
export function fittingCategory(db: Db, id: string, amountCents: number): Category {
  const category = assignableCategory(db, id);
  if (!categoryFits(amountCents, category.kind)) {
    throw invalid(
      `«${category.name}» es una categoría de ingreso: un gasto solo lleva categorías de gasto.`,
    );
  }
  return category;
}

function checkParent(db: Db, parentId: string, kind: Category["kind"], selfId?: string): void {
  const parent = findCategory(db, parentId);
  if (!parent) throw invalid(`No existe la categoría madre ${parentId}.`);
  if (parent.archived) throw invalid(`La categoría madre «${parent.name}» está archivada.`);
  if (parent.kind !== kind) {
    throw invalid("Una categoría y su madre tienen que ser las dos de gasto o las dos de ingreso.");
  }
  if (parent.id === selfId) throw invalid("Una categoría no puede estar dentro de sí misma.");
  // Como mucho dos niveles, grupo y detalle (encargo 001, H17). Esto también evita los ciclos.
  if (parent.parentId !== undefined) {
    throw invalid(
      `«${parent.name}» ya está dentro de otra categoría: las categorías tienen como mucho dos niveles.`,
    );
  }
  if (selfId !== undefined) {
    const { n } = db
      .prepare("SELECT COUNT(*) AS n FROM categories WHERE parent_id = ?")
      .get(selfId) as { n: number };
    if (n > 0) {
      throw invalid(
        "Esta categoría tiene categorías dentro: no puede pasar a estar dentro de otra (como mucho dos niveles).",
      );
    }
  }
}

function newCategoryId(db: Db, name: string): string {
  const base =
    foldText(name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "categoria";
  let id = base;
  for (let n = 2; findCategory(db, id); n++) id = `${base}-${n}`;
  return id;
}

export function createCategory(db: Db, request: CreateCategoryRequest): Category {
  if (request.parentId !== undefined) checkParent(db, request.parentId, request.kind);
  const id = newCategoryId(db, request.name);
  const { position } = db
    .prepare("SELECT COALESCE(MAX(position), -1) + 1 AS position FROM categories")
    .get() as { position: number };
  db.prepare(
    "INSERT INTO categories (id, name, kind, parent_id, color, position) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(id, request.name, request.kind, request.parentId ?? null, request.color, position);
  return getCategory(db, id);
}

export function updateCategory(db: Db, id: string, update: UpdateCategoryRequest): Category {
  const current = getCategory(db, id);
  if (update.parentId !== undefined && update.parentId !== null) {
    checkParent(db, update.parentId, current.kind, id);
  }
  const next = {
    name: update.name ?? current.name,
    parentId: update.parentId === undefined ? (current.parentId ?? null) : update.parentId,
    color: update.color ?? current.color,
    archived: update.archived ?? current.archived,
  };
  db.prepare(
    "UPDATE categories SET name = ?, parent_id = ?, color = ?, archived = ? WHERE id = ?",
  ).run(next.name, next.parentId, next.color, next.archived ? 1 : 0, id);
  return getCategory(db, id);
}

/** Reglas cuya acción pone esta categoría. */
function rulesUsing(db: Db, id: string): number {
  return (
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM rules WHERE json_extract(action_json, '$.categoryId') = ?",
      )
      .get(id) as { n: number }
  ).n;
}

export function deleteCategory(db: Db, id: string): void {
  const category = getCategory(db, id);
  const count = (sql: string) => (db.prepare(sql).get(id) as { n: number }).n;
  const entries = count("SELECT COUNT(*) AS n FROM journal_entries WHERE category_id = ?");
  const children = count("SELECT COUNT(*) AS n FROM categories WHERE parent_id = ?");
  const rules = rulesUsing(db, id);
  const reasons = [
    entries > 0 ? `${entries} movimiento(s)` : "",
    children > 0 ? `${children} categoría(s) hija(s)` : "",
    rules > 0 ? `${rules} regla(s)` : "",
  ].filter((r) => r !== "");
  if (reasons.length > 0) {
    throw conflict(
      `La categoría «${category.name}» tiene ${reasons.join(", ")}: no se puede borrar. Archívala en su lugar.`,
    );
  }
  db.prepare("DELETE FROM categories WHERE id = ?").run(id);
}

/** Lo que movió una fusión, por tabla. */
export interface MergeCounts {
  entries: number;
  rules: number;
  ruleProposals: number;
  categoryProposals: number;
  stagingEvents: number;
  bills: number;
  /** Categorías hijas que pasaron a colgar de la de destino. */
  children: number;
}

/** ¿Es la categoría de un préstamo (o el grupo de préstamos)? La fusión no las toca. */
export function isLoanCategory(db: Db, id: string): boolean {
  if (id === "prestamos") return true;
  return db.prepare("SELECT 1 FROM loans WHERE category_id = ?").get(id) !== undefined;
}

/**
 * Fusiona `fromId` en `intoId` sin abrir transacción (la abre quien llama): todo lo que apunta a
 * la vieja (asientos, reglas, propuestas, eventos del banco, recibos) pasa a la nueva, sus hijas
 * pasan a colgar de la nueva y la vieja se borra. No cambia ningún importe ni ningún saldo: solo
 * nombres. Se niega con las categorías de préstamo (las reconoce `loans/payments.ts`).
 */
export function mergeCategoryInto(db: Db, fromId: string, intoId: string): MergeCounts {
  const from = getCategory(db, fromId);
  const into = findCategory(db, intoId);
  if (!into) throw invalid(`No existe la categoría ${intoId}.`);
  if (from.id === into.id) throw invalid("Una categoría no se puede fusionar consigo misma.");
  if (from.kind !== into.kind) {
    throw invalid("Solo se fusionan dos categorías de gasto o dos de ingreso.");
  }
  if (into.archived) throw invalid(`La categoría «${into.name}» está archivada.`);
  if (isLoanCategory(db, from.id) || isLoanCategory(db, into.id)) {
    throw conflict(
      "Las categorías de los préstamos no se fusionan: las cuotas se reconocen por ellas.",
    );
  }
  const run = (sql: string, ...params: string[]) => Number(db.prepare(sql).run(...params).changes);

  // Las hijas de la vieja pasan a la nueva. Si la nueva era una de ellas, sube al primer nivel.
  if (into.parentId === from.id) {
    db.prepare("UPDATE categories SET parent_id = NULL WHERE id = ?").run(into.id);
  }
  const { n: childCount } = db
    .prepare("SELECT COUNT(*) AS n FROM categories WHERE parent_id = ?")
    .get(from.id) as { n: number };
  if (childCount > 0 && into.parentId !== undefined && into.parentId !== from.id) {
    throw invalid(
      `«${from.name}» tiene categorías dentro y «${into.name}» ya está dentro de otra: como mucho dos niveles.`,
    );
  }
  const children = run("UPDATE categories SET parent_id = ? WHERE parent_id = ?", into.id, from.id);

  const counts: MergeCounts = {
    entries: run(
      "UPDATE journal_entries SET category_id = ? WHERE category_id = ?",
      into.id,
      from.id,
    ),
    rules: run(
      "UPDATE rules SET action_json = json_set(action_json, '$.categoryId', ?) WHERE json_extract(action_json, '$.categoryId') = ?",
      into.id,
      from.id,
    ),
    ruleProposals: run(
      "UPDATE rule_proposals SET category_id = ? WHERE category_id = ?",
      into.id,
      from.id,
    ),
    categoryProposals: run(
      "UPDATE category_proposals SET category_id = ? WHERE category_id = ?",
      into.id,
      from.id,
    ),
    stagingEvents: run(
      "UPDATE staging_events SET category_id = ? WHERE category_id = ?",
      into.id,
      from.id,
    ),
    bills: run("UPDATE bills SET category_id = ? WHERE category_id = ?", into.id, from.id),
    children,
  };
  db.prepare("DELETE FROM categories WHERE id = ?").run(from.id);
  return counts;
}
