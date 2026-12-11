/**
 * CLI de importación (fase 1):
 *
 *   pnpm run import <fichero> [--account <id>]   importa un extracto
 *   pnpm run import --verify <saldos.json>       compara saldos calculados y reales
 *   pnpm run import --stats                      cuenta cuentas, eventos y asientos
 *   pnpm run import --simplify-categories [--dry-run]   de las categorías de hoy a las 13 (014)
 *
 * Opciones comunes: `--db <ruta>` (si no, `FINANZAS_DB_PATH`; por defecto `data/finanzas.sqlite`)
 * y `--manifest <ruta>` (si no, `FINANZAS_MANIFEST`; por defecto `fixtures/inventados/manifest.json`),
 * las mismas variables que el servidor.
 * Código de salida: 0 todo bien, 1 fallo (error o saldos que no cuadran), 2 uso incorrecto.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatCents, TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import { type SimplifyReport, simplifyCategories } from "../books/simplify-categories";
import { type Db, openDb } from "../db/db";
import { importStatement } from "../import/importer";
import { computeBalances, loadAccounts, stats } from "../import/ledger";
import { loadManifestOption } from "../import/manifest";
import { loadSaldos, verifyBalances } from "../import/verify";
import { withDbAccounts } from "../setup/defs";

const DEFAULT_DB = "data/finanzas.sqlite";
const DEFAULT_MANIFEST = "fixtures/inventados/manifest.json";

const USAGE = `Uso:
  import <fichero> [--account <id>]
  import --verify <saldos.json>
  import --stats
  import --simplify-categories [--dry-run]
Opciones: --db <ruta> (${DEFAULT_DB}), --manifest <ruta> (${DEFAULT_MANIFEST})`;

export interface Io {
  out(line: string): void;
  err(line: string): void;
  /** Instante actual (ISO). */
  now(): string;
  env: Record<string, string | undefined>;
}

function printBalances(db: Db, io: Io): void {
  const balances = computeBalances(db);
  for (const account of loadAccounts(db)) {
    if (account.type !== "ASSET" && account.type !== "LIABILITY") continue;
    if (account.id === TRANSFER_BRIDGE_ACCOUNT_ID) continue;
    io.out(`  ${account.id}: ${formatCents(balances.get(account.id) ?? 0)}`);
  }
}

/** Informe de `--simplify-categories`: nombres de categorías y recuentos, ningún movimiento. */
function printSimplify(r: SimplifyReport, io: Io): void {
  io.out(r.dryRun ? "Ensayo (no se ha guardado nada):" : "Categorías simplificadas:");
  for (const name of r.created) io.out(`  creada     ${name}`);
  for (const { from, to } of r.renamed) io.out(`  renombrada ${from} → ${to}`);
  for (const { from, into, counts: c } of r.merged) {
    io.out(
      `  fusionada  ${from} → ${into}: ${c.entries} movimientos, ${c.rules} reglas, ${c.categoryProposals + c.ruleProposals} propuestas, ${c.stagingEvents} eventos, ${c.bills} recibos, ${c.children} hijas`,
    );
  }
  for (const name of r.untouched) io.out(`  sin tocar  ${name}`);
  if (r.merged.length === 0 && r.created.length === 0 && r.renamed.length === 0) {
    io.out("  Nada que cambiar.");
  }
  io.out(`Categorías de primer nivel: ${r.topLevel}`);
}

/** Ejecuta la CLI y devuelve el código de salida. No llama a `process.exit`. */
export function main(argv: string[], io: Io): number {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.err(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const simplify = values["simplify-categories"] === true;
  const modes = [
    positionals.length > 0,
    values.verify !== undefined,
    values.stats === true,
    simplify,
  ];
  if (modes.filter(Boolean).length !== 1 || positionals.length > 1) {
    io.err(`Indica un fichero, --verify, --stats o --simplify-categories (solo uno).\n${USAGE}`);
    return 2;
  }
  if (values["dry-run"] === true && !simplify) {
    io.err(`--dry-run solo vale con --simplify-categories.\n${USAGE}`);
    return 2;
  }

  const dbPath = values.db ?? io.env.FINANZAS_DB_PATH ?? DEFAULT_DB;
  let db: Db | undefined;
  try {
    db = openDb(dbPath);

    if (values.stats) {
      const s = stats(db);
      io.out(`cuentas: ${s.accounts}`);
      io.out(`eventos: ${s.stagingEvents}`);
      io.out(`asientos: ${s.entries}`);
      io.out(`lotes: ${s.batches}`);
      for (const a of s.entriesByAccount) io.out(`  ${a.accountId}: ${a.entries} asientos`);
      return 0;
    }

    if (values["simplify-categories"]) {
      printSimplify(simplifyCategories(db, { dryRun: values["dry-run"] === true }), io);
      return 0;
    }

    const fileManifest = loadManifestOption(
      values.manifest,
      io.env.FINANZAS_MANIFEST,
      DEFAULT_MANIFEST,
      { warn: (line) => io.err(line) },
    );

    if (values.verify !== undefined) {
      if (fileManifest === undefined) {
        io.err("--verify necesita un manifiesto (--manifest o FINANZAS_MANIFEST).");
        return 2;
      }
      const report = verifyBalances(db, fileManifest, loadSaldos(values.verify));
      for (const l of report.lines) {
        const actual = l.actualCents === undefined ? "sin importar" : formatCents(l.actualCents);
        const diff =
          l.actualCents === undefined
            ? ""
            : ` (diferencia ${formatCents(l.actualCents - l.expectedCents)})`;
        io.out(
          l.ok
            ? `OK        ${l.accountId}: ${actual} a ${l.asOf}`
            : `DESCUADRE ${l.accountId}: calculado ${actual}, real ${formatCents(l.expectedCents)} a ${l.asOf}${diff}`,
        );
      }
      for (const e of report.excluded) io.out(`EXCLUIDA  ${e.accountId}: ${e.reason}`);
      for (const id of report.missingReference) {
        io.out(`SIN SALDO REAL ${id}: no aparece en el fichero de saldos`);
      }
      for (const file of report.skipped) io.out(`omitido   ${file}: sin extracto en el manifiesto`);
      io.out(report.ok ? "Todos los saldos coinciden." : "Hay saldos que no cuadran.");
      return report.ok ? 0 : 1;
    }

    // Las cuentas del manifiesto y las dadas de alta desde la app (encargo 018).
    const manifest = withDbAccounts(db, fileManifest);
    if (manifest === undefined) {
      io.err("No hay ninguna cuenta: añade una desde la web o indica un manifiesto.");
      return 1;
    }
    const file = positionals[0] as string;
    const report = importStatement(db, {
      bytes: new Uint8Array(readFileSync(file)),
      fileName: basename(file),
      accountId: values.account,
      manifest,
      now: io.now(),
    });
    io.out(
      `${report.fileName} (${report.parserId})${report.firstTime ? "" : " — ya importado antes"}`,
    );
    for (const a of report.accounts) {
      io.out(
        `  ${a.accountId}: ${a.newCount} nuevos, ${a.duplicateCount} repetidos, ${a.ignoredCount} ignorados`,
      );
    }
    if (report.categorizedCount > 0) {
      io.out(`  ${report.categorizedCount} categorizados por reglas`);
    }
    if (report.transfersProposed > 0) {
      io.out(`  ${report.transfersProposed} transferencias propuestas (revísalas en la cola)`);
    }
    for (const w of report.warnings) io.err(`  aviso: ${w}`);
    io.out("Saldo resultante:");
    printBalances(db, io);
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
    allowPositionals: true,
    options: {
      account: { type: "string" },
      verify: { type: "string" },
      stats: { type: "boolean" },
      "simplify-categories": { type: "boolean" },
      "dry-run": { type: "boolean" },
      db: { type: "string" },
      manifest: { type: "string" },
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
