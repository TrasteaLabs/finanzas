/**
 * Encargo 014, bloque 1: de las categorías que tenga la base a las 13 de `DEFAULT_CATEGORIES`,
 * fusionando por nombre con `mergeCategoryInto` (la misma operación que «Fusionar con…» de la web).
 *
 * - Cada categoría de destino se busca por su `id` por defecto; si no está, por su nombre (en el
 *   primer nivel, del mismo tipo); si tampoco, se renombra la primera de sus fuentes que exista, y
 *   si no hay ninguna, se crea. Queda en el primer nivel, con el nombre y el color por defecto.
 * - Las fuentes (lista `SOURCES`, por nombre sin acentos ni mayúsculas) se fusionan en su destino.
 * - Las de préstamo no se tocan nunca. Lo que no esté en el mapa tampoco: sale en el informe.
 *
 * Idempotente: una segunda pasada no encuentra fuentes y no cambia nada. Con `dryRun` hace todo
 * dentro de una transacción que se deshace al acabar, así el informe es el de verdad.
 */
import { type Db, foldText } from "../db/db";
import { DEFAULT_CATEGORIES } from "../db/migrations";
import { type MergeCounts, mergeCategoryInto } from "./categories";

/** Destino (id por defecto) ← nombres de las categorías que se fusionan en él, en orden. */
export const SOURCES: Readonly<Record<string, readonly string[]>> = {
  casa: ["Casa", "Vivienda", "Suministros", "Bricolaje y reforma", "Hogar", "Hipoteca"],
  transporte: ["Transporte", "Gasolina", "Aparcamiento", "Transporte urbano"],
  "ocio-viajes": [
    "Ocio y suscripciones",
    "Ocio",
    "Viajes",
    "Trenes y vuelos",
    "Alojamiento",
    "Deporte",
    "Gimnasio",
    "Pádel",
  ],
  salud: ["Salud", "Farmacia", "Médicos", "Cuidado personal", "Peluquería"],
  compras: ["Compras", "Ropa", "Otras compras"],
  "seguros-impuestos": ["Seguros", "Impuestos y comisiones"],
  otros: ["Otros", "Varios"],
  "otros-ingresos": ["Otros ingresos", "Intereses", "Reembolsos", "Ayudas y prestaciones"],
};

/** Hijas que se quedan como hijas (por id de la madre). */
const KEPT_CHILDREN: Readonly<Record<string, readonly string[]>> = {
  comida: ["Supermercado", "Restaurantes"],
};

export interface SimplifyStep {
  /** Nombre de la categoría que se fusionó y de la que la recibe. */
  from: string;
  into: string;
  counts: MergeCounts;
}

export interface SimplifyReport {
  dryRun: boolean;
  /** Categorías de destino creadas o renombradas (nombre antes → después). */
  created: string[];
  renamed: Array<{ from: string; to: string }>;
  merged: SimplifyStep[];
  /** Categorías que no estaban en el mapa y no se han tocado (fuera de préstamos). */
  untouched: string[];
  /** Categorías de primer nivel al acabar (sin contar las de préstamo). */
  topLevel: number;
}

interface Row {
  id: string;
  name: string;
  kind: "EXPENSE" | "INCOME";
  parent_id: string | null;
}

const key = (name: string) => foldText(name.trim());

function rows(db: Db): Row[] {
  return db
    .prepare("SELECT id, name, kind, parent_id FROM categories ORDER BY position, id")
    .all() as unknown as Row[];
}

function loanIds(db: Db): Set<string> {
  const ids = (
    db.prepare("SELECT category_id AS id FROM loans").all() as Array<{ id: string }>
  ).map((r) => r.id);
  return new Set(["prestamos", ...ids]);
}

/** ¿Cuelga del grupo de préstamos, o es uno de ellos? */
function inLoans(row: Row, loans: Set<string>): boolean {
  return loans.has(row.id) || row.parent_id === "prestamos";
}

function simplify(db: Db): Omit<SimplifyReport, "dryRun"> {
  const loans = loanIds(db);
  const report: Omit<SimplifyReport, "dryRun"> = {
    created: [],
    renamed: [],
    merged: [],
    untouched: [],
    topLevel: 0,
  };
  const candidates = () => rows(db).filter((r) => !inLoans(r, loans));
  const byName = (name: string, kind: Row["kind"]) =>
    candidates().filter((r) => r.kind === kind && key(r.name) === key(name));

  /** Ids de las categorías que han quedado como destino (una renombrada conserva su id). */
  const targetIds = new Set<string>();
  for (const [position, target] of DEFAULT_CATEGORIES.entries()) {
    if (target.parentId !== undefined || target.id === "prestamos") continue;
    const sources = SOURCES[target.id] ?? [];
    // 1. El destino: por id, por nombre en el primer nivel, o la primera fuente que exista.
    let into: Row | undefined = candidates().find((r) => r.id === target.id);
    into ??= byName(target.name, target.kind).find((r) => r.parent_id === null);
    into ??= sources.flatMap((s) => byName(s, target.kind))[0];
    if (into === undefined) {
      db.prepare(
        "INSERT INTO categories (id, name, kind, parent_id, color, position) VALUES (?, ?, ?, NULL, ?, ?)",
      ).run(target.id, target.name, target.kind, target.color, position);
      report.created.push(target.name);
      into = { id: target.id, name: target.name, kind: target.kind, parent_id: null };
    } else {
      if (into.name !== target.name) report.renamed.push({ from: into.name, to: target.name });
      db.prepare(
        "UPDATE categories SET name = ?, parent_id = NULL, color = ?, archived = 0, position = ? WHERE id = ?",
      ).run(target.name, target.color, position, into.id);
    }
    targetIds.add(into.id);
    // 2. Las fuentes, de una en una (las hijas de un grupo fusionado pasan al destino y, si están
    // en la lista, se fusionan después).
    for (const name of sources) {
      for (const source of byName(name, target.kind)) {
        if (source.id === into.id) continue;
        const counts = mergeCategoryInto(db, source.id, into.id);
        report.merged.push({ from: source.name, into: target.name, counts });
      }
    }
  }

  // Hijas que se quedan, en su orden; el resto de categorías, sin tocar.
  for (const [parentId, names] of Object.entries(KEPT_CHILDREN)) {
    names.forEach((name, i) => {
      db.prepare("UPDATE categories SET position = ? WHERE parent_id = ? AND name = ?").run(
        i,
        parentId,
        name,
      );
    });
  }
  const kept = new Set(Object.values(KEPT_CHILDREN).flat().map(key));
  for (const r of candidates()) {
    const isTarget = targetIds.has(r.id) && r.parent_id === null;
    const isKeptChild =
      r.parent_id !== null && KEPT_CHILDREN[r.parent_id] !== undefined && kept.has(key(r.name));
    if (!isTarget && !isKeptChild) report.untouched.push(r.name);
  }
  const loansPosition = DEFAULT_CATEGORIES.findIndex((c) => c.id === "prestamos");
  db.prepare("UPDATE categories SET position = ? WHERE id = 'prestamos'").run(loansPosition);
  report.topLevel = rows(db).filter((r) => r.parent_id === null).length;
  return report;
}

/** Ordena las categorías. Con `dryRun`, todo se deshace al acabar (el informe es el real). */
export function simplifyCategories(db: Db, options: { dryRun: boolean }): SimplifyReport {
  db.exec("BEGIN");
  try {
    const report = simplify(db);
    db.exec(options.dryRun ? "ROLLBACK" : "COMMIT");
    return { dryRun: options.dryRun, ...report };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
