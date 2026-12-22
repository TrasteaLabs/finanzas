/**
 * El saldo total: lo que cuenta cada cuenta propia. Un solo sitio (encargo 022) para Inicio,
 * Patrimonio, los cierres y los widgets, que enseñan la misma cifra.
 */
import type { AccountSummary } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import { fundPosition } from "../fund/position";
import { loadAccounts } from "../import/ledger";
import type { Manifest } from "../import/manifest";
import { accountSummaries } from "../server/accounts";

/**
 * Lo que vale una cuenta en el total: el fondo a su precio (si se cuenta), o su previsión, valor de
 * mercado o saldo. Una cuenta que espera su primer extracto aún no tiene saldo: cuenta 0 (019).
 */
export function moneyValueOf(a: AccountSummary, fundCents: number | null): number {
  if (a.setup?.pending === true) return 0;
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

/** Las cuentas para las pantallas, cada una con lo que cuenta en el saldo total (023). */
export function accountsWithTotal(db: Db, today: string, manifest?: Manifest): AccountSummary[] {
  const fund = fundTotalCents(db, today);
  return accountSummaries(db, manifest, today).map((a) => ({
    ...a,
    inTotalCents: moneyValueOf(a, fund),
  }));
}

/** El saldo total de hoy. */
export function totalNow(db: Db, today: string, manifest?: Manifest): number {
  const fund = fundTotalCents(db, today);
  return accountSummaries(db, manifest, today).reduce((n, a) => n + moneyValueOf(a, fund), 0);
}
