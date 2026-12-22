/**
 * Histórico del saldo total (encargo 002, H1): el cierre de cada uno de los últimos meses,
 * calculado al vuelo con `balances()` sobre el libro cargado una sola vez (sin tabla ni caché).
 *
 * - Con la misma vara que el saldo de hoy (022): el fondo al precio de esa fecha y los PIAS a su
 *   valor de entonces. Si no los hay, ese cierre va por lo aportado y lo dice (`atCost`).
 *
 * - Solo cuenta `POSTED` y `RECONCILED`, por `settledDate ?? occurredAt` (lo hace `balances`).
 * - Cuentas propias (activo y pasivo), sin la puente, las archivadas ni las deudas de los préstamos,
 *   como `GET /api/accounts`; y las del manifiesto sin importar, con su apertura.
 * - Una cuenta entra en el total desde su `openingDate`: antes no existía.
 * - Empieza en el primer mes con datos (la apertura más antigua): nunca rellena con ceros.
 * - El último punto es hoy, con el saldo de ahora (el mismo que el total del panel).
 */
import { balances } from "@finanzas/ledger-engine";
import { lastDayOfMonth, shiftMonth } from "@finanzas/panel";
import { type Account, OWN_ACCOUNT_TYPES, TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import type { MonthClose } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import { fundTotalOn } from "../fund/position";
import { loadAccounts, loadEntries } from "../import/ledger";
import type { Manifest } from "../import/manifest";
import { loanAccountIds } from "../loans/store";
import { accountSummaries } from "../server/accounts";
import { totalNow } from "../worth/total";
import { accountValueOn, PIAS_ACCOUNT_ID } from "../worth/valuations";

/** Las cuentas propias que suman en el saldo total (sin las de deuda de los préstamos: no son dinero). */
export function ownAccounts(db: Db): Account[] {
  const loans = loanAccountIds(db);
  return loadAccounts(db).filter(
    (a) =>
      OWN_ACCOUNT_TYPES.includes(a.type) &&
      a.id !== TRANSFER_BRIDGE_ACCOUNT_ID &&
      !a.archived &&
      !loans.has(a.id),
  );
}

/** Si un cierre mide lo mismo que el saldo de hoy: solo entonces se comparan (022). */
export const isComparable = (close: Pick<MonthClose, "atCost" | "incomplete">): boolean =>
  close.atCost !== true && close.incomplete !== true;

/** Hasta `count` cierres, del más viejo a hoy (`today` en Madrid, `YYYY-MM-DD`). */
export function monthlyCloses(
  db: Db,
  today: string,
  count = 12,
  manifest?: Manifest,
): MonthClose[] {
  const summaries = accountSummaries(db, manifest, today);
  // Una que espera su primer extracto aún no tiene saldo: no cuenta, como en el total (019).
  const pending = new Set(summaries.filter((a) => a.setup?.pending === true).map((a) => a.id));
  const accounts = ownAccounts(db).filter((a) => !pending.has(a.id));
  const notImported = summaries.filter((a) => !a.imported);
  const opened = accounts.map((a) => a.openingDate).filter((d) => d <= today);
  if (opened.length === 0) return [];
  // Fechas ISO: el orden de texto es el de calendario.
  const firstMonth = (opened.sort()[0] as string).slice(0, 7);
  const thisMonth = today.slice(0, 7);
  let month = shiftMonth(thisMonth, -(count - 1));
  if (month < firstMonth) month = firstMonth;

  const entries = loadEntries(db);
  const result: MonthClose[] = [];
  for (; month <= thisMonth; month = shiftMonth(month, 1)) {
    if (month === thisMonth) {
      result.push({ month, date: today, closeCents: totalNow(db, today, manifest) });
      break;
    }
    const date = lastDayOfMonth(month);
    const alive = accounts.filter((a) => a.openingDate <= date);
    const byAccount = balances(alive, entries, date);
    let closeCents = notImported
      .filter((a) => a.openingDate <= date)
      .reduce((n, a) => n + a.openingBalanceCents, 0);
    // Una cuenta dada de alta después, con dinero dentro, ya existía: a este cierre le falta.
    const incomplete = [...accounts, ...notImported].some(
      (a) => a.openingDate > date && a.openingBalanceCents !== 0,
    );
    let atCost = false;
    for (const [id, ledgerCents] of byAccount) {
      if (id === FUND.accountId) {
        const fund = fundTotalOn(db, date);
        if (fund === null) atCost = true;
        // Lo previsto sale de la cuenta y entra en el fondo, como hoy.
        closeCents += fund === null ? ledgerCents : fund.totalCents - fund.plannedCents;
      } else if (id === PIAS_ACCOUNT_ID) {
        const account = alive.filter((a) => a.id === id);
        const value = accountValueOn(
          db,
          id,
          date,
          (on) => balances(account, entries, on).get(id) as number,
        );
        if (value === null) atCost = true;
        closeCents += value ?? ledgerCents;
      } else closeCents += ledgerCents;
    }
    result.push({
      month,
      date,
      closeCents,
      ...(atCost ? { atCost: true as const } : {}),
      ...(incomplete ? { incomplete: true as const } : {}),
    });
  }
  return result;
}
