import { CsvImportConfig } from "@finanzas/schema";
import type { ParseResult, StatementInput, StatementParser } from "./common";
import bbvaCuenta from "./csv/bbva-cuenta.json";
import bbvaCuentaFechaValor from "./csv/bbva-cuenta-fecha-valor.json";
import bbvaPias from "./csv/bbva-pias.json";
import { matchScore, parseWithConfig } from "./csv/generic";
import myinvestor from "./csv/myinvestor.json";
import { norma43Parser } from "./norma43";

/**
 * Configuraciones por banco. Añadir un banco = añadir un JSON aquí, sin tocar el motor.
 * BBVA da la cuenta en dos variantes: el extracto completo llama "F.Valor" a la fecha valor y la
 * descarga filtrada por fechas, "Fecha valor". El resto es igual y las huellas coinciden.
 */
export const csvConfigs: readonly CsvImportConfig[] = [
  bbvaCuenta,
  bbvaCuentaFechaValor,
  bbvaPias,
  myinvestor,
].map((c) => CsvImportConfig.parse(c));

function configParser(config: CsvImportConfig): StatementParser {
  return {
    id: config.id,
    detect: (input) => matchScore(input, config) > 0,
    parse: (input) => parseWithConfig(input, config),
  };
}

export const parsers: readonly StatementParser[] = [norma43Parser, ...csvConfigs.map(configParser)];

/**
 * Elige el parser del contenido. Si varias configuraciones encajan (p. ej. la del PIAS es un
 * subconjunto de las columnas de una cuenta), gana la que exige más columnas, que es la más
 * específica. Devuelve `undefined` si ninguno lo reconoce.
 */
export function detect(input: StatementInput): string | undefined {
  if (norma43Parser.detect(input)) return norma43Parser.id;
  let best: { id: string; score: number } | undefined;
  for (const config of csvConfigs) {
    const score = matchScore(input, config);
    if (score > 0 && (!best || score > best.score)) best = { id: config.id, score };
  }
  return best?.id;
}

/**
 * Lee un extracto. `hint` es el id de un parser (`"n43"`, `"bbva-cuenta"`…) y se salta la
 * detección. Los movimientos salen en orden cronológico. Los de importe 0 se descartan con aviso.
 */
export function parseStatementDetailed(input: StatementInput, hint?: string): ParseResult {
  const id = hint ?? detect(input);
  if (id === undefined) throw new Error("Formato de extracto no reconocido");
  const parser = parsers.find((p) => p.id === id);
  if (!parser) throw new Error(`Parser desconocido: "${id}"`);

  const warnings: string[] = [];
  const movements = parser.parse(input).filter((m) => {
    if (m.amountCents !== 0) return true;
    warnings.push(`Movimiento de importe 0 ignorado: ${m.date} ${m.description}`);
    return false;
  });
  return { parserId: id, movements, zeroAmountCount: warnings.length, warnings };
}

export function parseStatement(input: StatementInput, hint?: string) {
  return parseStatementDetailed(input, hint).movements;
}
