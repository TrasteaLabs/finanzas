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

/**
 * La nota de cada pata de un traspaso propuesto que se confirmó (`CONFIRMED_PAIR_NOTE` en
 * `apps/api/src/books/transfers.ts`). Desde el 020 también se deshace desde la hoja (las dos patas).
 */
export const CONFIRMED_PAIR_NOTE = "Transferencia entre cuentas propias, confirmada a mano.";

/** Lo que hace falta de `EntryDetail` (sin depender de Zod). */
export interface EntrySheetData {
  type: "WITHDRAWAL" | "DEPOSIT" | "TRANSFER";
  amountCents: number;
  categoryId: string | null;
  categorySource: "RULE" | "MANUAL" | "AI" | null;
  ruleId: string | null;
  explanation?: string | undefined;
  reimbursements: readonly unknown[];
  /** 020: el gasto atado del que hereda la categoría. */
  categoryFromEntryId?: string | undefined;
  /** 020: fuera del análisis. */
  excludedFromAnalysis?: boolean | undefined;
  /** 020: en un traspaso propuesto sin decidir. */
  pendingTransfer?: unknown;
}

/**
 * Qué bloques y botones lleva la hoja (encargo 020: una sola manera de atar). Atar un movimiento con
 * otro tiene dos resultados, dichos en llano en la zona «Atar con otro movimiento»: es la devolución
 * de un gasto (desde el ingreso) o es un traspaso entre cuentas propias (con su otra pata, o solo
 * este si la otra cuenta no está en la app). Lo que ya está atado se ve en la misma zona y se
 * desata desde ahí.
 */
export interface EntrySheetOffers {
  /** Categoría (y por qué la tiene): ni en un traspaso ni en uno pendiente de decidir. */
  category: boolean;
  /** Se puede cambiar: no si es un ingreso atado (lleva la de su gasto). */
  changeCategory: boolean;
  /** La regla que puso la categoría, con «Cambiar» y «Quitar». */
  rule: boolean;
  /** La zona «Atar con otro movimiento». */
  link: boolean;
  /** Las devoluciones ya atadas, con «Desatar». */
  refunds: boolean;
  /** «Es la devolución de un gasto»: solo un ingreso busca el gasto al que atarse. */
  findRefund: boolean;
  /** Un gasto sin devoluciones solo explica que se ata desde el ingreso. */
  refundHint: boolean;
  /** «Es un traspaso entre mis cuentas»: no con una devolución atada. */
  markTransfer: boolean;
  /** «No es un traspaso»: lo marcado a mano o un par confirmado a mano (las dos patas). */
  unmarkTransfer: boolean;
  /** Está en un traspaso propuesto: se confirma o se rechaza ahí mismo. */
  pendingTransfer: boolean;
  /** «Dejar fuera del análisis». */
  exclude: boolean;
  /** «Volver a contarlo». */
  include: boolean;
  /** «Convertir en recibo»: solo un gasto. */
  bill: boolean;
}

export function entrySheetOffers(d: EntrySheetData): EntrySheetOffers {
  const transfer = d.type === "TRANSFER";
  const pending = d.pendingTransfer !== undefined && d.pendingTransfer !== null;
  const excluded = d.excludedFromAnalysis === true;
  const income = d.amountCents > 0;
  const expense = d.amountCents < 0;
  const linked = d.reimbursements.length > 0;
  const inherited = d.categoryFromEntryId !== undefined;
  const category = !transfer && !pending;
  const link = !transfer && !pending && !excluded;
  return {
    category,
    changeCategory: category && !inherited,
    rule: category && !inherited && d.categorySource === "RULE" && d.ruleId !== null,
    link,
    refunds: !transfer && linked,
    findRefund: link && income,
    refundHint: link && expense && !linked,
    markTransfer: link && !linked && d.amountCents !== 0,
    unmarkTransfer:
      transfer && (d.explanation === MANUAL_TRANSFER_NOTE || d.explanation === CONFIRMED_PAIR_NOTE),
    pendingTransfer: !transfer && pending,
    exclude: !transfer && !pending && !excluded && !linked && d.amountCents !== 0,
    include: excluded,
    bill: !transfer && expense,
  };
}

/** Por qué tiene esa categoría: heredada del gasto atado, regla, IA o a mano. */
export function entryReason(d: EntrySheetData): string {
  if (d.type === "TRANSFER") return "Es un traspaso entre tus cuentas: ni gasto ni ingreso.";
  if (d.categoryFromEntryId !== undefined) {
    return "La lleva del gasto al que está atado: si la cambias allí, cambia aquí.";
  }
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

/** La otra pata de un traspaso, en una línea: «BIZUM A AHORRO · 03/12/2026 · 250,00 €». */
export function pairLine(other: {
  description: string;
  effectiveDate: string;
  amountCents: number;
}) {
  return `«${other.description}» · ${dmy(other.effectiveDate)} · ${formatCents(Math.abs(other.amountCents))}`;
}

/** Las frases de la hoja que no dependen de nada. */
export const ENTRY_TEXTS = {
  sections: {
    category: "Categoría",
    rule: "La regla que la puso",
    link: "Atar con otro movimiento",
    analysis: "Análisis",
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
  linkNote:
    "Si este movimiento va con otro, átalos: o es la devolución de un gasto, o es un traspaso entre tus cuentas.",
  findRefund: "Es la devolución de un gasto",
  findRefundNote: "Resta de ese gasto y toma su categoría. Sirve para varias devoluciones de uno.",
  noCandidates: "No hay gastos de los 45 días anteriores que puedan ser de este.",
  refundHint:
    "Si alguien te devuelve su parte (un Bizum), átalo desde ese ingreso: «Es la devolución de un gasto».",
  link: "Atar",
  linked: (description: string) =>
    `Atado a «${description}»: ese gasto baja en su categoría y este toma la misma.`,
  unlink: "Desatar",
  unlinked: "Desatado: las cifras vuelven a contarlo entero y recupera su categoría.",
  markTransfer: "Es un traspaso entre mis cuentas",
  transferNote: "Dinero que pasa a otra cuenta tuya: no es gasto ni ingreso.",
  pickPair: "¿Cuál es el otro movimiento, en tu otra cuenta?",
  noPair: "No hay en tus otras cuentas un movimiento del mismo importe al revés en esa semana.",
  onlyThisLeg: "Solo este: la otra cuenta no está en la app",
  markPair: "Marcar los dos",
  unmarkTransfer: "No es un traspaso",
  unmarkPairNote: "Se deshacen las dos patas y vuelven a contar como gasto e ingreso.",
  marked: "Marcado como traspaso entre tus cuentas: ya no cuenta como gasto ni ingreso.",
  markedPair: "Marcados los dos como un traspaso entre tus cuentas.",
  unmarked: "Ya no es un traspaso: vuelve a contar y pasa por las reglas.",
  pairWith: (line: string) => `Traspaso con ${line}.`,
  pending: (line: string) =>
    `Parece un traspaso entre tus cuentas con ${line}. Decídelo para poder categorizarlo o atarlo.`,
  confirmPending: "Sí, es un traspaso",
  rejectPending: "No lo es",
  pendingConfirmed: "Confirmado: es un traspaso entre tus cuentas.",
  pendingRejected: "Rechazado: cuenta como gasto o ingreso.",
  excludedMark: "Fuera del análisis",
  /** Bajo la lista de los de un mes que están fuera (detalle del mes, móvil y web). */
  excludedList:
    "No cuentan en las cifras del mes; en el saldo de su cuenta, sí. Toca uno para volver a contarlo.",
  exclude: "Dejar fuera del análisis",
  excludeNote:
    "No contará como ingreso ni gasto del mes, ni pedirá categoría. El saldo de la cuenta no cambia.",
  include: "Volver a contarlo",
  excludedNote: "Está fuera del análisis: no cuenta como ingreso ni gasto del mes.",
  excludedDone: "Fuera del análisis: ya no cuenta en las cifras del mes.",
  includedDone: "Vuelve a contar en las cifras del mes.",
  toBill: "Convertir en recibo",
  billDone: (name: string) => `«${name}» ya es un recibo.`,
  refunded: (cents: number) => `le devolvieron ${formatCents(cents)}`,
} as const;
