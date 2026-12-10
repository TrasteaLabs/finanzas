/**
 * Libro nuevo conservando lo aprendido (encargo 018):
 *
 *   pnpm run libro-nuevo --nueva <ruta.sqlite>   deja el libro nuevo en esa ruta
 *   pnpm run libro-nuevo --cambiar               lo pone en el sitio de la base, que se guarda al
 *                                                lado como `….antes-de-libro-nuevo-AAAAMMDD-HHMMSS`
 *
 * La base anterior es la de `--db` (si no, `FINANZAS_DB_PATH`; por defecto `data/finanzas.sqlite`) y
 * no se cambia. Del libro nuevo se empieza abriendo la web: sale el asistente de primera vez.
 * En Docker: `node /app/apps/api/dist/libro-nuevo.js --cambiar`, con la API parada.
 * Código de salida: 0 bien, 1 fallo, 2 uso incorrecto.
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createNewBook, type NewBookReport, swapInNewBook } from "../books/new-book";

const DEFAULT_DB = "data/finanzas.sqlite";

const USAGE = `Uso:
  libro-nuevo --nueva <ruta.sqlite>
  libro-nuevo --cambiar
Opciones: --db <ruta> (la base anterior; ${DEFAULT_DB})`;

export interface Io {
  out(line: string): void;
  err(line: string): void;
  now(): string;
  env: Record<string, string | undefined>;
}

const NAMES: Record<string, string> = {
  app_settings: "los ajustes de la app",
  alert_settings: "los de los avisos",
  assistant_profile: "el perfil escrito del asistente",
};

function printReport(r: NewBookReport, io: Io): void {
  io.out(`  ${r.categories} categorías`);
  io.out(`  ${r.rules} reglas de categoría y ${r.transferRules} de traspasos`);
  if (r.settings.length > 0) io.out(`  ${r.settings.map((s) => NAMES[s] ?? s).join(", ")}`);
  if (r.sharedAccountDropped) {
    io.out(
      "La cuenta común no se trae. Elígela otra vez en Ajustes cuando des de alta sus cuentas.",
    );
  }
  io.out(
    "Si usas un manifest.json, renómbralo antes de arrancar. Si no, sus cuentas vuelven con todo su historial y no sale el asistente.",
  );
  io.out("La conexión con el banco no se trae. Se vuelve a conectar en el último paso.");
  io.out("Abre la web y sigue los pasos para empezar.");
}

export function main(argv: string[], io: Io): number {
  let args: ReturnType<typeof parse>;
  try {
    args = parse(argv);
  } catch (error) {
    io.err((error as Error).message);
    io.err(USAGE);
    return 2;
  }
  const { nueva, cambiar } = args.values;
  if ((nueva === undefined) === (cambiar !== true)) {
    io.err(USAGE);
    return 2;
  }
  const db = args.values.db ?? (io.env.FINANZAS_DB_PATH || DEFAULT_DB);
  try {
    if (nueva !== undefined) {
      const report = createNewBook(db, nueva, io.now());
      io.out(`Libro nuevo en ${nueva}, con lo aprendido en ${db} (que no se ha tocado):`);
      printReport(report, io);
    } else {
      const { report, previousKeptAs } = swapInNewBook(db, io.now());
      io.out(`Libro nuevo en ${db}. La base anterior está, sin cambios, en ${previousKeptAs}.`);
      io.out("Se ha traído:");
      printReport(report, io);
    }
    return 0;
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      db: { type: "string" },
      nueva: { type: "string" },
      cambiar: { type: "boolean" },
    },
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2), {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    now: () => new Date().toISOString(),
    env: process.env,
  });
}
