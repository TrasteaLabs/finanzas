/**
 * Textos y resúmenes de Recibos (encargo 007, P3), iguales en la web y en el móvil (P5). Puro: no
 * lee el reloj ni depende de `@finanzas/schema`; recibe lo mínimo de cada fila.
 *
 * Nada se entiende solo por color (H11): cada estado lleva palabra, y cada barra, su resumen en
 * texto para el lector de pantalla.
 */
import { formatCents, formatSignedPercent, lastDayOfMonth, MINUS, shortDate } from "./format";
import { periodRange } from "./period";
import { spoken } from "./privacy";

export type BillStatusName = "PAID" | "PENDING" | "LATE" | "STOPPED" | "NOT_THIS_MONTH";

export const BILL_TEXTS = {
  title: "Recibos",
  /** Tras «No es un recibo», con «Deshacer» al lado (023). */
  removed: (name: string) => `«${name}» ya no es un recibo.`,
  undo: "Deshacer",
  left: "Queda por pagar",
  paid: "Pagado",
  free: "Libre hasta la nómina",
  loans: "Préstamos",
  own: "A tus cuentas",
  ownNote: "No es gasto: es dinero que pasa a otra cuenta tuya.",
  loanNote: "Las cuotas se gestionan en Patrimonio.",
  stopped: "Parados",
  noBillsMonth: "Todavía no tienes recibos este mes.",
  onlyLoansMonth: "Este mes solo tienes cuotas de préstamo, ningún recibo más.",
  proposalsTitle: "Posibles recibos",
  /** Cómo se añade uno que no se ha propuesto (024). */
  /** «Reactivar» uno que se paró solo, no la persona: no hay nada que quitar. */
  stillStopped: "Está parado porque hace tiempo que no llega. Volverá solo con su próximo cargo.",
  addHint: "¿Falta alguno? Abre su cargo en Movimientos y toca «Convertir en recibo».",
  noProposals: "No he visto nada nuevo que se repita.",
  tooLittle:
    "Aún no veo recibos. Necesito al menos 3 meses de movimientos para saber cuáles se repiten.",
  noPayday: "Aún no sé cuándo cobras. Elige cuál de tus ingresos es la nómina.",
  noBalance: "No sé el saldo de esa cuenta.",
  offline: "El servidor de casa no contesta.",
  status: {
    PAID: "Pagado",
    PENDING: "Pendiente",
    LATE: "Retrasado",
    STOPPED: "Parado",
    NOT_THIS_MONTH: "No toca este mes",
  } satisfies Record<BillStatusName, string>,
} as const;

/** La frase del mes sin recibos: si hay cuotas de préstamo, no dice que no hay nada. */
export function noBillsMonthText(loansCount: number): string {
  return loansCount > 0 ? BILL_TEXTS.onlyLoansMonth : BILL_TEXTS.noBillsMonth;
}

/**
 * La frase de «sin conexión» (011, H10). Con la hora (`HH:MM`) de los últimos datos buenos, avisa de
 * que se enseñan esos; sin ella, es la de la web.
 */
export function billsOfflineText(at: string | null): string {
  return at === null
    ? `${BILL_TEXTS.offline} Reintenta cuando vuelva; no he cambiado nada.`
    : `${BILL_TEXTS.offline} Te enseño los recibos de las ${at}.`;
}

/** «2 posibles recibos nuevos». */
export function proposalsText(count: number): string {
  return count === 1 ? "1 posible recibo nuevo" : `${count} posibles recibos nuevos`;
}

/** La fila mínima que necesitan los textos. */
export interface BillRowText {
  name: string;
  status: BillStatusName;
  dueOn: string | null;
  paidOn: string | null;
  paidCents: number | null;
  expectedCents: number;
  variable: boolean;
  daysLate: number;
}

/** «unos 61 €» si el importe varía; con céntimos si es fijo. */
export function amountText(row: Pick<BillRowText, "variable" | "expectedCents">): string {
  return row.variable
    ? `unos ${formatCents(row.expectedCents).replace(/,\d{2}/, "")}`
    : formatCents(row.expectedCents);
}

/** Estado con fecha: «Pagado el 12 nov», «Retrasado desde el 8 nov», «Pendiente, vence el 26 nov». */
export function statusLine(row: BillRowText): string {
  const word = BILL_TEXTS.status[row.status];
  if (row.status === "PAID" && row.paidOn) return `${word} el ${shortDate(row.paidOn)}`;
  if (row.status === "LATE" && row.dueOn) return `${word} desde el ${shortDate(row.dueOn)}`;
  if (row.status === "PENDING" && row.dueOn) return `${word}, vence el ${shortDate(row.dueOn)}`;
  return word;
}

/**
 * Lo que se enseña de una fila o en su hoja (022): lo pagado si ya se pagó y, si no fue lo previsto,
 * «esperaba X»; si no, lo previsto.
 */
export function billAmount(
  row: Pick<BillRowText, "status" | "paidCents" | "variable" | "expectedCents">,
): { amount: string; expected: string | null } {
  if (row.status !== "PAID" || row.paidCents === null) {
    return { amount: amountText(row), expected: null };
  }
  return {
    amount: formatCents(row.paidCents),
    expected: row.paidCents === row.expectedCents ? null : `esperaba ${amountText(row)}`,
  };
}

/** El `aria-label` de una fila: nombre, estado con fecha e importe. */
export function billLabel(row: BillRowText): string {
  const { amount, expected } = billAmount(row);
  return spoken([`${row.name}: ${statusLine(row)}`, amount, expected].filter(Boolean).join(", "));
}

/** Lo pagado frente al total del mes: porcentaje (0-100) y su texto. */
export function billsSummary(paidCents: number, leftCents: number): { pct: number; label: string } {
  const total = paidCents + leftCents;
  const pct = total === 0 ? 0 : Math.round((paidCents / total) * 100);
  return {
    pct,
    label: spoken(
      `${BILL_TEXTS.paid} ${pct} %: ${formatCents(paidCents)} de ${formatCents(total)}`,
    ),
  };
}

/** Resumen en texto de la gráfica de cargos de un recibo. */
export function chargesSummary(name: string, amounts: readonly number[]): string {
  if (amounts.length === 0) return `Todavía no hay cargos de ${name}.`;
  const last = amounts[amounts.length - 1] as number;
  const min = Math.min(...amounts);
  const max = Math.max(...amounts);
  const n = amounts.length === 1 ? "El único cargo" : `Últimos ${amounts.length} cargos`;
  return min === max
    ? `${n} de ${name}: ${formatCents(last)} siempre.`
    : `${n} de ${name}: entre ${formatCents(min)} y ${formatCents(max)}; el último, ${formatCents(last)}.`;
}

/** El rango del mes de Recibos: siempre el mes natural, también con el mes de nómina (022). */
export function billsRange(month: string): string {
  return periodRange({ from: `${month}-01`, to: lastDayOfMonth(month) });
}

export interface FreeText {
  freeCents: number;
  billsCents: number;
  loansCents: number;
  ownCents: number;
  balanceCents: number;
  count: number;
  until: string;
  /** La cuenta donde se cobra, la única que mira (022); ausente en un servidor anterior. */
  accountName?: string | undefined;
  /** Cuántos hay de cada cosa (022). */
  counts?: { bills: number; loans: number; own: number } | undefined;
}

/** «Libre hasta la nómina» es de hoy: solo sale al mirar el mes de hoy. */
export function showsFree(m: { month: string; today: string }): boolean {
  return m.today.startsWith(m.month);
}

export interface FreeLine {
  key: "BALANCE" | "BILLS" | "LOANS" | "OWN" | "FREE";
  label: string;
  cents: number;
}

/** Las líneas del desglose, cada una con lo suyo contado aparte: saldo − … = libre. */
export function freeLines(free: FreeText): FreeLine[] {
  const n = (count: number | undefined) => (count === undefined ? "" : ` (${count})`);
  const { counts } = free;
  const less: FreeLine[] = [
    { key: "BILLS", label: `Recibos${n(counts?.bills)}`, cents: -free.billsCents },
    { key: "LOANS", label: `Préstamos${n(counts?.loans)}`, cents: -free.loansCents },
    { key: "OWN", label: `A tus cuentas${n(counts?.own)}`, cents: -free.ownCents },
  ];
  return [
    {
      key: "BALANCE",
      label: free.accountName ? `Saldo de hoy en ${free.accountName}` : "Saldo de hoy",
      cents: free.balanceCents,
    },
    ...less.filter((l) => l.cents !== 0),
    { key: "FREE", label: "Libre", cents: free.freeCents },
  ];
}

/** «Te faltan 214,30 € hasta la nómina» o «Libre hasta la nómina del 4 dic: 1.200,00 €». */
export function freeSummary(free: FreeText): string {
  return free.freeCents < 0
    ? `Te faltan ${formatCents(-free.freeCents)} hasta la nómina del ${shortDate(free.until)}`
    : `${BILL_TEXTS.free} del ${shortDate(free.until)}: ${formatCents(free.freeCents)}`;
}

/** El desglose en una línea: «saldo − recibos − cuotas − a tus cuentas = libre» (sin cero). */
export function freeBreakdown(free: FreeText): string {
  const where = free.accountName ? ` en ${free.accountName}` : "";
  const parts = [`saldo de hoy${where} ${formatCents(free.balanceCents)}`];
  if (free.billsCents > 0) parts.push(`${MINUS} recibos ${formatCents(free.billsCents)}`);
  if (free.loansCents > 0) parts.push(`${MINUS} cuotas ${formatCents(free.loansCents)}`);
  if (free.ownCents > 0) parts.push(`${MINUS} a tus cuentas ${formatCents(free.ownCents)}`);
  return `${parts.join(" ")} = ${formatCents(free.freeCents)}`;
}

/** «Sube: de 39,90 € a 42,90 € desde el 26 oct (+7,5 %)»; «Baja» si el importe baja. */
export function changeText(change: {
  on: string;
  fromCents: number;
  toCents: number;
  direction: "UP" | "DOWN";
}): string {
  const bp = Math.round(((change.toCents - change.fromCents) / change.fromCents) * 10_000);
  return `${change.direction === "UP" ? "Sube" : "Baja"}: de ${formatCents(change.fromCents)} a ${formatCents(change.toCents)} desde el ${shortDate(change.on)} (${formatSignedPercent(bp)})`;
}
