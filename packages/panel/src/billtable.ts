/**
 * La tabla «Suscripciones y recibos» del panel de escritorio (encargo 014): primero lo que queda por
 * pasar este mes, con su fecha, importe y estado en palabra (nunca solo color). Puro.
 */
import { amountText, BILL_TEXTS, type BillStatusName } from "./bills";
import { formatCents, shortDate } from "./format";
import { spoken } from "./privacy";

export type BillPeriodName = "MONTHLY" | "BIMONTHLY" | "QUARTERLY" | "SEMIANNUAL" | "ANNUAL";

export const PERIOD_TEXTS: Record<BillPeriodName, string> = {
  MONTHLY: "Mensual",
  BIMONTHLY: "Cada 2 meses",
  QUARTERLY: "Trimestral",
  SEMIANNUAL: "Semestral",
  ANNUAL: "Anual",
};

/** Lo mínimo de una fila de `/api/bills` que necesita la tabla. */
export interface BillTableInput {
  id: string;
  name: string;
  period: BillPeriodName;
  status: BillStatusName;
  dueOn: string | null;
  paidOn: string | null;
  paidCents: number | null;
  expectedCents: number;
  variable: boolean;
  change: { direction: "UP" | "DOWN" } | null;
  subscription: boolean;
  categoryId: string | null;
}

/** Tono del estado: el cliente lo pinta, pero la palabra siempre va escrita. */
export type BillTone = "late" | "pending" | "paid" | "later";

export interface BillTableRow {
  id: string;
  name: string;
  /** La inicial para el círculo cuando no hay logo. */
  initial: string;
  categoryId: string | null;
  subscription: boolean;
  period: string;
  /** «26 nov»; «—» si aún no se sabe. */
  date: string;
  amount: string;
  status: string;
  tone: BillTone;
  /** «Ha subido» si el último cargo fue más caro que el anterior. */
  up: boolean;
  label: string;
}

export interface BillTableView {
  rows: BillTableRow[];
  /** Cuántos no caben («Ver todos»). */
  hidden: number;
  empty: boolean;
}

const ORDER: Record<Exclude<BillStatusName, "STOPPED">, number> = {
  LATE: 0,
  PENDING: 1,
  PAID: 2,
  NOT_THIS_MONTH: 3,
};

const TONE: Record<Exclude<BillStatusName, "STOPPED">, BillTone> = {
  LATE: "late",
  PENDING: "pending",
  PAID: "paid",
  NOT_THIS_MONTH: "later",
};

export const BILL_TABLE_TEXTS = {
  up: "Ha subido",
  paid: "Pasado",
  empty:
    "Aún no hay recibos. Cuando veas uno que se repite, conviértelo en recibo desde Movimientos.",
  noDate: "—",
} as const;

/** La primera letra con forma de letra o número, en mayúscula; «?» si no hay. */
export function initialOf(name: string): string {
  const m = name.match(/[\p{L}\p{N}]/u);
  return m ? m[0].toUpperCase() : "?";
}

type Active = BillTableInput & { status: Exclude<BillStatusName, "STOPPED"> };

/** Las filas en orden: retrasados, pendientes por fecha, pasados (lo último primero) y otro mes. */
export function billTable(rows: readonly BillTableInput[], limit = 8): BillTableView {
  const active = rows.filter((r): r is Active => r.status !== "STOPPED");
  const dateOf = (r: Active) => (r.status === "PAID" ? r.paidOn : r.dueOn) ?? "";
  const sorted = [...active].sort((a, b) => {
    const byStatus = ORDER[a.status] - ORDER[b.status];
    if (byStatus !== 0) return byStatus;
    // Pasados: el más reciente arriba; lo demás, el que antes vence.
    const byDate =
      a.status === "PAID" ? dateOf(b).localeCompare(dateOf(a)) : dateOf(a).localeCompare(dateOf(b));
    return byDate || a.name.localeCompare(b.name, "es");
  });
  const view = sorted.slice(0, limit).map((r): BillTableRow => {
    const date = dateOf(r);
    const amount =
      r.status === "PAID" && r.paidCents !== null ? formatCents(r.paidCents) : amountText(r);
    const status = r.status === "PAID" ? BILL_TABLE_TEXTS.paid : BILL_TEXTS.status[r.status];
    const up = r.change?.direction === "UP";
    const period = PERIOD_TEXTS[r.period];
    const dateText = date === "" ? BILL_TABLE_TEXTS.noDate : shortDate(date);
    return {
      id: r.id,
      name: r.name,
      initial: initialOf(r.name),
      categoryId: r.categoryId,
      subscription: r.subscription,
      period,
      date: dateText,
      amount,
      status,
      tone: TONE[r.status],
      up,
      label: spoken(
        `${r.name}, ${period.toLowerCase()}: ${status}${date === "" ? "" : ` el ${dateText}`}, ${amount}${up ? `. ${BILL_TABLE_TEXTS.up}` : ""}`,
      ),
    };
  });
  return { rows: view, hidden: sorted.length - view.length, empty: sorted.length === 0 };
}
