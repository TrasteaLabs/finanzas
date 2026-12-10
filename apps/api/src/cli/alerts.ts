/**
 * El ensayo de Avisos (encargo 008, P2; H15):
 *
 *   pnpm run avisos --ensayo [--db <ruta>] [--meses 12]
 *
 * Recorre los últimos meses día a día, como si el móvil preguntara a la hora de abrir la ventana, y
 * dice cuántos avisos habría creado de cada tipo y cuántas notificaciones habrían sonado al mes.
 * Solo imprime recuentos (nunca importes ni nombres) y no apunta nada: usa avisos en memoria.
 * Si la base es de una versión anterior, `openDb` la lleva a la última, como el resto de la CLI:
 * nunca la apuntes a la base real desde fuera del contenedor (la subiría de versión antes del despliegue).
 * Código de salida: 0 bien, 1 error, 2 uso incorrecto.
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dryRun } from "../alerts/dry-run";
import { madridClock } from "../bank/schedule";
import { type Db, openDb } from "../db/db";
import type { Io } from "./import";

const DEFAULT_DB = "data/finanzas.sqlite";

const USAGE = `Uso:
  avisos --ensayo [--meses 12]
Opciones: --db <ruta> (${DEFAULT_DB})`;

/** Ejecuta la CLI y devuelve el código de salida. No llama a `process.exit`. */
export function main(argv: string[], io: Io): number {
  let values: ReturnType<typeof parse>["values"];
  try {
    values = parse(argv).values;
  } catch (error) {
    io.err(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (!values.ensayo) {
    io.err(`Solo hay modo ensayo (--ensayo): los avisos los calcula el servidor.\n${USAGE}`);
    return 2;
  }
  const months = values.meses === undefined ? 12 : Number(values.meses);
  if (!Number.isInteger(months) || months < 1 || months > 12) {
    io.err(`--meses tiene que ser un número entero entre 1 y 12.\n${USAGE}`);
    return 2;
  }

  let db: Db | undefined;
  try {
    db = openDb(values.db ?? io.env.FINANZAS_DB_PATH ?? DEFAULT_DB);
    const today = madridClock(Date.parse(io.now())).date;
    const result = dryRun(db, today, months);
    io.out(`Ensayo de ${months} meses hasta ${today}, sin apuntar nada.`);
    io.out("mes       notif.  " + Object.keys(result.byType).join("  "));
    for (const m of result.months) {
      io.out(
        `${m.month}  ${String(m.notifications).padStart(6)}  ` +
          Object.values(m.byType)
            .map((n) => String(n).padStart(2))
            .join("  "),
      );
    }
    io.out(`Notificaciones al mes (de media): ${result.avgNotifications.toFixed(1)}`);
    io.out(`No recorre: ${result.skipped.join(", ")} (el neto de un día pasado no es fiable).`);
    return 0;
  } catch (error) {
    io.err(`Error: ${(error as Error).message}`);
    return 1;
  } finally {
    db?.close();
  }
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      ensayo: { type: "boolean" },
      meses: { type: "string" },
      db: { type: "string" },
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
