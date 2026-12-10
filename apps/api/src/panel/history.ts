/**
 * Histórico del saldo total (encargo 002, H1): el cierre de cada uno de los últimos meses,
 * calculado al vuelo con `balances()` sobre el libro cargado una sola vez (sin tabla ni caché).
 *
 * - Solo cuenta `POSTED` y `RECONCILED`, por `settledDate ?? occurredAt` (lo hace `balances`).
 * - Cuentas propias (activo y pasivo), sin la puente, las archivadas ni las deudas de los préstamos,
 *   como `GET /api/accounts`.
 * - Una cuenta entra en el total desde su `openingDate`: antes no existía.
 * - Empieza en el primer mes con datos (la apertura más antigua): nunca rellena con ceros.
 * - El último punto es hoy, con el saldo de ahora (el mismo que el total del panel).
 */
import { balances } from "@finanzas/ledger-engine";
import { lastDayOfMonth, shiftMonth } from "@finanzas/panel";
import { type Account, OWN_ACCOUNT_TYPES, TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import type { MonthClose } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { loadAccounts, loadEntries } from "../import/ledger";
import { loanAccountIds } from "../loans/store";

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

/** Hasta `count` cierres, del más viejo a hoy (`today` en Madrid, `YYYY-MM-DD`). */
export function monthlyCloses(db: Db, today: string, count = 12): MonthClose[] {
  const accounts = ownAccounts(db);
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
    const isToday = month === thisMonth;
    const date = isToday ? today : lastDayOfMonth(month);
    const alive = accounts.filter((a) => a.openingDate <= date);
    const byAccount = balances(alive, entries, isToday ? undefined : date);
    let closeCents = 0;
    for (const value of byAccount.values()) closeCents += value;
    result.push({ month, date, closeCents });
  }
  return result;
}
