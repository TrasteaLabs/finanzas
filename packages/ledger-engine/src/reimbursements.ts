/**
 * Devoluciones enganchadas a un gasto (encargo 014): «pagué 40 € de una comida y me devolvieron
 * tres Bizum de 10 €». Un enganche une un ingreso (la devolución) con un gasto, por unos céntimos.
 * No crea asientos ni cambia importes del libro: solo cambia cómo se cuentan gasto e ingreso.
 *
 * - El ingreso enganchado no cuenta como ingreso (por la parte enganchada).
 * - El gasto baja por lo enganchado, en su categoría y en el mes del propio gasto.
 * - Los saldos de las cuentas no cambian (esto no se usa para saldos).
 */
import { daysBetween } from "./dates";

/** Un enganche: `cents` (> 0) del ingreso `incomeEntryId` devuelven parte del gasto `expenseEntryId`. */
export interface Reimbursement {
  incomeEntryId: string;
  expenseEntryId: string;
  cents: number;
}

/** Una fila de gasto o ingreso: el importe con signo en la cuenta propia (gasto < 0, ingreso > 0). */
export interface AmountRow {
  entryId: string;
  amount: number;
}

/** Céntimos enganchados por asiento, como gasto y como ingreso. */
function sums(links: readonly Reimbursement[]) {
  const asExpense = new Map<string, number>();
  const asIncome = new Map<string, number>();
  for (const l of links) {
    asExpense.set(l.expenseEntryId, (asExpense.get(l.expenseEntryId) ?? 0) + l.cents);
    asIncome.set(l.incomeEntryId, (asIncome.get(l.incomeEntryId) ?? 0) + l.cents);
  }
  return { asExpense, asIncome };
}

/**
 * Las filas con su importe neto: a un gasto (importe < 0) se le suma lo que le devolvieron (se
 * acerca a 0) y a un ingreso (importe > 0) se le resta lo que tiene enganchado. Como cada fila
 * conserva su fecha, el gasto baja en su mes aunque la devolución llegue en otro. Sin redondeos:
 * todo son céntimos enteros. Una fila sin enganches sale tal cual (el mismo objeto).
 */
export function netOfReimbursements<T extends AmountRow>(
  rows: readonly T[],
  links: readonly Reimbursement[],
): T[] {
  if (links.length === 0) return [...rows];
  const { asExpense, asIncome } = sums(links);
  return rows.map((r) => {
    const delta = r.amount < 0 ? (asExpense.get(r.entryId) ?? 0) : -(asIncome.get(r.entryId) ?? 0);
    return delta === 0 ? r : { ...r, amount: r.amount + delta };
  });
}

/**
 * ¿Se puede enganchar `cents` de un ingreso de `incomeCents` a un gasto de `expenseCents` (los dos
 * en positivo), con lo que ya tienen enganchado cada uno? Devuelve el motivo si no, o `null`.
 * Regla: más de 0, sin pasar del gasto ni del ingreso.
 */
export function reimbursementProblem(input: {
  expenseCents: number;
  incomeCents: number;
  linkedToExpenseCents: number;
  linkedFromIncomeCents: number;
  cents: number;
}): string | null {
  if (!Number.isInteger(input.cents) || input.cents <= 0) {
    return "La devolución tiene que ser de más de 0 céntimos.";
  }
  if (input.linkedToExpenseCents + input.cents > input.expenseCents) {
    return "Lo devuelto pasaría del gasto.";
  }
  if (input.linkedFromIncomeCents + input.cents > input.incomeCents) {
    return "Se engancharía más de lo que entró.";
  }
  return null;
}

/** La parte que representa una devolución de un gasto: un medio, un tercio o un cuarto. */
export type ReimbursementShare = "HALF" | "THIRD" | "QUARTER";

const SHARES: ReadonlyArray<[ReimbursementShare, number]> = [
  ["HALF", 2],
  ["THIRD", 3],
  ["QUARTER", 4],
];

/** Un gasto que podría ser el de una devolución. `cents` en positivo. */
export interface ExpenseCandidate {
  entryId: string;
  date: string;
  cents: number;
  /** Lo que ya tiene enganchado. */
  linkedCents: number;
}

export interface RankedCandidate extends ExpenseCandidate {
  share: ReimbursementShare | null;
  daysBefore: number;
}

/** Días hacia atrás en que se buscan gastos para una devolución. */
export const REIMBURSEMENT_WINDOW_DAYS = 45;

/**
 * Gastos candidatos para una devolución de `income.cents` del día `income.date`: de los 45 días
 * anteriores (el mismo día incluido) y con lo que les queda por devolver ≥ la devolución. Primero
 * los que la devolución divide «en partes» (es un medio, un tercio o un cuarto del gasto, con un
 * margen de redondeo de menos de un céntimo por parte: 13,33 € es un tercio de 40,00 €) y después
 * los más cercanos en fecha; a igualdad, el de importe más cercano y luego por id.
 */
export function reimbursementCandidates(
  income: { date: string; cents: number },
  expenses: readonly ExpenseCandidate[],
  windowDays = REIMBURSEMENT_WINDOW_DAYS,
): RankedCandidate[] {
  const shareOf = (cents: number): ReimbursementShare | null => {
    for (const [share, parts] of SHARES) {
      if (Math.abs(income.cents * parts - cents) < parts) return share;
    }
    return null;
  };
  return expenses
    .map((e) => ({ ...e, share: shareOf(e.cents), daysBefore: daysBetween(e.date, income.date) }))
    .filter(
      (e) =>
        e.daysBefore >= 0 && e.daysBefore <= windowDays && e.cents - e.linkedCents >= income.cents,
    )
    .sort(
      (a, b) =>
        Number(a.share === null) - Number(b.share === null) ||
        a.daysBefore - b.daysBefore ||
        a.cents - b.cents ||
        a.entryId.localeCompare(b.entryId),
    );
}
