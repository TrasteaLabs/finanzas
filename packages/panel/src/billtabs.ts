/**
 * Las pestañas de Recibos (encargo 014): «¿qué me van a cobrar?» por Todo, Suscripciones, Casa y
 * Préstamos, cada una con lo que cuesta al mes (los no mensuales, prorrateados con
 * `monthlyEquivalent`, igual que la ficha de Suscripciones de Inicio). La cifra grande, su barra y
 * el número de cada pestaña salen de las mismas filas, las que tocan este mes (022). Puro.
 */
import { monthlyEquivalent } from "@finanzas/ledger-engine";
import { BILL_TEXTS, type BillStatusName, billsSummary } from "./bills";
import type { BillPeriodName } from "./billtable";
import { formatEuros } from "./format";

export type BillTab = "ALL" | "SUBSCRIPTIONS" | "HOME" | "LOANS";

export const BILL_TABS: readonly BillTab[] = ["ALL", "SUBSCRIPTIONS", "HOME", "LOANS"];

export const BILL_TAB_TEXTS: Record<BillTab, string> = {
  ALL: "Todo",
  SUBSCRIPTIONS: "Suscripciones",
  HOME: "Casa",
  LOANS: "Préstamos",
};

/** `?ver=` de la URL (`#/recibos?ver=suscripciones`) ↔ pestaña. */
export const BILL_TAB_PARAM: Record<BillTab, string> = {
  ALL: "todo",
  SUBSCRIPTIONS: "suscripciones",
  HOME: "casa",
  LOANS: "prestamos",
};

export function billTabFromParam(param: string | null): BillTab {
  return BILL_TABS.find((t) => BILL_TAB_PARAM[t] === param) ?? "ALL";
}

/** Lo mínimo de una fila de `/api/bills` para repartirla en pestañas. */
export interface BillTabInput {
  kind: "BILL" | "OWN_TRANSFER" | "LOAN";
  period: BillPeriodName;
  status: BillStatusName;
  expectedCents: number;
  paidCents: number | null;
  subscription: boolean;
  categoryId: string | null;
}

const HOME_ID = "casa";
const LOANS_ID = "prestamos";

/**
 * Si una fila va en una pestaña. `topOf` da la categoría de primer nivel (la madre, o ella misma).
 * Los traspasos a tus cuentas solo salen en «Todo»: no son un cobro.
 */
export function inBillTab(
  row: BillTabInput,
  tab: BillTab,
  topOf: (id: string) => string | null,
): boolean {
  if (tab === "ALL") return true;
  if (row.kind === "OWN_TRANSFER") return false;
  const top = row.categoryId === null ? null : topOf(row.categoryId);
  if (tab === "SUBSCRIPTIONS") return row.subscription;
  if (tab === "LOANS") return row.kind === "LOAN" || top === LOANS_ID;
  return row.kind !== "LOAN" && top === HOME_ID;
}

export interface BillTabView {
  tab: BillTab;
  label: string;
  /** Las filas que tocan este mes: ni paradas ni de otro mes. */
  count: number;
  /** «Queda por pagar» o «Queda por pagar de suscripciones». */
  leftTitle: string;
  leftCents: number;
  paidCents: number;
  /** Lo pagado frente al total de la pestaña, para la barra. */
  pct: number;
  paidLabel: string;
  /** «12 recibos, 2 cuotas y 1 traspaso a tus cuentas»: de qué está hecha la cifra. */
  what: string;
  monthlyCents: number;
  /** «312 € al mes»: lo que cuesta de media al mes lo que sigue activo (sin traspasos). */
  monthly: string;
}

const LEFT_OF: Record<BillTab, string> = {
  ALL: "",
  SUBSCRIPTIONS: " de suscripciones",
  HOME: " de casa",
  LOANS: " de préstamos",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** De qué está hecha la cifra, contando cada cosa por su nombre. */
function whatText(rows: readonly BillTabInput[], tab: BillTab): string {
  const of = (kind: BillTabInput["kind"]) => rows.filter((r) => r.kind === kind).length;
  const [bills, loans, own] = [of("BILL"), of("LOAN"), of("OWN_TRANSFER")];
  const parts = [
    bills > 0
      ? tab === "SUBSCRIPTIONS"
        ? plural(bills, "suscripción", "suscripciones")
        : plural(bills, "recibo", "recibos")
      : null,
    loans > 0 ? plural(loans, "cuota", "cuotas") : null,
    own > 0 ? `${plural(own, "traspaso", "traspasos")} a tus cuentas` : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return "nada este mes";
  const last = parts.pop() as string;
  return parts.length === 0 ? last : `${parts.join(", ")} y ${last}`;
}

export function billTabs<T extends BillTabInput>(
  rows: readonly T[],
  topOf: (id: string) => string | null,
): BillTabView[] {
  return BILL_TABS.map((tab) => {
    const mine = rows.filter((r) => inBillTab(r, tab, topOf));
    const monthlyCents = mine
      .filter((r) => r.status !== "STOPPED" && r.kind !== "OWN_TRANSFER")
      .reduce((n, r) => n + monthlyEquivalent(r.expectedCents, r.period), 0);
    const due = mine.filter((r) => r.status !== "STOPPED" && r.status !== "NOT_THIS_MONTH");
    const paidCents = due
      .filter((r) => r.status === "PAID")
      .reduce((n, r) => n + (r.paidCents ?? r.expectedCents), 0);
    const leftCents = due
      .filter((r) => r.status !== "PAID")
      .reduce((n, r) => n + r.expectedCents, 0);
    const { pct, label: paidLabel } = billsSummary(paidCents, leftCents);
    return {
      tab,
      label: BILL_TAB_TEXTS[tab],
      count: due.length,
      leftTitle: `${BILL_TEXTS.left}${LEFT_OF[tab]}`,
      leftCents,
      paidCents,
      pct,
      paidLabel,
      what: whatText(due, tab),
      monthlyCents,
      monthly: `${formatEuros(monthlyCents)} al mes`,
    };
  });
}
