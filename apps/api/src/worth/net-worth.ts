/**
 * Patrimonio (encargo 006, P5; H13 y H14): lo que tengo menos lo que debo.
 *
 * - **Tengo**: las cuentas de dinero (sin el fondo ni los PIAS), el fondo del 003 a su precio, los
 *   PIAS a su valor y la vivienda a su valor a mano. Una fila sin dato dice `null`, nunca 0 €.
 * - **Debo**: mi parte (`share_bp`) de lo que queda de cada préstamo. Un préstamo sin saldo puesto
 *   no entra en el neto (sale en `missingPending`); uno pagado va aparte.
 * - El saldo total del panel NO cambia por esto (H14): sigue siendo solo dinero (con el fondo y los
 *   PIAS a su valor). Aquí se reparte ese mismo total en filas y se le suma la vivienda y se le resta
 *   la deuda.
 */
import { lastDayOfMonth, shiftMonth, textoEstimacionVivienda } from "@finanzas/panel";
import type { LoanSummary, NetWorthItem, NetWorthResponse } from "@finanzas/schema";
import type { AccountSummary } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import { fundPosition } from "../fund/position";
import { loadAccounts } from "../import/ledger";
import type { Manifest } from "../import/manifest";
import { listLoanSummaries } from "../loans/detail";
import { loanDebtCents } from "../loans/ledger";
import { listLoans, loanSchemaReady } from "../loans/store";
import { monthlyCloses } from "../panel/history";
import { accountSummaries } from "../server/accounts";
import { PIAS_ACCOUNT_ID, valuationInfo } from "./valuations";

/** Lo que vale una cuenta en el total: el fondo a su precio (si se cuenta), o su previsión, valor de mercado o saldo. */
export function moneyValueOf(a: AccountSummary, fundCents: number | null): number {
  return a.id === FUND.accountId && fundCents !== null
    ? fundCents
    : (a.projection?.cents ?? a.marketValueCents ?? a.balanceCents);
}

/** El fondo cuenta lo aportado + previstas + ganancia (como el saldo total); `null` si no hay cuenta de MyInvestor. */
export function fundTotalCents(db: Db, today: string): number | null {
  if (!loadAccounts(db).some((a) => a.id === FUND.cashAccountId)) return null;
  const p = fundPosition(db, today);
  return p.contributedCents + p.plannedCents + (p.gainCents ?? 0);
}

/** Lo que llevan todas las filas menos la vivienda: sin hipoteca vinculada. */
const noOwnership = (): Pick<
  NetWorthItem,
  "loanIds" | "linkedPendingCents" | "ownedCents" | "ownedPct" | "ownedMissing" | "estimatedQuarter"
> => ({
  loanIds: [],
  linkedPendingCents: null,
  ownedCents: null,
  ownedPct: null,
  ownedMissing: null,
  estimatedQuarter: null,
});

/** Mi parte de `cents`, en % entero, redondeada a la mitad hacia arriba. */
const share = (cents: number, pct: number) => Math.floor((2 * cents * pct + 100) / 200);

/** El último valor de la vivienda con fecha hasta `date`, o `null`. */
function homeValueOn(db: Db, date: string): number | null {
  const row = db
    .prepare(
      "SELECT value_cents FROM valuations WHERE target = 'home' AND as_of <= ? ORDER BY as_of DESC, rowid DESC LIMIT 1",
    )
    .get(date) as { value_cents: number } | undefined;
  return row?.value_cents ?? null;
}

/**
 * Lo que ya es mío de la vivienda: su valor menos lo que queda de las deudas vinculadas (mi parte;
 * una deuda pagada cuenta 0). Si falta el valor, el saldo de una deuda o no hay deuda vinculada,
 * no se inventa nada: `ownedMissing` dice qué falta.
 */
export function homeOwnership(
  valueCents: number | null,
  loans: readonly LoanSummary[],
): Pick<
  NetWorthItem,
  "loanIds" | "linkedPendingCents" | "ownedCents" | "ownedPct" | "ownedMissing"
> {
  const linked = loans.filter((l) => l.securesHome);
  const none = { linkedPendingCents: null, ownedCents: null, ownedPct: null };
  const loanIds = linked.map((l) => l.id);
  if (linked.length === 0) return { loanIds, ...none, ownedMissing: "LOAN" };
  const mine = linked.map((l) => (l.closedOn !== null ? 0 : l.myPendingCents));
  if (mine.some((c) => c === null)) return { loanIds, ...none, ownedMissing: "PENDING" };
  const pending = mine.reduce<number>((n, c) => n + (c ?? 0), 0);
  if (valueCents === null) {
    return { loanIds, ...none, linkedPendingCents: pending, ownedMissing: "VALUE" };
  }
  const owned = valueCents - pending;
  const pct = valueCents === 0 ? 0 : Math.round((owned * 100) / valueCents);
  return {
    loanIds,
    linkedPendingCents: pending,
    ownedCents: owned,
    // Con deuda viva nunca «100 %» por redondeo.
    ownedPct: Math.min(pending > 0 ? 99 : 100, Math.max(0, pct)),
    ownedMissing: null,
  };
}

export function netWorth(
  db: Db,
  today: string,
  now: string,
  manifest?: Manifest,
): NetWorthResponse {
  const summaries = accountSummaries(db, manifest, today);
  const fundCents = fundTotalCents(db, today);

  let accountsCents = 0;
  let fundValue: number | null = null;
  let piasValue: number | null = null;
  for (const a of summaries) {
    const value = moneyValueOf(a, fundCents);
    if (a.id === FUND.accountId && fundCents !== null) fundValue = value;
    else if (a.id === PIAS_ACCOUNT_ID) piasValue = value;
    else accountsCents += value;
  }

  const assets: NetWorthItem[] = [
    {
      id: "accounts",
      kind: "ACCOUNTS",
      name: "Cuentas",
      valueCents: accountsCents,
      asOf: null,
      stale: false,
      note: null,
      ...noOwnership(),
    },
  ];
  if (fundValue !== null) {
    assets.push({
      id: "fund",
      kind: "FUND",
      name: "Fondo de MyInvestor",
      valueCents: fundValue,
      asOf: fundPosition(db, today).price?.date ?? null,
      stale: false,
      note: null,
      ...noOwnership(),
    });
  }
  if (piasValue !== null) {
    const info = valuationInfo(db, `account:${PIAS_ACCOUNT_ID}`, today);
    assets.push({
      id: "pias",
      kind: "PIAS",
      name: "PIAS",
      valueCents: piasValue,
      asOf: info.asOf,
      stale: info.stale,
      note: info.asOf === null ? "saldo de lo aportado: aún no has puesto el valor de BBVA" : null,
      ...noOwnership(),
    });
  }
  const home = valuationInfo(db, "home", today);
  const homeItem: NetWorthItem = {
    id: "home",
    kind: "HOME",
    name: "Vivienda",
    valueCents: home.valueCents,
    asOf: home.asOf,
    stale: home.stale,
    note:
      home.valueCents === null
        ? "Aún no me has dicho cuánto vale"
        : home.quarter !== null
          ? textoEstimacionVivienda(home.quarter)
          : null,
    ...noOwnership(),
    estimatedQuarter: home.quarter,
  };
  assets.push(homeItem);
  const assetsCents = assets.reduce((n, a) => n + (a.valueCents ?? 0), 0);

  const all = loanSchemaReady(db) ? listLoanSummaries(db, today) : [];
  const paidOff = all.filter((l) => l.closedOn !== null || l.pendingCents === 0);
  const open = all.filter((l) => !paidOff.includes(l));
  const debtsCents = open.reduce((n, l) => n + (l.myPendingCents ?? 0), 0);
  const missingPending = open.filter((l) => l.pendingCents === null).map((l) => l.name);

  // La vivienda y su hipoteca (P9): lo que ya es mío = valor − mi parte de lo que queda. No cambia
  // el neto ni el saldo total: es otra forma de leer las mismas cifras.
  Object.assign(homeItem, homeOwnership(home.valueCents, all));

  // El neto del cierre del mes anterior, con los saldos del libro (el fondo a coste, los PIAS por saldo).
  const previousMonth = shiftMonth(today.slice(0, 7), -1);
  const previousClose = monthlyCloses(db, today, 2).find((c) => c.month === previousMonth);
  let previousNetCents: number | null = null;
  if (previousClose) {
    const date = lastDayOfMonth(previousMonth);
    const debts = loanSchemaReady(db)
      ? listLoans(db).reduce(
          (n, l) => n + share(loanDebtCents(db, l.accountId, date), l.sharePct),
          0,
        )
      : 0;
    previousNetCents = previousClose.closeCents + (homeValueOn(db, date) ?? 0) - debts;
  }

  return {
    netCents: assetsCents - debtsCents,
    assetsCents,
    debtsCents,
    assets,
    loans: open,
    paidOff,
    missingPending,
    previousNetCents,
    dataAt: new Date(now).toISOString(),
  };
}
