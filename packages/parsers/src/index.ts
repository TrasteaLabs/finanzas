/**
 * @finanzas/parsers — extractos (CSV/xlsx por banco, Norma 43). Reciben texto/bytes y devuelven
 * movimientos validados. Sin acceso a base de datos ni red.
 *
 * Las plantillas por banco son datos (`csv/<banco>.json`), no `if`s (constitución, regla 15).
 */
export * from "./common";
export { type Norma43Account, Norma43Error, parseNorma43Accounts } from "./norma43";
export {
  csvConfigs,
  detect,
  parsers,
  parseStatement,
  parseStatementDetailed,
} from "./statement";
