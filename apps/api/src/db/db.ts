/**
 * Base de datos SQLite del servidor y de la CLI (`data/finanzas.sqlite` por defecto).
 *
 * Usa `node:sqlite` (incluido en Node ≥ 22.13): sin dependencia nativa que compilar. El SQL se
 * escribe a mano (ADR-0005) a partir de los tipos de `@finanzas/schema`; el libro se lee de
 * vuelta validándolo con esos mismos esquemas. El esquema lo crean las migraciones de
 * `migrations.ts`.
 */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { collapseRepeats } from "../bills/names";
import { MIGRATIONS, type Migration } from "./migrations";

export type Db = DatabaseSync;

/** Milisegundos que espera una escritura si otro proceso (la CLI) tiene la base bloqueada. */
const BUSY_TIMEOUT_MS = 5000;

export class SchemaVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaVersionError";
  }
}

export function schemaVersion(db: Db): number {
  return (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
}

/**
 * Aplica las migraciones pendientes, cada una en su transacción: si una falla, esa no deja nada
 * aplicado (ni tablas ni `user_version`) y se lanza el error.
 */
export function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): void {
  // Las migraciones pueden usar las funciones SQL propias (V19: `collapse_repeats`), también las
  // que se corren sobre una base abierta sin `openDb`.
  registerFunctions(db);
  const first = migrations[0]?.version ?? 1;
  const latest = migrations.at(-1)?.version ?? 0;
  const current = schemaVersion(db);
  if (current !== 0 && current < first) {
    throw new SchemaVersionError(
      `La base de datos es de la fase 1 (versión de esquema ${current}) y no se puede migrar. ` +
        "Bórrala y vuelve a importar los extractos.",
    );
  }
  if (current > latest) {
    throw new SchemaVersionError(
      `La base de datos tiene la versión de esquema ${current}, más nueva que la de esta aplicación (${latest}). Actualiza la aplicación.`,
    );
  }
  for (const m of migrations) {
    if (m.version <= current) continue;
    inTransaction(db, () => {
      db.exec(m.sql);
      db.exec(`PRAGMA user_version = ${m.version}`);
    });
  }
}

/** Texto en mayúsculas y sin acentos, para buscar sin distinguirlos. */
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
}

/** Funciones SQL propias: `fold(texto)` = `foldText` (SQLite no sabe quitar acentos). */
function registerFunctions(db: Db): void {
  db.function("fold", { deterministic: true }, (value) =>
    typeof value === "string" ? foldText(value) : value,
  );
  // `collapse_repeats(texto)` = `collapseRepeats` (la usa la migración 19). Una vez publicada V19
  // NO SE QUITA NUNCA: una base nueva repite todas las migraciones y SQLite falla al preparar una
  // función que no existe.
  db.function("collapse_repeats", { deterministic: true }, (value) =>
    typeof value === "string" ? collapseRepeats(value) : value,
  );
}

/** Abre (o crea) la base de datos y la deja en la última versión. `":memory:"` para pruebas. */
export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    db.exec("PRAGMA journal_mode = WAL");
    db.exec("PRAGMA foreign_keys = ON");
    registerFunctions(db);
    migrate(db);
  } catch (error) {
    db.close();
    if (error instanceof SchemaVersionError) {
      throw new SchemaVersionError(`${path}: ${error.message}`);
    }
    throw error;
  }
  return db;
}

/** Ejecuta `fn` dentro de una transacción: si lanza, no se escribe nada. */
export function inTransaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
