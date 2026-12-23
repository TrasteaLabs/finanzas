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
import { shiftMonth, textoEstimacionVivienda } from "@finanzas/panel";
import type { LoanSummary, NetWorthItem, NetWorthResponse } from "@finanzas/schema";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import { fundPosition } from "../fund/position";
import type { Manifest } from "../import/manifest";
import { listLoanSummaries } from "../loans/detail";
import { loanDebtCents } from "../loans/ledger";
import { type LoanRow, listLoans, loanSchemaReady } from "../loans/store";
import { isComparable, monthlyCloses } from "../panel/history";
import { getAppSettings } from "../plan/settings";
import { accountSummaries } from "../server/accounts";
import { fundTotalCents, moneyValueOf } from "./total";
import { homeValueOn, PIAS_ACCOUNT_ID, valuationInfo } from "./valuations";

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

/**
 * Mi parte de la vivienda en % (022): la que se ha dicho o, sin decirla, la del préstamo al que va
 * unida (con varios, la del que más debe). Sin préstamo, entera.
 */
export function homeSharePct(db: Db, loans: readonly LoanSummary[]): number {
  const set = getAppSettings(db).homeSharePct;
  if (set !== null) return set;
  const linked = loans.filter((l) => l.securesHome);
  linked.sort((a, b) => (b.pendingCents ?? 0) - (a.pendingCents ?? 0));
  return linked[0]?.sharePct ?? 100;
}

/**
 * Lo que se debía de un préstamo a `date`, o `null` si no se sabe: con un saldo puesto después de
 * esa fecha que corrigió lo que decía el libro, el libro de antes no vale para comparar (022).
 */
function loanDebtOn(db: Db, loan: LoanRow, date: string): number | null {
  const corrected = db
    .prepare(
      // La fecha del ajuste en el libro: la del cuadro puede moverse al cambiar el día de cobro.
      `SELECT 1 FROM loan_events v JOIN journal_entries e ON e.id = v.entry_id
       WHERE v.loan_id = ? AND v.kind = 'BALANCE_SET'
         AND COALESCE(e.settled_date, substr(e.occurred_at, 1, 10)) > ?`,
    )
    .get(loan.id, date);
  return corrected === undefined ? loanDebtCents(db, loan.accountId, date) : null;
}

/** El neto al cierre del mes anterior con la misma vara que hoy; importe `null` si falta algún dato. */
function previousNet(
  db: Db,
  today: string,
  homePct: number,
  manifest?: Manifest,
): Pick<NetWorthResponse, "previousNetCents" | "previousNetDate"> {
  const month = shiftMonth(today.slice(0, 7), -1);
  const close = monthlyCloses(db, today, 2, manifest).find((c) => c.month === month);
  if (close === undefined) return { previousNetCents: null, previousNetDate: null };
  const home = homeValueOn(db, close.date);
  const debts = loanSchemaReady(db)
    ? listLoans(db).map((l) => {
        const debt = l.terms.signedOn > close.date ? 0 : loanDebtOn(db, l, close.date);
        return debt === null ? null : share(debt, l.sharePct);
      })
    : [];
  const known = isComparable(close) && home !== null && !debts.includes(null);
  return {
    previousNetDate: close.date,
    previousNetCents: known
      ? close.closeCents + share(home, homePct) - debts.reduce<number>((n, d) => n + (d ?? 0), 0)
      : null,
  };
}

/**
 * Lo que ya es mío de la vivienda: mi parte de su valor menos lo que queda de las deudas vinculadas (mi parte;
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
    const position = fundPosition(db, today);
    assets.push({
      id: "fund",
      kind: "FUND",
      name: "Fondo de MyInvestor",
      valueCents: fundValue,
      asOf: position.price?.date ?? null,
      stale: false,
      note: null,
      ...noOwnership(),
      fund: {
        contributedCents: position.contributedCents,
        plannedCents: position.plannedCents,
        gainCents: position.gainCents,
        gainBasisPoints: position.gainBasisPoints,
        price: position.price === null ? null : { date: position.price.date },
      },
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
  const all = loanSchemaReady(db) ? listLoanSummaries(db, today) : [];
  const home = valuationInfo(db, "home", today);
  const homePct = homeSharePct(db, all);
  const myHomeCents = home.valueCents === null ? null : share(home.valueCents, homePct);
  const homeItem: NetWorthItem = {
    id: "home",
    kind: "HOME",
    name: "Vivienda",
    valueCents: myHomeCents,
    fullValueCents: home.valueCents,
    sharePct: homePct,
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

  const paidOff = all.filter((l) => l.closedOn !== null || l.pendingCents === 0);
  const open = all.filter((l) => !paidOff.includes(l));
  const debtsCents = open.reduce((n, l) => n + (l.myPendingCents ?? 0), 0);
  const missingPending = open.filter((l) => l.pendingCents === null).map((l) => l.name);

  // La vivienda y su hipoteca (P9): lo que ya es mío = mi parte del valor − mi parte de lo que queda. No cambia
  // el neto ni el saldo total: es otra forma de leer las mismas cifras.
  Object.assign(homeItem, homeOwnership(myHomeCents, all));

  return {
    netCents: assetsCents - debtsCents,
    assetsCents,
    debtsCents,
    assets,
    loans: open,
    paidOff,
    missingPending,
    ...previousNet(db, today, homePct, manifest),
    dataAt: new Date(now).toISOString(),
  };
}
