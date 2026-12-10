import type { Cents, ParsedMovement } from "@finanzas/schema";

/** Contenido de un extracto: texto ya decodificado o bytes tal como salen del disco. */
export type StatementInput = string | Uint8Array;

export interface StatementParser {
  /** Identificador estable: "n43", "bbva-cuenta", "myinvestor"... */
  readonly id: string;
  /** Devuelve true si el contenido parece de este formato. */
  detect(input: StatementInput): boolean;
  /** Movimientos en orden cronológico (el más antiguo primero). */
  parse(input: StatementInput): ParsedMovement[];
}

/** Resultado completo de leer un extracto: movimientos más avisos para el usuario. */
export interface ParseResult {
  parserId: string;
  movements: ParsedMovement[];
  /** Cuántos movimientos de importe 0 se descartaron (cada uno tiene su aviso). */
  zeroAmountCount: number;
  warnings: string[];
}

/**
 * Texto de un extracto. Los bytes se leen como UTF-8 (con o sin BOM); si no son UTF-8 válido,
 * como latin1 (los Norma 43 y algunos CSV antiguos). Un `string` se devuelve tal cual, sin BOM.
 */
export function decodeText(
  input: StatementInput,
  encoding: "auto" | "utf-8" | "latin1" | "windows-1252" = "auto",
): string {
  if (typeof input === "string") return input.replace(/^﻿/, "");
  if (encoding === "latin1" || encoding === "windows-1252")
    return new TextDecoder("latin1").decode(input);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false })
      .decode(input)
      .replace(/^﻿/, "");
  } catch (error) {
    if (encoding === "utf-8") throw error;
    return new TextDecoder("latin1").decode(input);
  }
}

/** Convierte "YYYY-MM-DD" válido o lanza. */
export function isoDate(year: number, month: number, day: number): string {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    throw new Error(`Fecha inexistente: ${year}-${month}-${day}`);
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Convierte un importe de texto a céntimos enteros, sin pasar por `float`.
 * `decimal` es el separador decimal ("," o "."); `thousands`, el de miles (puede ser "").
 * Admite signo, "€" y espacios. Lanza si no es un número con 0-2 decimales.
 */
export function parseAmount(raw: string, decimal: "," | "." = ",", thousands = ""): Cents {
  let s = raw.replace(/[€\s ]/g, "");
  if (thousands) s = s.split(thousands).join("");
  if (decimal !== ".") s = s.replace(decimal, ".");
  if (!/^[-+]?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Importe no reconocido: "${raw}"`);
  const negative = s.startsWith("-");
  const [intPart = "0", decPart = ""] = s.replace(/^[-+]/, "").split(".");
  const cents = Number.parseInt(intPart, 10) * 100 + Number.parseInt(decPart.padEnd(2, "0"), 10);
  return negative ? -cents : cents;
}

/** Importe en formato español ("1.234,56", "-12,30 €", "55,00"). Lanza si no es un número. */
export function parseAmountEs(raw: string): Cents {
  return parseAmount(raw, ",", ".");
}

/** Texto normalizado para huellas: mayúsculas, sin acentos, espacios colapsados. */
export function normalizeText(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
}

/**
 * Huella estable de un movimiento para deduplicar importaciones repetidas.
 * No es criptográfica; basta con que sea determinista (hash cyrb53, 53 bits).
 *
 * Dos movimientos idénticos el mismo día (dos cafés) NO son duplicados. Se distinguen así:
 * - si el extracto trae el saldo posterior, la huella es fecha, importe y saldo, sin el texto (dos
 *   cafés dejan saldos distintos; y BBVA describe distinto el mismo movimiento según cómo se
 *   descargue el extracto: el completo y el filtrado por fechas no traen el mismo concepto). Si
 *   el saldo vuelve al mismo valor el mismo día (-10, +10, -10), las repeticiones se numeran con
 *   `occurrence`; la primera no lleva número;
 * - si no, con `occurrence`: el orden (0, 1, 2…) entre los movimientos idénticos del mismo día.
 * `occurrence` cuenta dentro del fichero y lo calcula `fingerprints()` (limitación: si dos ficheros
 * se solapan cortando un día por la mitad, los idénticos de ese día pueden colisionar; los
 * extractos deben cubrir días completos).
 */
export function fingerprint(accountId: string, m: ParsedMovement, occurrence = 0): string {
  const key =
    m.balanceAfterCents !== undefined
      ? `${accountId}|${m.date}|${m.amountCents}|b${m.balanceAfterCents}${occurrence > 0 ? `|o${occurrence}` : ""}`
      : `${accountId}|${m.date}|${m.amountCents}|${normalizeText(m.description)}|o${occurrence}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < key.length; i++) {
    const ch = key.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/**
 * Huellas de todos los movimientos de un fichero (mismo orden que la entrada), numerando los
 * idénticos del mismo día. Pasa los movimientos en el orden cronológico que devuelve el parser.
 */
export function fingerprints(accountId: string, movements: readonly ParsedMovement[]): string[] {
  const seen = new Map<string, number>();
  return movements.map((m) => {
    const base =
      m.balanceAfterCents !== undefined
        ? `${m.date}|${m.amountCents}|b${m.balanceAfterCents}`
        : `${m.date}|${m.amountCents}|${normalizeText(m.description)}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return fingerprint(accountId, m, n);
  });
}
