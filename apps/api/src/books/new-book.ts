/**
 * Libro nuevo conservando lo aprendido (encargo 018). Crea una base vacía y copia de la anterior
 * solo lo que no depende de los movimientos: las categorías, las reglas (las de categoría, que nacen
 * de las correcciones, y las de traspasos «concepto → cuenta»), los ajustes de la app, los de los
 * avisos y el perfil escrito del asistente. Ni cuentas, ni asientos, ni préstamos, ni recibos.
 *
 * La base anterior se abre en solo lectura y no se migra: queda tal cual estaba, byte a byte.
 */
import { existsSync, renameSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { AppSettings, DEFAULT_APP_SETTINGS } from "@finanzas/schema";
import { type Db, inTransaction, openDb, SchemaVersionError, schemaVersion } from "../db/db";
import { MIGRATIONS } from "../db/migrations";

export interface NewBookReport {
  categories: number;
  rules: number;
  transferRules: number;
  /** Qué ajustes se han traído (nombres de tabla), para contarlo. */
  settings: string[];
  /** La cuenta común de los ajustes no se trae: su cuenta no existe en el libro nuevo. */
  sharedAccountDropped: boolean;
}

export class NewBookError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NewBookError";
  }
}

const LATEST = MIGRATIONS.at(-1)?.version ?? 0;

function hasTable(db: DatabaseSync, name: string): boolean {
  return (
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !==
    undefined
  );
}

type Value = string | number | null;

const CATEGORY_COLUMNS = ["id", "name", "kind", "parent_id", "color", "archived", "position"];
const RULE_COLUMNS = [
  "id",
  "priority",
  "match_json",
  "action_json",
  "origin",
  "created_at",
  "enabled",
];
const TRANSFER_COLUMNS = ["id", "pattern", "from_bank", "to_account_id", "active", "created_at"];

/** Las filas de `table`, cada una con los valores de `columns` en ese orden. */
function select(db: DatabaseSync, table: string, columns: string[]): Value[][] {
  const all = db.prepare(`SELECT ${columns.join(", ")} FROM ${table}`).all() as Record<
    string,
    Value
  >[];
  return all.map((r) => columns.map((c) => r[c] ?? null));
}

function insertAll(db: Db, table: string, columns: string[], values: Value[][], tail = ""): void {
  const insert = db.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")}) ${tail}`,
  );
  for (const row of values) insert.run(...row);
}

/** Las categorías, cada madre antes que sus hijas (la clave ajena lo exige). */
function parentsFirst(categories: Value[][]): Value[][] {
  const byId = new Map(categories.map((c) => [c[0], c]));
  const depth = (c: Value[], seen = 0): number => {
    const parent = c[3] === null ? undefined : byId.get(c[3]);
    return parent === undefined || seen > categories.length ? 0 : 1 + depth(parent, seen + 1);
  };
  return [...categories].sort((a, b) => depth(a) - depth(b));
}

/** Abre la base anterior sin escribir en ella y comprueba que es de Finanzas y de esta versión o antes. */
export function openPrevious(path: string): DatabaseSync {
  if (!existsSync(path)) throw new NewBookError(`No existe la base anterior: ${path}`);
  const db = new DatabaseSync(path, { readOnly: true });
  const version = schemaVersion(db);
  if (version > LATEST) {
    db.close();
    throw new SchemaVersionError(
      `La base anterior tiene la versión de esquema ${version}, más nueva que la de esta aplicación (${LATEST}). Actualiza la aplicación.`,
    );
  }
  if (!hasTable(db, "categories") || !hasTable(db, "rules")) {
    db.close();
    throw new NewBookError(
      `${path} no parece una base de Finanzas (no tiene categorías ni reglas).`,
    );
  }
  return db;
}

/** Copia lo aprendido de `from` a `to`, que tiene que ser una base recién creada. */
export function copyLearned(from: DatabaseSync, to: Db, now: string): NewBookReport {
  const used = to.prepare("SELECT COUNT(*) AS n FROM journal_entries").get() as { n: number };
  if (used.n > 0) throw new NewBookError("El libro nuevo tiene que estar vacío.");

  const categories = parentsFirst(select(from, "categories", CATEGORY_COLUMNS));
  const rules = select(from, "rules", RULE_COLUMNS);
  const transferRules = hasTable(from, "transfer_rules")
    ? select(from, "transfer_rules", TRANSFER_COLUMNS)
    : [];
  const report: NewBookReport = {
    categories: categories.length,
    rules: rules.length,
    transferRules: transferRules.length,
    settings: [],
    sharedAccountDropped: false,
  };

  inTransaction(to, () => {
    // Las categorías de serie de la base nueva dejan sitio a las de la anterior, tal cual (mismos
    // identificadores: las reglas apuntan a ellos).
    to.exec("DELETE FROM categories");
    insertAll(to, "categories", CATEGORY_COLUMNS, categories);
    insertAll(to, "rules", RULE_COLUMNS, rules);
    // Las de serie ya están en la base nueva: se quedan con el texto y el estado de la anterior.
    insertAll(
      to,
      "transfer_rules",
      TRANSFER_COLUMNS,
      transferRules,
      `ON CONFLICT (id) DO UPDATE SET pattern = excluded.pattern, from_bank = excluded.from_bank,
         to_account_id = excluded.to_account_id, active = excluded.active`,
    );
    // La de los PIAS sigue a su cuenta (como al darla de alta o quitarla): aún no hay ninguna.
    to.exec(
      "UPDATE transfer_rules SET active = 0 WHERE id = 'tr_pias' AND NOT EXISTS (SELECT 1 FROM accounts WHERE id = 'bbva-pias')",
    );

    if (hasTable(from, "app_settings")) {
      const row = from.prepare("SELECT json FROM app_settings WHERE id = 1").get() as
        | { json: string }
        | undefined;
      if (row !== undefined) {
        const parsed = AppSettings.safeParse(JSON.parse(row.json));
        const previous = parsed.success ? parsed.data : DEFAULT_APP_SETTINGS;
        report.sharedAccountDropped = previous.sharedAccountId !== null;
        // Se vuelve a pasar por el asistente, y la cuenta común se elige otra vez cuando exista.
        const next = { ...previous, sharedAccountId: null, start: null };
        to.prepare("INSERT INTO app_settings (id, json, updated_at) VALUES (1, ?, ?)").run(
          JSON.stringify(next),
          now,
        );
        report.settings.push("app_settings");
      }
    }
    for (const table of ["alert_settings", "assistant_profile"] as const) {
      if (!hasTable(from, table)) continue;
      const column = table === "assistant_profile" ? "written" : "json";
      const row = from.prepare(`SELECT ${column} AS value FROM ${table} WHERE id = 1`).get() as
        | { value: string }
        | undefined;
      if (row === undefined) continue;
      to.prepare(`INSERT INTO ${table} (id, ${column}, updated_at) VALUES (1, ?, ?)`).run(
        row.value,
        now,
      );
      report.settings.push(table);
    }
  });
  return report;
}

/** Crea el libro nuevo en `newPath` (que no puede existir) a partir de la base de `previousPath`. */
export function createNewBook(previousPath: string, newPath: string, now: string): NewBookReport {
  if (existsSync(newPath)) throw new NewBookError(`Ya existe ${newPath} y no lo piso.`);
  const from = openPrevious(previousPath);
  try {
    const to = openDb(newPath);
    try {
      return copyLearned(from, to, now);
    } finally {
      to.close();
    }
  } finally {
    from.close();
  }
}

/** `AAAAMMDD-HHMMSS` en UTC, para los nombres de las copias. */
export function stamp(now: string): string {
  return now.slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
}

/**
 * `--cambiar`: el libro nuevo se pone en el sitio de la base anterior, y la anterior se guarda al
 * lado con otro nombre, sin tocar su contenido. Con el servidor parado: si la anterior tiene cambios
 * a medio guardar (`-wal` con algo), no se hace nada.
 */
export function swapInNewBook(
  dbPath: string,
  now: string,
): { report: NewBookReport; previousKeptAs: string } {
  const wal = `${dbPath}-wal`;
  if (existsSync(wal) && statSync(wal).size > 0) {
    throw new NewBookError(
      "La base tiene cambios a medio guardar. Para antes el servidor (o la orden que la esté usando) y vuelve a probar.",
    );
  }
  const suffix = stamp(now);
  const keptAs = `${dbPath}.antes-de-libro-nuevo-${suffix}`;
  const fresh = `${dbPath}.nuevo-${suffix}`;
  if (existsSync(keptAs)) throw new NewBookError(`Ya existe ${keptAs} y no lo piso.`);
  const report = createNewBook(dbPath, fresh, now);
  renameSync(dbPath, keptAs);
  for (const side of ["-wal", "-shm"]) {
    if (existsSync(`${dbPath}${side}`)) renameSync(`${dbPath}${side}`, `${keptAs}${side}`);
  }
  renameSync(fresh, dbPath);
  return { report, previousKeptAs: keptAs };
}
