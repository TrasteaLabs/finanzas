/**
 * Configuración de importación de extractos CSV y xlsx por banco (fase 1, R3/R5).
 * Cada banco tiene un `csv/<banco>.json` en `@finanzas/parsers` que valida contra
 * `CsvImportConfig`; un motor genérico lo ejecuta. Sin `if (banco === …)`.
 */
import { z } from "zod";

/** Columna por nombre de cabecera (texto exacto) o por índice 0-based. */
export const ColumnRef = z.union([z.string().min(1), z.int().min(0)]);
export type ColumnRef = z.infer<typeof ColumnRef>;

/** Formatos de fecha admitidos en los extractos. */
export const DateFormat = z.enum([
  "DD/MM/YYYY",
  "DD-MM-YYYY",
  "DD.MM.YYYY",
  "DD/MM/YY",
  "YYYY-MM-DD",
]);
export type DateFormat = z.infer<typeof DateFormat>;

/** Cómo leer un importe: "1.234,56" → decimal ",", miles ".". */
export const AmountFormat = z
  .strictObject({
    decimalSeparator: z.enum([",", "."]),
    thousandsSeparator: z.enum([".", ",", " ", ""]).default(""),
    /** true si el banco pone los cargos en positivo y hay que cambiar el signo. */
    negate: z.boolean().default(false),
  })
  .refine((f) => f.decimalSeparator !== f.thousandsSeparator, {
    message: "El separador decimal y el de miles no pueden ser el mismo",
  });
export type AmountFormat = z.infer<typeof AmountFormat>;

/**
 * Columnas del extracto. El importe va en una sola columna con signo (`amount`)
 * o en dos columnas sin signo (`debit` = cargo, `credit` = abono), nunca ambas.
 */
export const CsvColumns = z
  .strictObject({
    date: ColumnRef,
    valueDate: ColumnRef.optional(),
    /** Si son varias columnas, se concatenan con un espacio. */
    description: z.union([ColumnRef, z.array(ColumnRef).min(1)]),
    amount: ColumnRef.optional(),
    debit: ColumnRef.optional(),
    credit: ColumnRef.optional(),
    balance: ColumnRef.optional(),
    currency: ColumnRef.optional(),
    externalId: ColumnRef.optional(),
  })
  .refine(
    (c) =>
      c.amount !== undefined
        ? c.debit === undefined && c.credit === undefined
        : c.debit !== undefined && c.credit !== undefined,
    { message: "Usa `amount` o bien `debit` y `credit` juntos" },
  );
export type CsvColumns = z.infer<typeof CsvColumns>;

/**
 * Configuración de un banco: un CSV o un libro .xlsx. Es la única definición (la usan
 * `@finanzas/parsers` y la importación).
 *
 * La fila de cabecera se localiza por `requiredColumns` (la primera fila que las contiene todas;
 * también sirven para reconocer el formato) o, si no hay, por `headerRow`.
 */
export const CsvImportConfig = z
  .strictObject({
    /** Identificador del parser ("bbva-cuenta", "myinvestor"). */
    id: z.string().min(1),
    /** Nombre del banco para mostrar. */
    bank: z.string().min(1),
    /** `csv` (texto delimitado) o `xlsx` (libro de Excel). El resto es igual. */
    format: z.enum(["csv", "xlsx"]).default("csv"),
    /** Separador de campos: un solo carácter (";", ",", "	"). Obligatorio en CSV. */
    delimiter: z.string().length(1).optional(),
    /** UTF-8 con o sin BOM, o latin1/windows-1252. Solo CSV. */
    encoding: z.enum(["utf-8", "latin1", "windows-1252"]).default("utf-8"),
    /** Índice 0-based de la fila de cabecera; las filas anteriores se saltan. */
    headerRow: z.int().min(0).optional(),
    /**
     * Nombres de columna que identifican este formato. La primera fila que los contiene todos es
     * la cabecera; el fichero se atribuye a la configuración con más columnas requeridas.
     */
    requiredColumns: z.array(z.string().min(1)).min(1).optional(),
    columns: CsvColumns,
    dateFormat: DateFormat,
    amountFormat: AmountFormat,
    /** Divisa admitida; cualquier otra lanza (hay una sola moneda, EUR). */
    currency: z.string().length(3).default("EUR"),
    /** Orden de las filas en el fichero. El parser siempre devuelve el más antiguo primero. */
    order: z.enum(["newest-first", "oldest-first"]).default("oldest-first"),
  })
  .refine((c) => c.format !== "csv" || c.delimiter !== undefined, {
    message: "Un CSV necesita `delimiter`",
    path: ["delimiter"],
  })
  .refine((c) => c.requiredColumns !== undefined || c.headerRow !== undefined, {
    message: "Indica `requiredColumns` o `headerRow` para localizar la cabecera",
    path: ["requiredColumns"],
  });
export type CsvImportConfig = z.infer<typeof CsvImportConfig>;
