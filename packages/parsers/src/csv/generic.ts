/**
 * Motor genérico: ejecuta una `CsvImportConfig` sobre un CSV o un .xlsx. No conoce ningún banco;
 * todo lo específico (columnas, formatos, orden) está en `csv/<banco>.json`.
 */
import type { ColumnRef, CsvImportConfig, ParsedMovement } from "@finanzas/schema";
import { decodeText, isoDate, parseAmount, type StatementInput } from "../common";
import { isXlsx, readXlsxRows } from "../xlsx";
import { parseDelimited } from "./delimited";

type Rows = string[][];

/** Filas del fichero según su formato; `undefined` si el contenido no es de ese formato. */
export function readRows(input: StatementInput, config: CsvImportConfig): Rows | undefined {
  if (config.format === "xlsx") {
    if (typeof input === "string" || !isXlsx(input)) return undefined;
    return readXlsxRows(input, config.amountFormat.decimalSeparator);
  }
  if (typeof input !== "string" && isXlsx(input)) return undefined;
  const delimiter = config.delimiter;
  if (delimiter === undefined)
    throw new Error(`La configuración "${config.id}" es CSV pero no tiene delimiter`);
  return parseDelimited(decodeText(input, config.encoding), delimiter);
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Índice de la fila de cabecera o -1: la primera con todas las columnas requeridas o, si la
 * configuración no las tiene, la fila `headerRow` (que debe existir).
 */
export function findHeaderRow(rows: Rows, config: CsvImportConfig): number {
  if (config.requiredColumns === undefined) {
    const fixed = config.headerRow ?? -1;
    return fixed < rows.length ? fixed : -1;
  }
  const required = config.requiredColumns.map(norm);
  return rows.findIndex((r) => {
    const cells = new Set(r.map(norm));
    return required.every((c) => cells.has(c));
  });
}

/**
 * Columnas requeridas de la configuración si el fichero encaja; 0 si no encaja. Sin
 * `requiredColumns` el formato no se puede reconocer solo: hay que indicar el parser (`hint`).
 */
export function matchScore(input: StatementInput, config: CsvImportConfig): number {
  if (config.requiredColumns === undefined) return 0;
  let rows: Rows | undefined;
  try {
    rows = readRows(input, config);
  } catch {
    return 0;
  }
  if (!rows) return 0;
  return findHeaderRow(rows, config) >= 0 ? config.requiredColumns.length : 0;
}

type Token = "dd" | "MM" | "yyyy" | "yy";

/**
 * Función que lee una fecha según el formato de la configuración. Admite los de `DateFormat`
 * (DD, MM, YYYY, YY) y sus equivalentes en minúsculas (dd, yyyy, yy).
 */
export function makeDateReader(format: string): (raw: string) => string {
  const order: Token[] = [];
  const source = format
    .replace(/DD/g, "dd")
    .replace(/YY/g, (t) => t.toLowerCase())
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/yyyy|yy|MM|dd/g, (token) => {
      order.push(token as Token);
      return `(\\d{${token.length}})`;
    });
  const re = new RegExp(`^${source}$`);
  const hasYear = order.includes("yyyy") || order.includes("yy");
  if (!order.includes("dd") || !order.includes("MM") || !hasYear) {
    throw new Error(`Formato de fecha incompleto: "${format}"`);
  }
  return (raw) => {
    const m = re.exec(raw.trim());
    if (!m) throw new Error(`Fecha no reconocida: "${raw}" (formato ${format})`);
    const part = (token: Token) => Number.parseInt(m[order.indexOf(token) + 1] ?? "", 10);
    const year = order.includes("yyyy") ? part("yyyy") : 2000 + part("yy");
    return isoDate(year, part("MM"), part("dd"));
  };
}

/** Movimientos en orden cronológico (el más antiguo primero). */
export function parseWithConfig(input: StatementInput, config: CsvImportConfig): ParsedMovement[] {
  const rows = readRows(input, config);
  if (!rows) throw new Error(`El fichero no es ${config.format} (${config.id})`);
  const headerIndex = findHeaderRow(rows, config);
  if (headerIndex < 0) throw new Error(`No se encuentra la cabecera de ${config.id}`);

  const header = (rows[headerIndex] as string[]).map(norm);
  /** Una columna por nombre de cabecera o por índice 0-based. */
  const col = (ref: ColumnRef): number => {
    if (typeof ref === "number") return ref;
    const i = header.indexOf(norm(ref));
    if (i < 0) throw new Error(`Falta la columna "${ref}" en ${config.id}`);
    return i;
  };
  const optional = (ref: ColumnRef | undefined) => (ref === undefined ? -1 : col(ref));
  const c = config.columns;
  const iDate = col(c.date);
  const iValueDate = optional(c.valueDate);
  const iDesc = (Array.isArray(c.description) ? c.description : [c.description]).map(col);
  // `amount`, o bien `debit` (cargo) y `credit` (abono), según valida la configuración.
  const iAmount = optional(c.amount);
  const iDebit = optional(c.debit);
  const iCredit = optional(c.credit);
  const iBalance = optional(c.balance);
  const iCurrency = optional(c.currency);
  const iExternal = optional(c.externalId);
  const readDate = makeDateReader(config.dateFormat);
  const { decimalSeparator: decimal, thousandsSeparator: thousands, negate } = config.amountFormat;

  const movements: ParsedMovement[] = [];
  for (let n = headerIndex + 1; n < rows.length; n++) {
    const row = rows[n] as string[];
    if (row.every((x) => x.trim() === "")) continue;
    const cell = (i: number) => (row[i] ?? "").trim();
    const money = (i: number) => parseAmount(cell(i), decimal, thousands);
    // Cargo y abono vacíos cuentan como 0; el cargo resta.
    const readAmount = (): number => {
      if (iAmount >= 0) return money(iAmount);
      return (cell(iCredit) ? money(iCredit) : 0) - (cell(iDebit) ? money(iDebit) : 0);
    };
    try {
      if (iCurrency >= 0 && cell(iCurrency) !== config.currency) {
        throw new Error(`divisa "${cell(iCurrency)}" distinta de ${config.currency}`);
      }
      const description: string[] = [];
      for (const i of iDesc) {
        const part = cell(i).replace(/\s+/g, " ");
        if (part && !description.some((d) => d.toLowerCase() === part.toLowerCase())) {
          description.push(part);
        }
      }
      const movement: ParsedMovement = {
        date: readDate(cell(iDate)),
        amountCents: negate ? -readAmount() : readAmount(),
        description: description.join(" · "),
      };
      if (iValueDate >= 0 && cell(iValueDate)) movement.valueDate = readDate(cell(iValueDate));
      if (iBalance >= 0 && cell(iBalance)) {
        movement.balanceAfterCents = money(iBalance);
      }
      if (iExternal >= 0 && cell(iExternal)) movement.externalId = cell(iExternal);
      movements.push(movement);
    } catch (error) {
      throw new Error(`${config.id}, fila ${n + 1}: ${(error as Error).message}`);
    }
  }
  return config.order === "newest-first" ? movements.reverse() : movements;
}
