/**
 * Modo ensayo de la sincronización con el banco (fase 4d, se usa en 4g antes de dejarla escribir):
 *
 *   pnpm run bank-sync --dry-run [--days 90]
 *
 * Trae del banco los últimos `--days` días de cada cuenta conectada y dice, por cuenta, cuántos
 * movimientos serían nuevos, cuántos ya estaban (por fichero o por una sincronización anterior) y
 * cuántos de las fechas que ya cubren los ficheros **no** encuentran pareja, sin escribir nada.
 * Lo nuevo del último día de un fichero se cuenta aparte y no es fallo: el fichero pudo bajarse
 * antes de que el banco apuntara todo lo de ese día.
 * Sincronizar de verdad lo hace el servidor (a las 07:00 o «Sincronizar ahora»).
 *
 * Opciones: `--db <ruta>` (si no, `FINANZAS_DB_PATH`; por defecto `data/finanzas.sqlite`) y
 * `--manifest <ruta>` (si no, `FINANZAS_MANIFEST`), como `import`. Enable Banking se configura
 * con las mismas variables que el servidor (`ENABLE_BANKING_*`).
 * Código de salida: 0 sin nada sin pareja, 1 si hay algo sin pareja o un error, 2 uso incorrecto.
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadBankConfig } from "../bank/config";
import type { BankConnector } from "../bank/connector";
import { EnableBankingConnector } from "../bank/enable-banking";
import { BankService } from "../bank/service";
import { BankSync, DEFAULT_LOOKBACK_DAYS } from "../bank/sync";
import { type Db, openDb } from "../db/db";
import { loadManifestOption } from "../import/manifest";
import type { Io } from "./import";

const DEFAULT_DB = "data/finanzas.sqlite";
const DEFAULT_MANIFEST = "fixtures/inventados/manifest.json";

const USAGE = `Uso:
  bank-sync --dry-run [--days ${DEFAULT_LOOKBACK_DAYS}]
Opciones: --db <ruta> (${DEFAULT_DB}), --manifest <ruta> (${DEFAULT_MANIFEST})`;

export interface BankSyncIo extends Io {
  /** Conector a usar (los tests lo inyectan). Por defecto, el de `ENABLE_BANKING_*`. */
  connector?: BankConnector | undefined;
}

/** Ejecuta la CLI y devuelve el código de salida. No llama a `process.exit`. */
export async function main(argv: string[], io: BankSyncIo): Promise<number> {
  let values: ReturnType<typeof parse>["values"];
  try {
    values = parse(argv).values;
  } catch (error) {
    io.err(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (!values["dry-run"]) {
    io.err(
      `Solo hay modo ensayo (--dry-run): sincronizar de verdad lo hace el servidor.\n${USAGE}`,
    );
    return 2;
  }
  const days = values.days === undefined ? DEFAULT_LOOKBACK_DAYS : Number(values.days);
  if (!Number.isInteger(days) || days < 1 || days > 730) {
    io.err(`--days tiene que ser un número entero de días entre 1 y 730.\n${USAGE}`);
    return 2;
  }

  let connector = io.connector;
  if (!connector) {
    const config = loadBankConfig(io.env);
    if (!config.ok) {
      io.err(`Enable Banking sin configurar: ${config.reason}.`);
      return 1;
    }
    connector = new EnableBankingConnector({
      appId: config.config.appId,
      privateKey: config.config.privateKey,
    });
  }

  let db: Db | undefined;
  try {
    db = openDb(values.db ?? io.env.FINANZAS_DB_PATH ?? DEFAULT_DB);
    // Sin manifiesto, las cuentas salen de la base (encargo 018).
    const manifest = loadManifestOption(
      values.manifest,
      io.env.FINANZAS_MANIFEST,
      DEFAULT_MANIFEST,
      { warn: (line) => io.err(line) },
    );
    const bank = new BankService({
      db,
      connector,
      redirectUrl: "http://localhost/enable-banking/callback",
      manifest,
      now: io.now,
    });
    const report = await new BankSync({ db, bank, manifest, now: io.now }).dryRun(days);
    if (report.accounts.length === 0) {
      io.err("No hay ninguna cuenta conectada con el banco y asociada a una de tus cuentas.");
      return 1;
    }
    let problems = 0;
    io.out(`Ensayo: últimos ${days} días, sin escribir nada.`);
    for (const a of report.accounts) {
      if (a.error !== null && a.unreadable === 0) {
        problems++;
        io.out(`ERROR     ${a.accountId}: ${a.error}`);
        continue;
      }
      if (a.error !== null) {
        problems++;
        io.out(`AVISO     ${a.accountId}: ${a.error}`);
      }
      const bad = a.unmatchedInFileRange + a.fileEntriesWithoutBank;
      problems += bad;
      io.out(
        `${bad === 0 ? "OK       " : "SIN PAREJA"} ${a.accountId} (desde ${a.dateFrom}): ${a.fetched} del banco, ` +
          `${a.newCount} nuevos, ${a.matchedCount} ya estaban, ${a.ignoredCount} ignorados`,
      );
      if (bad > 0) {
        io.out(
          `  en las fechas de los ficheros: ${a.unmatchedInFileRange} del banco sin pareja en el libro, ` +
            `${a.fileEntriesWithoutBank} del libro sin pareja en el banco`,
        );
      }
      if (a.unmatchedOnFileLastDay > 0) {
        io.out(
          `  ${a.unmatchedOnFileLastDay} nuevos del último día de un fichero: se apuntaron después de ` +
            "descargarlo (no es un fallo; entrarán como nuevos)",
        );
      }
    }
    io.out(
      problems === 0
        ? "Todo lo que ya estaba por fichero encuentra pareja."
        : "Hay movimientos sin pareja: no dejes que sincronice hasta arreglarlo.",
    );
    return problems === 0 ? 0 : 1;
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
      "dry-run": { type: "boolean" },
      days: { type: "string" },
      db: { type: "string" },
      manifest: { type: "string" },
    },
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void main(process.argv.slice(2), {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    now: () => new Date().toISOString(),
    env: process.env,
  }).then((code) => {
    process.exitCode = code;
  });
}
