/**
 * Las pestañas de Recibos (encargo 014): «¿qué me van a cobrar?» por Todo, Suscripciones, Casa y
 * Préstamos, cada una con lo que cuesta al mes (los no mensuales, prorrateados con
 * `monthlyEquivalent`, igual que la ficha de Suscripciones de Inicio). Puro.
 */
import { monthlyEquivalent } from "@finanzas/ledger-engine";
import type { BillStatusName } from "./bills";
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
  count: number;
  monthlyCents: number;
  /** «312 € al mes»: lo que cuesta de media al mes lo que sigue activo (sin traspasos). */
  monthly: string;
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
    return {
      tab,
      label: BILL_TAB_TEXTS[tab],
      // Suscripciones cuenta como la ficha de Inicio: sin los recibos parados.
      count:
        tab === "SUBSCRIPTIONS" ? mine.filter((r) => r.status !== "STOPPED").length : mine.length,
      monthlyCents,
      monthly: `${formatEuros(monthlyCents)} al mes`,
    };
  });
}
