/**
 * La hoja de un movimiento (encargo 014 en la web, 015 en el móvil): qué se ofrece según el
 * movimiento y qué dice cada paso. Las reglas de negocio las pone el servidor (y sus errores se
 * enseñan tal cual); esto solo decide qué botones salen y con qué palabras, igual en los dos sitios.
 * Puro.
 */
import { formatCents } from "./format";

/**
 * La nota que deja el servidor al marcar un traspaso a mano (`MANUAL_TRANSFER_NOTE` en
 * `apps/api/src/books/entry-edit.ts`). Solo un traspaso con esta nota se desmarca desde la hoja: los
 * de un préstamo, un fondo o un par confirmado se deshacen desde su sitio.
 */
export const MANUAL_TRANSFER_NOTE = "Traspaso entre cuentas propias, marcado a mano.";

/** Lo que hace falta de `EntryDetail` (sin depender de Zod). */
export interface EntrySheetData {
  type: "WITHDRAWAL" | "DEPOSIT" | "TRANSFER";
  amountCents: number;
  categoryId: string | null;
  categorySource: "RULE" | "MANUAL" | "AI" | null;
  ruleId: string | null;
  explanation?: string | undefined;
  reimbursements: readonly unknown[];
}

/** Qué bloques y botones lleva la hoja. */
export interface EntrySheetOffers {
  /** Categoría (y por qué la tiene): no en un traspaso. */
  category: boolean;
  /** La regla que puso la categoría, con «Cambiar» y «Quitar». */
  rule: boolean;
  /** El bloque de devoluciones: no en un traspaso. */
  refunds: boolean;
  /** «Es la parte de un gasto mío»: solo un ingreso busca el gasto al que engancharse. */
  findRefund: boolean;
  /** Un gasto sin devoluciones solo explica que se engancha desde el ingreso. */
  refundHint: boolean;
  markTransfer: boolean;
  /** «No es un traspaso»: solo lo marcado a mano. */
  unmarkTransfer: boolean;
  /** «Convertir en recibo»: solo un gasto. */
  bill: boolean;
}

export function entrySheetOffers(d: EntrySheetData): EntrySheetOffers {
  const transfer = d.type === "TRANSFER";
  const income = d.amountCents > 0;
  return {
    category: !transfer,
    rule: !transfer && d.categorySource === "RULE" && d.ruleId !== null,
    refunds: !transfer,
    findRefund: !transfer && income,
    refundHint: !transfer && !income && d.reimbursements.length === 0,
    markTransfer: !transfer,
    unmarkTransfer: transfer && d.explanation === MANUAL_TRANSFER_NOTE,
    bill: !transfer && d.amountCents < 0,
  };
}

/** Por qué tiene esa categoría: regla, IA o a mano. */
export function entryReason(d: EntrySheetData): string {
  if (d.type === "TRANSFER") return "Es un traspaso entre tus cuentas: ni gasto ni ingreso.";
  if (d.categoryId === null) return "Aún no tiene categoría.";
  if (d.categorySource === "RULE") return "La puso una regla del comercio.";
  if (d.categorySource === "AI") return "La propuso la IA y la aceptaste.";
  return "La pusiste a mano.";
}

/** «1 movimiento», «5 movimientos». */
export const entriesCount = (n: number) => (n === 1 ? "1 movimiento" : `${n} movimientos`);

/** Lo que tocaría «todos los de este comercio», dicho antes de guardar. */
export function merchantScopeNote(others: number, manual: number): string {
  return others === 0
    ? "no hay más; y los que lleguen irán aquí"
    : `${others} más${manual > 0 ? `; ${manual} puestos a mano no se tocan` : ""}`;
}

/** Lo que dice la hoja tras cambiar la categoría. */
export function categorySavedText(
  scope: "ONE" | "MERCHANT",
  name: string,
  applied: number,
  merchant: string | null,
): string {
  return scope === "ONE"
    ? `Ahora es «${name}». Solo este: la regla no cambia.`
    : `«${name}» para este y ${applied} más de ${merchant ?? "este comercio"}.`;
}

/** La regla, en una línea: «STREAMING» → Suscripciones · la usan 5 movimientos. */
export const ruleLine = (match: string, category: string | null, entries: number) =>
  `«${match}» → ${category ?? "—"} · la usan ${entriesCount(entries)}.`;

/** «dd/mm/aaaa», como el resto de la hoja. */
const dmy = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};

/** Una devolución enganchada, vista desde el gasto o desde el ingreso. */
export function refundLine(
  income: boolean,
  other: { description: string; effectiveDate: string },
  cents: number,
): string {
  return `${income ? "Parte de" : "Devuelto por"} «${other.description}» · ${dmy(other.effectiveDate)} · ${formatCents(cents)}`;
}

/** La parte de un gasto que parece la devolución. */
export const SHARE_LABEL = { HALF: "la mitad", THIRD: "un tercio", QUARTER: "un cuarto" } as const;

/** Los periodos con los que un gasto se convierte en recibo. */
export const BILL_PERIOD_OPTIONS = [
  ["MONTHLY", "Mensual"],
  ["BIMONTHLY", "Cada 2 meses"],
  ["QUARTERLY", "Trimestral"],
  ["SEMIANNUAL", "Semestral"],
  ["ANNUAL", "Anual"],
] as const;

/** Las frases de la hoja que no dependen de nada. */
export const ENTRY_TEXTS = {
  sections: {
    category: "Categoría",
    refunds: "Devoluciones",
    transfer: "Traspaso entre mis cuentas",
    bill: "Recibo",
    raw: "Texto original",
  },
  changeCategory: "Cambiar la categoría",
  onlyThis: "Solo este movimiento",
  allOf: (merchant: string) => `Todos los de ${merchant}`,
  save: "Guardar",
  cancel: "Cancelar",
  editRule: "Cambiar la regla",
  removeRule: "Quitar la regla",
  editRuleNote: (entries: number) =>
    `Cambiará los ${entriesCount(entries)} que puso esta regla; los puestos a mano, no.`,
  removeRuleNote: (entries: number) =>
    `Los ${entriesCount(entries)} conservan su categoría; los nuevos de este comercio volverán a preguntar.`,
  ruleChanged: (name: string, changed: number) =>
    `La regla va ahora a «${name}»: ${changed} cambiados.`,
  ruleRemoved: "Regla quitada.",
  findRefund: "Es la parte de un gasto mío",
  noCandidates: "No hay gastos de los 45 días anteriores que puedan ser de este.",
  refundHint: "Si alguien te devuelve su parte (un Bizum), engánchalo desde ese ingreso.",
  link: "Enganchar",
  linked: (description: string) => `Enganchado a «${description}»: ese gasto baja en su categoría.`,
  unlink: "Quitar",
  unlinked: "Devolución quitada: las cifras vuelven a contarlo entero.",
  transferNote: "Si es dinero que pasa a otra cuenta tuya, no es gasto ni ingreso.",
  markTransfer: "Es un traspaso entre mis cuentas",
  unmarkTransfer: "No es un traspaso",
  marked: "Marcado como traspaso entre tus cuentas: ya no cuenta como gasto ni ingreso.",
  unmarked: "Ya no es un traspaso: vuelve a contar y pasa por las reglas.",
  toBill: "Convertir en recibo",
  billDone: (name: string) => `«${name}» ya es un recibo.`,
  refunded: (cents: number) => `le devolvieron ${formatCents(cents)}`,
} as const;
