/**
 * Lo que Avisos (008) lee para decidir (encargo 008, P2): gasto por día, cierres de mes, saldo de
 * cada día por cuenta, recibos y «libre hasta la nómina» del 007, patrimonio y préstamos del 006.
 * Solo lectura: nada de aquí escribe en la base.
 *
 * `asOf` (el ensayo de 12 meses): lee solo lo que había hasta ese día. Los hitos no entran en el
 * ensayo (el neto de un día pasado con valoraciones de hoy no es fiable): `snapshot` sale `null`.
 */
import {
  addDays,
  type BalanceSeries,
  type BillRowLite,
  balances,
  type DaySpend,
  effectiveDate,
  type FreeLite,
  type MonthClose,
  type SharedLite,
  type Snapshot,
  suggestCap,
} from "@finanzas/ledger-engine";
import { shiftMonth } from "@finanzas/panel";
import type { Account, JournalEntry, Period } from "@finanzas/schema";
import { billsForAlerts } from "../bills/month";
import { dailySpending, dashboard } from "../books/dashboard";
import { periodWithPrevious } from "../books/period";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import { loadEntries } from "../import/ledger";
import type { Manifest } from "../import/manifest";
import { listLoanSummaries } from "../loans/detail";
import { ownAccounts } from "../panel/history";
import { sharedLite } from "../plan/goals";
import { getAppSettings } from "../plan/settings";
import { netWorth } from "../worth/net-worth";
import { PIAS_ACCOUNT_ID } from "../worth/valuations";

/** Con la nómina sin conocer (mes natural con nota), el ritmo sigue por meses. */
function payPacePeriods(r: { period: Period; previous: Period[] }) {
  return r.period.kind === "PAYDAY" ? { current: r.period, previous: r.previous } : undefined;
}

export interface AlertInputs {
  today: string;
  /** El primer día con datos del libro (la fecha más antigua de un asiento asentado). */
  bookStart: string | null;
  spending: DaySpend[];
  /** El periodo del ritmo y los 3 anteriores con el mes de nómina (010); `undefined` = mes natural. */
  pacePeriods?: { current: Period; previous: Period[] };
  closes: MonthClose[];
  series: BalanceSeries[];
  bills: BillRowLite[];
  free: FreeLite | null;
  /** El techo y la cuenta común (encargo 010, P3). */
  plan: {
    /** El periodo del techo (el del ajuste `monthStart`). */
    period: Period;
    /** Gasto corriente del periodo hasta hoy. */
    spentCents: number;
    cap: { on: boolean; cents: number | null };
    /** `null` en el ensayo (no hay historia de lo apartado) o sin cuenta común. */
    shared: SharedLite | null;
  };
  /** `null` en el ensayo. */
  snapshot: Snapshot | null;
  loanNames: Record<string, string>;
}

/** El libro cargado una sola vez: el ensayo lo reutiliza para cada día. */
export interface LedgerCache {
  entries: JournalEntry[];
  accounts: Account[];
  /** Cierres de mes ya calculados (un mes cerrado no cambia a lo largo del ensayo). */
  months: Map<string, { incomeCents: number; spendingCents: number }>;
}

export function loadCache(db: Db): LedgerCache {
  return { entries: loadEntries(db), accounts: ownAccounts(db), months: new Map() };
}

/** El primer día con un asiento asentado. */
export function bookStartOf(db: Db): string | null {
  const row = db
    .prepare(
      `SELECT MIN(COALESCE(e.settled_date, substr(e.occurred_at, 1, 10))) AS first
         FROM journal_entries e WHERE e.status IN ('POSTED', 'RECONCILED')`,
    )
    .get() as unknown as { first: string | null };
  return row.first;
}

/**
 * Saldo de cierre de cada día de `[from, today]` por cuenta, en una sola pasada por el libro:
 * se parte del saldo del día anterior y se suma lo de cada día. Un día antes de la apertura de la
 * cuenta no tiene saldo (la serie no lo trae y el motor no avisa sin la ventana entera).
 */
export function dailyCloses(
  accounts: readonly Account[],
  entries: readonly JournalEntry[],
  from: string,
  today: string,
): BalanceSeries[] {
  const byAccount = new Map<string, Map<string, number>>();
  for (const a of accounts) byAccount.set(a.id, new Map());
  for (const e of entries) {
    if (e.status !== "POSTED" && e.status !== "RECONCILED") continue;
    const date = effectiveDate(e);
    if (date > today) continue;
    for (const s of e.splits) {
      const days = byAccount.get(s.accountId);
      if (days === undefined) continue;
      days.set(date, (days.get(date) ?? 0) + s.amountCents);
    }
  }
  return accounts.map((a) => {
    const days = byAccount.get(a.id) as Map<string, number>;
    // Saldo a la apertura = apertura + lo asentado entre la fecha de apertura y el día anterior.
    let running = a.openingBalanceCents;
    for (const [date, cents] of days) {
      if (date >= a.openingDate && date < from) running += cents;
    }
    const closes: { on: string; cents: number }[] = [];
    for (let on = from; on <= today; on = addDays(on, 1)) {
      if (on >= a.openingDate) {
        running += days.get(on) ?? 0;
        closes.push({ on, cents: running });
      }
    }
    return { accountId: a.id, accountName: a.name, closes };
  });
}

/** Las cuentas que pueden tener «dinero parado»: activos corrientes o de ahorro. */
export function idleAccounts(accounts: readonly Account[]): Account[] {
  return accounts.filter(
    (a) => a.type === "ASSET" && a.id !== FUND.accountId && a.id !== PIAS_ACCOUNT_ID,
  );
}

function monthTotals(
  db: Db,
  cache: LedgerCache | undefined,
  month: string,
): { incomeCents: number; spendingCents: number } {
  const hit = cache?.months.get(month);
  if (hit) return hit;
  const { totals } = dashboard(db, month);
  const value = { incomeCents: totals.incomeCents, spendingCents: totals.expenseCents };
  cache?.months.set(month, value);
  return value;
}

export function readInputs(
  db: Db,
  today: string,
  settings: { idleDays: number },
  options: {
    asOf?: boolean;
    cache?: LedgerCache;
    manifest?: Manifest | undefined;
    now?: string;
    /** El ensayo con el techo sugerido (`cap=suggested`) si el guardado está apagado. */
    suggestedCap?: boolean;
  },
): AlertInputs {
  const asOf = options.asOf === true;
  const cache = options.cache;
  const month = today.slice(0, 7);

  // Con el mes de nómina, el ritmo va por periodos (encargo 010, H8); con el día 1, por meses.
  const app = getAppSettings(db);
  const resolved = periodWithPrevious(db, today);
  const pacePeriods = app.monthStart === "PAYDAY" ? payPacePeriods(resolved) : undefined;
  const spendingFrom = pacePeriods
    ? (pacePeriods.previous[0]?.from ?? pacePeriods.current.from)
    : `${shiftMonth(month, -3)}-01`;
  const spending = dailySpending(db, spendingFrom, today);

  // El techo (encargo 010, P3): lo gastado del periodo hasta hoy, de las mismas filas del ritmo.
  const capPeriod = resolved.period;
  const rowsIn = (p: { from: string; to: string }) =>
    spending.reduce((n, r) => (r.on >= p.from && r.on <= p.to ? n + r.cents : n), 0);
  let cap = app.spendCap;
  if (options.suggestedCap === true && !cap.on) {
    const prev = resolved.previous;
    const first = prev[0];
    const book = bookStartOf(db);
    const ok = prev.length === 3 && first !== undefined && book !== null && book <= first.from;
    cap = { on: true, cents: ok ? suggestCap(prev.map(rowsIn)) : null };
  }

  const closes: MonthClose[] = [];
  for (let k = 6; k >= 1; k--) {
    const m = shiftMonth(month, -k);
    closes.push({ month: m, ...monthTotals(db, cache, m) });
  }

  const accounts = cache?.accounts ?? ownAccounts(db);
  const entries = cache?.entries ?? loadEntries(db);
  const series = dailyCloses(
    idleAccounts(accounts),
    entries,
    addDays(today, -(settings.idleDays - 1)),
    today,
  );

  const { rows, free, paydayOn } = billsForAlerts(db, today, asOf);
  const bills: BillRowLite[] = rows.flatMap((r) =>
    r.dueOn === null
      ? []
      : [
          {
            id: r.id,
            name: r.name,
            status: r.status,
            variable: r.variable,
            dueOn: r.dueOn,
            expectedCents: r.expectedCents,
            change: r.change,
          },
        ],
  );
  const freeLite: FreeLite | null =
    free === null || paydayOn === null
      ? null
      : {
          accountId: free.accountId,
          paydayOn,
          balanceCents: free.balanceCents,
          pendingCents: free.billsCents + free.loansCents + free.ownCents,
          freeCents: free.freeCents,
        };

  let snapshot: Snapshot | null = null;
  const loanNames: Record<string, string> = {};
  if (!asOf) {
    const worth = netWorth(db, today, options.now ?? `${today}T12:00:00.000Z`, options.manifest);
    snapshot = { netCents: worth.netCents, loans: {} };
    for (const l of listLoanSummaries(db, today)) {
      snapshot.loans[l.id] = l.paidPct;
      loanNames[l.id] = l.name;
    }
  }

  return {
    today,
    bookStart: bookStartOf(db),
    spending,
    ...(pacePeriods ? { pacePeriods } : {}),
    closes,
    series,
    bills,
    free: freeLite,
    plan: {
      period: capPeriod,
      spentCents: rowsIn(capPeriod),
      cap,
      shared: asOf ? null : sharedLite(db, today, options.manifest),
    },
    snapshot,
    loanNames,
  };
}

/** Para los tests: el saldo de una cuenta a una fecha por el camino lento (el del motor). */
export function balanceAt(
  accounts: readonly Account[],
  entries: readonly JournalEntry[],
  id: string,
  asOf: string,
): number | undefined {
  return balances(accounts, entries, asOf).get(id);
}
