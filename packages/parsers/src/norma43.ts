/**
 * Cuaderno 43 (Norma 43, AEB): registros de 80 caracteres, latin1.
 *
 * Posiciones (1-based) según el estándar AEB, las mismas que usa `csb43`:
 * - 11 cabecera de cuenta: banco 3-6, oficina 7-10, cuenta 11-20, fecha inicial 21-26,
 *   fecha final 27-32, clave saldo inicial 33 (1 debe, 2 haber), saldo inicial 34-47,
 *   divisa 48-50 (978 = EUR).
 * - 22 movimiento: fecha operación 11-16, fecha valor 17-22, concepto común 23-24,
 *   concepto propio 25-27, clave 28 (1 debe, 2 haber), importe 29-42, documento 43-52.
 * - 23 complemento: textos 5-42 y 43-80 (se concatenan al movimiento anterior).
 * - 33 fin de cuenta: nº debe 21-25, total debe 26-39, nº haber 40-44, total haber 45-58,
 *   clave saldo final 59, saldo final 60-73, divisa 74-76.
 * - 88 fin de fichero.
 * Importes sin separador con 2 decimales implícitos; fechas AAMMDD.
 *
 * Nota: la spec de la fase 1 cita las posiciones de `22` desplazadas una unidad; aquí se sigue el
 * estándar (ver PR).
 */
import type { ParsedMovement } from "@finanzas/schema";
import { decodeText, isoDate, type StatementInput, type StatementParser } from "./common";

export interface Norma43Account {
  /** `banco-oficina-cuenta`. */
  ref: string;
  initialBalanceCents: number;
  finalBalanceCents: number;
  /** Movimientos en el orden del fichero (cronológico). */
  movements: ParsedMovement[];
}

export class Norma43Error extends Error {
  constructor(message: string, line?: number) {
    super(line === undefined ? message : `Norma 43, línea ${line}: ${message}`);
    this.name = "Norma43Error";
  }
}

const LINE_WIDTH = 80;
const EUR = "978";
const FIRST_LINE = /^11\d{4}\d{4}\d{10}\d{6}\d{6}[12]\d{14}\d{3}/;

/** ¿Parece un Norma 43? (la primera línea con contenido es un registro 11 bien formado). */
export function looksLikeNorma43(input: StatementInput): boolean {
  if (typeof input !== "string" && input.length < LINE_WIDTH) return false;
  const first = decodeText(input, "latin1")
    .split(/\r?\n/)
    .find((l) => l.trim() !== "");
  return first !== undefined && FIRST_LINE.test(first);
}

function field(line: string, from: number, to: number): string {
  return line.slice(from - 1, to);
}

function digits(line: string, from: number, to: number, no: number, what: string): number {
  const raw = field(line, from, to);
  if (!/^\d+$/.test(raw)) throw new Norma43Error(`${what} no numérico ("${raw}")`, no);
  return Number.parseInt(raw, 10);
}

/** Importe AEB: dígitos con 2 decimales implícitos y clave de signo (1 debe → negativo, 2 haber). */
function signed(line: string, sign: number, from: number, to: number, no: number, what: string) {
  const key = field(line, sign, sign);
  if (key !== "1" && key !== "2") {
    throw new Norma43Error(`clave debe/haber inválida en ${what} ("${key}")`, no);
  }
  const amount = digits(line, from, to, no, what);
  return key === "1" ? 0 - amount : amount;
}

function date(line: string, from: number, no: number, what: string): string {
  const yy = digits(line, from, from + 1, no, what);
  const mm = digits(line, from + 2, from + 3, no, what);
  const dd = digits(line, from + 4, from + 5, no, what);
  try {
    return isoDate(yy < 70 ? 2000 + yy : 1900 + yy, mm, dd);
  } catch {
    throw new Norma43Error(`${what} inexistente ("${field(line, from, from + 5)}")`, no);
  }
}

interface Open {
  account: Norma43Account;
  /** Descripciones 23 acumuladas del último movimiento. */
  lastNotes: string[];
  debit: { count: number; total: number };
  credit: { count: number; total: number };
}

function finishMovement(open: Open): void {
  const last = open.account.movements.at(-1);
  if (last && open.lastNotes.length > 0) last.description = open.lastNotes.join(" ");
}

/** Lee un Norma 43 completo (varias cuentas posibles) y valida cada registro 33. */
export function parseNorma43Accounts(input: StatementInput): Norma43Account[] {
  const text = decodeText(input, "latin1");
  const lines = text.split(/\r?\n/);
  const accounts: Norma43Account[] = [];
  let open: Open | undefined;
  let ended = false;

  lines.forEach((raw, idx) => {
    const no = idx + 1;
    if (raw.trim() === "") return;
    if (ended) throw new Norma43Error("contenido después del registro 88", no);
    const line = raw.padEnd(LINE_WIDTH, " ");
    const type = field(line, 1, 2);

    if (type === "11") {
      if (open) throw new Norma43Error("registro 11 sin cerrar la cuenta anterior con un 33", no);
      if (field(line, 48, 50) !== EUR) {
        throw new Norma43Error(`divisa "${field(line, 48, 50)}" distinta de EUR (978)`, no);
      }
      const ref = `${field(line, 3, 6)}-${field(line, 7, 10)}-${field(line, 11, 20)}`;
      const initial = signed(line, 33, 34, 47, no, "saldo inicial");
      open = {
        account: { ref, initialBalanceCents: initial, finalBalanceCents: 0, movements: [] },
        lastNotes: [],
        debit: { count: 0, total: 0 },
        credit: { count: 0, total: 0 },
      };
    } else if (type === "22") {
      if (!open) throw new Norma43Error("registro 22 fuera de una cuenta", no);
      finishMovement(open);
      const amount = signed(line, 28, 29, 42, no, "importe");
      const common = field(line, 23, 24);
      const own = field(line, 25, 27);
      if (field(line, 28, 28) === "1") {
        open.debit.count++;
        open.debit.total += 0 - amount;
      } else {
        open.credit.count++;
        open.credit.total += amount;
      }
      open.lastNotes = [];
      open.account.movements.push({
        date: date(line, 11, no, "fecha de operación"),
        valueDate: date(line, 17, no, "fecha valor"),
        amountCents: amount,
        // Sin registros 23 queda el código de concepto; con ellos se sustituye al cerrar.
        description: `Concepto ${common}-${own}`,
        accountRef: open.account.ref,
      });
    } else if (type === "23") {
      if (!open || open.account.movements.length === 0) {
        throw new Norma43Error("registro 23 sin un movimiento 22 antes", no);
      }
      for (const part of [field(line, 5, 42), field(line, 43, 80)]) {
        if (part.trim()) open.lastNotes.push(part.trim());
      }
    } else if (type === "33") {
      if (!open) throw new Norma43Error("registro 33 sin cuenta abierta", no);
      finishMovement(open);
      const { account, debit, credit } = open;
      const ref = `${field(line, 3, 6)}-${field(line, 7, 10)}-${field(line, 11, 20)}`;
      if (ref !== account.ref) {
        throw new Norma43Error(`el 33 es de la cuenta ${ref} y se abrió ${account.ref}`, no);
      }
      const check = (what: string, declared: number, read: number) => {
        if (declared !== read) {
          throw new Norma43Error(
            `los totales no cuadran en ${account.ref}: ${what} declarado ${declared}, leído ${read}`,
            no,
          );
        }
      };
      check("nº de apuntes al debe", digits(line, 21, 25, no, "nº debe"), debit.count);
      check("total al debe", digits(line, 26, 39, no, "total debe"), debit.total);
      check("nº de apuntes al haber", digits(line, 40, 44, no, "nº haber"), credit.count);
      check("total al haber", digits(line, 45, 58, no, "total haber"), credit.total);
      account.finalBalanceCents = signed(line, 59, 60, 73, no, "saldo final");
      check(
        "saldo final",
        account.finalBalanceCents,
        account.initialBalanceCents + credit.total - debit.total,
      );
      accounts.push(account);
      open = undefined;
    } else if (type === "88") {
      if (open) throw new Norma43Error("registro 88 con una cuenta sin cerrar (falta el 33)", no);
      ended = true;
    } else if (type === "24") {
      // Equivalencia de divisa: no afecta a los importes en EUR.
    } else {
      throw new Norma43Error(`tipo de registro desconocido "${type}"`, no);
    }
  });

  if (open) throw new Norma43Error("el fichero termina sin el registro 33 de la última cuenta");
  if (accounts.length === 0) throw new Norma43Error("el fichero no contiene ninguna cuenta");
  return accounts;
}

export const norma43Parser: StatementParser = {
  id: "n43",
  detect: looksLikeNorma43,
  parse: (input) => parseNorma43Accounts(input).flatMap((a) => a.movements),
};
