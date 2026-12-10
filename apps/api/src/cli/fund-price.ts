/**
 * Ensayo de las fuentes del precio del fondo (encargo 003, P1):
 *
 *   pnpm run fund-price --dry-run [--days 10]
 *
 * Pide a Yahoo y al Financial Times los últimos `--days` días y enseña, de cada una, el último
 * precio y su fecha. No toca la base ni necesita claves: el precio de un fondo es público.
 * El servidor lo guarda solo, tras la sincronización de las 07:00 o al arrancar.
 * Código de salida: 0 si alguna fuente da precio, 1 si ninguna, 2 uso incorrecto.
 */
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { FUND } from "../fund/config";
import { FtNavSource, type NavSource, YahooNavSource } from "../fund/sources";
import type { Io } from "./import";

const DEFAULT_DAYS = 10;

const USAGE = `Uso:
  fund-price --dry-run [--days ${DEFAULT_DAYS}]`;

export interface FundPriceIo extends Io {
  /** Fuentes a usar (los tests inyectan las suyas). Por defecto, Yahoo y el FT. */
  sources?: NavSource[] | undefined;
}

/** `143854` → `"14,3854"`, partiendo el entero (sin pasar por decimales). */
export function formatNav(navE4: number): string {
  return `${Math.trunc(navE4 / 10_000)},${String(navE4 % 10_000).padStart(4, "0")}`;
}

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Ejecuta la CLI y devuelve el código de salida. No llama a `process.exit`. */
export async function main(argv: string[], io: FundPriceIo): Promise<number> {
  let values: ReturnType<typeof parse>["values"];
  try {
    values = parse(argv).values;
  } catch (error) {
    io.err(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  if (!values["dry-run"]) {
    io.err(`Solo hay modo ensayo (--dry-run): guardar el precio lo hace el servidor.\n${USAGE}`);
    return 2;
  }
  const days = values.days === undefined ? DEFAULT_DAYS : Number(values.days);
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    io.err(`--days tiene que ser un número entero de días entre 1 y 365.\n${USAGE}`);
    return 2;
  }
  const to = io.now().slice(0, 10);
  const from = addDays(to, -days);
  const sources = io.sources ?? [new YahooNavSource(), new FtNavSource()];

  io.out(
    `Ensayo del precio de ${FUND.name} (${FUND.isin}): del ${from} al ${to}, sin escribir nada.`,
  );
  let found = 0;
  for (const source of sources) {
    try {
      const prices = await source.fetchPrices(from, to);
      const last = prices.reduce<(typeof prices)[number] | undefined>(
        (best, p) => (best === undefined || p.date > best.date ? p : best),
        undefined,
      );
      if (last === undefined) {
        io.out(`SIN PRECIO ${source.id}: la fuente no devolvió ningún día en ese rango`);
        continue;
      }
      found++;
      io.out(
        `OK         ${source.id}: precio del ${last.date} = ${formatNav(last.navE4)} € (${prices.length} precios en el rango)`,
      );
    } catch (error) {
      io.out(`ERROR      ${source.id}: ${(error as Error).message}`);
    }
  }
  return found > 0 ? 0 : 1;
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: false,
    options: {
      "dry-run": { type: "boolean" },
      days: { type: "string" },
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
