/**
 * «Próximos recibos» de Inicio (encargos 014 y 024): lo que queda por pasar, con su fecha, importe y
 * estado en palabra (nunca solo color). Puro.
 */
import { amountText, BILL_TEXTS, type BillStatusName } from "./bills";
import { shortDate } from "./format";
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
  kind?: "BILL" | "OWN_TRANSFER" | "LOAN";
  name: string;
  period: BillPeriodName;
  status: BillStatusName;
  dueOn: string | null;
  expectedCents: number;
  variable: boolean;
  change: { direction: "UP" | "DOWN" } | null;
  subscription: boolean;
  categoryId: string | null;
}

/** Tono del estado: el cliente lo pinta, pero la palabra siempre va escrita. */
export type BillTone = "late" | "pending";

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
  /** Cuántos no caben. */
  hidden: number;
  /** Qué decir si no hay ninguno por pasar; `null` si hay filas. */
  empty: string | null;
}

export const BILL_TABLE_TEXTS = {
  up: "Ha subido",
  title: "Próximos recibos",
  seeAll: "Ver todos",
  allPaid: "No queda ningún recibo por pasar este mes.",
  empty: "Aún no hay recibos. Cuando un cargo se repita, lo verás en Recibos como posible recibo.",
  noDate: "—",
} as const;

/** La primera letra con forma de letra o número, en mayúscula; «?» si no hay. */
export function initialOf(name: string): string {
  const m = name.match(/[\p{L}\p{N}]/u);
  return m ? m[0].toUpperCase() : "?";
}

type Active = BillTableInput & { status: "LATE" | "PENDING" };

function rowView(r: Active): BillTableRow {
  const date = r.dueOn ?? "";
  const amount = amountText(r);
  const status = BILL_TEXTS.status[r.status];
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
    tone: r.status === "LATE" ? "late" : "pending",
    up,
    label: spoken(
      `${r.name}, ${period.toLowerCase()}: ${status}${date === "" ? "" : ` el ${dateText}`}, ${amount}${up ? `. ${BILL_TABLE_TEXTS.up}` : ""}`,
    ),
  };
}

/** Lo mínimo de `/api/bills` para «Próximos recibos». */
export interface NextBillsInput<T extends BillTableInput> {
  bills: readonly T[];
  loans: readonly T[];
  upcoming: readonly T[];
}

/**
 * «Próximos recibos» de Inicio (024), en web y móvil: lo que falta por pasar, retrasados primero y
 * después por fecha, con las cuotas de préstamo y lo del mes que viene que cae antes de la nómina.
 * Lo pagado y los traspasos a tus cuentas no salen: están en Recibos.
 */
export function nextBills<T extends BillTableInput>(
  m: NextBillsInput<T>,
  limit = 5,
): BillTableView {
  const due = [...m.bills, ...m.loans, ...m.upcoming.filter((r) => r.kind !== "OWN_TRANSFER")]
    .filter((r): r is T & Active => r.status === "LATE" || r.status === "PENDING")
    .sort(
      (a, b) =>
        Number(b.status === "LATE") - Number(a.status === "LATE") ||
        (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") ||
        a.name.localeCompare(b.name, "es"),
    );
  const any = m.bills.length > 0 || m.loans.length > 0;
  return {
    rows: due.slice(0, limit).map(rowView),
    hidden: Math.max(0, due.length - limit),
    empty: due.length > 0 ? null : any ? BILL_TABLE_TEXTS.allPaid : BILL_TABLE_TEXTS.empty,
  };
}
