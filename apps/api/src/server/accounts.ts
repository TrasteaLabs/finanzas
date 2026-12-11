/**
 * `GET /api/accounts`: las cuentas propias con su saldo (regla 10) y las del manifiesto que aún
 * no se han importado (`imported: false`, saldo de apertura), para poder elegirlas al importar.
 * La cuenta puente de las transferencias no sale.
 */
import { OWN_ACCOUNT_TYPES, TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import type { AccountSummary } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import { fundPosition } from "../fund/position";
import { computeBalances, loadAccounts } from "../import/ledger";
import type { Manifest } from "../import/manifest";
import { loanAccountIds } from "../loans/store";
import { hasMovements, isPending, setupFinished, setupRows } from "../setup/accounts";
import { staleCutoffIds } from "../setup/defs";
import { latestValuation, PIAS_ACCOUNT_ID, piasValue } from "../worth/valuations";

/** Último día con un movimiento asentado por cuenta (fecha efectiva, regla 9). */
function lastMovementDates(db: Db): Map<string, string> {
  const rows = db
    .prepare(
      `SELECT s.account_id AS accountId,
              MAX(COALESCE(e.settled_date, substr(e.occurred_at, 1, 10))) AS last
       FROM splits s JOIN journal_entries e ON e.id = s.entry_id
       WHERE e.status IN ('POSTED', 'RECONCILED')
       GROUP BY s.account_id`,
    )
    .all() as unknown as Array<{ accountId: string; last: string }>;
  return new Map(rows.map((r) => [r.accountId, r.last]));
}

/** Aportaciones previstas (`PLANNED`) que ya tocan a `today`. */
export function plannedCount(db: Db, today: string): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS n FROM fund_planned_buys WHERE status = 'PLANNED' AND due_date <= ?",
    )
    .get(today) as { n: number };
  return row.n;
}

/**
 * `today` solo filtra las previstas con fecha futura (no se generan: la regla llega hasta hoy); si
 * no se pasa, cuentan todas.
 */
export function accountSummaries(
  db: Db,
  manifest: Manifest | undefined,
  today = "9999-12-31",
): AccountSummary[] {
  const balances = computeBalances(db);
  const position = loadAccounts(db).some((a) => a.id === FUND.accountId)
    ? fundPosition(db, today)
    : undefined;
  const last = lastMovementDates(db);
  // Las cuentas de deuda de los préstamos no son dinero: ni salen aquí ni suman en el saldo total.
  const loans = loanAccountIds(db);
  const result: AccountSummary[] = [];
  const seen = new Set<string>();
  const setup = new Map(setupRows(db).map((r) => [r.accountId, r]));
  const finished = setupFinished(db);
  const stale = staleCutoffIds(db);

  for (const a of loadAccounts(db)) {
    if (
      !OWN_ACCOUNT_TYPES.includes(a.type) ||
      a.id === TRANSFER_BRIDGE_ACCOUNT_ID ||
      a.archived ||
      loans.has(a.id)
    ) {
      continue;
    }
    seen.add(a.id);
    const balanceCents = balances.get(a.id) ?? a.openingBalanceCents;
    // El fondo, a su precio; los PIAS, a su valor a mano (más lo aportado desde entonces) si hay uno.
    let marketValue: number | null = null;
    if (a.id === FUND.accountId) marketValue = position?.valueCents ?? null;
    else if (a.id === PIAS_ACCOUNT_ID && latestValuation(db, `account:${a.id}`)) {
      marketValue = piasValue(db, today)?.valueCents ?? null;
    }
    const planned = a.id === FUND.cashAccountId ? plannedCount(db, today) : 0;
    const row = setup.get(a.id);
    result.push({
      id: a.id,
      name: a.name,
      type: a.type as AccountSummary["type"],
      ...(a.institution === undefined ? {} : { institution: a.institution }),
      ...(a.iban === undefined ? {} : { iban: a.iban }),
      imported: true,
      balanceCents,
      openingBalanceCents: a.openingBalanceCents,
      openingDate: a.openingDate,
      lastMovementDate: last.get(a.id) ?? null,
      ...(marketValue === null ? {} : { marketValueCents: marketValue }),
      ...(position !== undefined && planned > 0
        ? { projection: { cents: balanceCents - position.plannedCents, plannedCount: planned } }
        : {}),
      ...(row === undefined
        ? {}
        : {
            setup: {
              template: row.template,
              openingKind: row.openingKind,
              pending: isPending(row),
              editable: !finished || !hasMovements(db, a.id),
              ...(row.digits === null ? {} : { digits: row.digits }),
              ...(stale.has(a.id) ? { staleCutoff: true } : {}),
            },
          }),
    });
  }

  // Una del manifiesto ya en la base (aunque esté archivada) no vuelve a salir como sin importar.
  // Las de la base van en su orden (`position`, encargo 020); las que faltan por importar, detrás
  // por id.
  const inDb = new Set(loadAccounts(db).map((a) => a.id));
  const pending = [...(manifest?.accounts ?? [])].sort((x, y) =>
    x.id < y.id ? -1 : x.id > y.id ? 1 : 0,
  );
  for (const def of pending) {
    if (seen.has(def.id) || inDb.has(def.id)) continue;
    result.push({
      id: def.id,
      name: def.name,
      type: def.type,
      ...(def.institution === undefined ? {} : { institution: def.institution }),
      ...(def.iban === undefined ? {} : { iban: def.iban }),
      imported: false,
      balanceCents: def.openingBalanceCents,
      openingBalanceCents: def.openingBalanceCents,
      openingDate: def.openingDate,
      lastMovementDate: null,
    });
  }

  return result;
}
