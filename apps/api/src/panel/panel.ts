/**
 * `GET /api/panel` (encargo 002, H1): todo lo del panel en una respuesta. Junta lo que ya calculan
 * `accountSummaries`, `dashboard`, `listEntries` y la cola, más el histórico de cierres.
 *
 * - «Hoy» es la fecha de Madrid de `now`, no la del contenedor.
 * - `investments` es la posición del fondo (encargo 003, H7); `null` si no existe la cuenta de
 *   MyInvestor. El saldo total cuenta el fondo a su último precio y la cuenta de efectivo con las
 *   aportaciones previstas restadas (H8).
 */
import { buildSchedule, splitPayment } from "@finanzas/ledger-engine";
import { localDate, shiftMonth } from "@finanzas/panel";
import type { PanelLoanPayment, Period, ScheduleRow } from "@finanzas/schema";
import type {
  DashboardCategory,
  PanelAccount,
  PanelAccountSource,
  PanelGroup,
  PanelInvestments,
  PanelResponse,
} from "@finanzas/schema/api";
import { panelAlerts } from "../alerts/view";
import { panelBills } from "../bills/month";
import { dashboardRange } from "../books/dashboard";
import { listEntries } from "../books/entries";
import { reviewPendingCount } from "../books/review";
import type { Db } from "../db/db";
import { FUND } from "../fund/config";
import { fundPosition } from "../fund/position";
import { loadAccounts, loadEntry } from "../import/ledger";
import type { Manifest } from "../import/manifest";
import { compensationOf } from "../loans/detail";
import { entryDate } from "../loans/payments";
import {
  listLoans,
  loanEvents,
  loanPayments,
  loanSchemaReady,
  paidInstallments,
} from "../loans/store";
import { panelPlan } from "../plan/goals";
import { accountSummaries, plannedCount } from "../server/accounts";
import { moneyValueOf, netWorth } from "../worth/net-worth";
import { monthlyCloses } from "./history";
import { panelSpending, yearPeriods } from "./spending";

const SOURCES: Record<string, PanelAccountSource> = {
  PSD2: "BANK",
  FILE: "FILE",
  ANDROID: "NOTIFICATIONS",
};

const iso = (value: string) => new Date(value).toISOString();

/** Lo último que llegó de cada cuenta: de dónde y cuándo. */
function lastArrivals(db: Db): Map<string, { source: PanelAccountSource; at: string }> {
  const rows = db
    .prepare(
      `SELECT account_id AS accountId, source, MAX(captured_at) AS at FROM staging_events
       WHERE account_id IS NOT NULL GROUP BY account_id`,
    )
    .all() as unknown as Array<{ accountId: string; source: string; at: string }>;
  return new Map(
    rows.map((r) => [r.accountId, { source: SOURCES[r.source] ?? "MANUAL", at: iso(r.at) }]),
  );
}

/** La última sincronización `OK` o la última importación, la más reciente. */
export function dataAsOf(db: Db): string | null {
  const row = db
    .prepare(
      `SELECT MAX(at) AS at FROM (
         SELECT MAX(finished_at) AS at FROM bank_sync_runs WHERE result = 'OK'
         UNION ALL SELECT MAX(imported_at) AS at FROM import_batches)`,
    )
    .get() as { at: string | null };
  return row.at === null ? null : iso(row.at);
}

/** El grupo «Préstamos» (sembrado en la V11): sus cuotas van aparte de los gastos corrientes. */
const LOANS_GROUP_ID = "prestamos";

/** Grupos de gasto: las de primer nivel (o con la madre fuera), con su detalle. */
function groupsOf(categories: readonly DashboardCategory[]): PanelGroup[] {
  const expenses = categories.filter((c) => c.kind === "EXPENSE");
  const ids = new Set(expenses.map((c) => c.categoryId));
  const average = (cents: number) => (cents > 0 ? cents : null);
  return expenses
    .filter((c) => c.parentId === null || !ids.has(c.parentId))
    .map((g) => {
      const children =
        g.categoryId === null ? [] : expenses.filter((c) => c.parentId === g.categoryId);
      const details = children.map((d) => ({
        categoryId: d.categoryId,
        name: d.name,
        totalCents: d.totalCents,
        averagePrevious3Cents: average(d.averagePrevious3Cents),
      }));
      // Lo apuntado al grupo sin detalle, como en el dashboard (H16 del 001).
      if (children.length > 0) {
        const total = g.totalCents - children.reduce((n, c) => n + c.totalCents, 0);
        const avg =
          g.averagePrevious3Cents - children.reduce((n, c) => n + c.averagePrevious3Cents, 0);
        if (total !== 0 || avg !== 0) {
          details.push({
            categoryId: g.categoryId,
            name: `${g.name} (sin detalle)`,
            totalCents: total,
            averagePrevious3Cents: average(avg),
          });
        }
      }
      return {
        categoryId: g.categoryId,
        name: g.name,
        icon: null,
        totalCents: g.totalCents,
        averagePrevious3Cents: average(g.averagePrevious3Cents),
        isNew: g.averagePrevious3Cents <= 0,
        details,
        section: g.categoryId === LOANS_GROUP_ID ? ("LOANS" as const) : ("CURRENT" as const),
      };
    })
    .sort((a, b) => b.totalCents - a.totalCents);
}

/**
 * Las cuotas de préstamo del mes (H5): la del cuadro que vence este mes, con lo que ya se cobró (o lo
 * esperado), lo que devolvió la otra persona y si la devolución falta.
 */
/** Capital e intereses de la cuota, como en el cuadro (el capital es lo pagado menos los intereses). */
function splitOf(row: ScheduleRow, paymentCents: number) {
  const { principalCents, interestCents } = splitPayment(row, paymentCents);
  return { capitalCents: principalCents, interestCents };
}

function loanPaymentsOf(db: Db, month: string): PanelLoanPayment[] {
  if (!loanSchemaReady(db)) return [];
  const result: PanelLoanPayment[] = [];
  for (const loan of listLoans(db)) {
    if (loan.closedOn !== null) continue;
    const row = buildSchedule(loan.terms, loanEvents(db, loan.id)).find((r) =>
      r.dueOn.startsWith(month),
    );
    if (!row) continue;
    const done = loanPayments(db, loan.id, "INSTALLMENT").find((p) => p.installment === row.n);
    const paidEntry = done ? loadEntry(db, done.entryId) : undefined;
    const paymentCents = paidEntry
      ? Math.abs(paidEntry.splits[0]?.amountCents ?? row.paymentCents)
      : row.paymentCents;
    const returned = loanPayments(db, loan.id, "COMPENSATION").reduce((n, p) => {
      const e = loadEntry(db, p.entryId);
      return e && entryDate(e).startsWith(month) ? n + (e.splits[0]?.amountCents ?? 0) : n;
    }, 0);
    const comp = loan.compensationPattern === null ? null : compensationOf(db, loan);
    const pending = comp?.monthPending === month;
    result.push({
      loanId: loan.id,
      name: loan.name,
      paymentCents,
      netCents: paymentCents - returned,
      paidOn: paidEntry ? entryDate(paidEntry) : null,
      compensationName: comp?.name ?? null,
      compensationPending: pending,
      ...splitOf(row, paymentCents),
      compensationExpectedCents: pending
        ? paymentCents - Math.floor((2 * paymentCents * loan.sharePct + 100) / 200)
        : null,
    });
  }
  return result;
}

/**
 * Las cuotas de la ficha «Préstamos»: las que ya se cargaron dentro del periodo (aunque vencieran
 * el mes anterior: su dinero está en el gasto de este) y las que vencen este mes y siguen sin cargo.
 */
function loanCountsOf(db: Db, period: Period, due: readonly PanelLoanPayment[]) {
  const pendingCount = due.filter((l) => l.paidOn === null).length;
  if (!loanSchemaReady(db)) return { paidCount: 0, pendingCount };
  let paidCount = 0;
  for (const loan of listLoans(db)) {
    for (const p of loanPayments(db, loan.id, "INSTALLMENT")) {
      const entry = loadEntry(db, p.entryId);
      if (!entry) continue;
      const date = entryDate(entry);
      if (date >= period.from && date <= period.to) paidCount++;
    }
  }
  return { paidCount, pendingCount };
}

/** Más de estos días desde el último extracto de MyInvestor, la tarjeta lo avisa (H7). */
const STATEMENT_STALE_DAYS = 35;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** La tarjeta «Inversiones»; `null` si no existe la cuenta de MyInvestor. */
function investmentsOf(db: Db, today: string): PanelInvestments | null {
  if (!loadAccounts(db).some((a) => a.id === FUND.cashAccountId)) return null;
  const position = fundPosition(db, today);
  const last = position.lastStatementDate;
  return {
    ...position,
    statementStale: last === null || dayNumber(today) - dayNumber(last) > STATEMENT_STALE_DAYS,
    plannedCount: plannedCount(db, today),
  };
}

/** Todo lo que se calcula una vez para el panel y para los hechos de la frase. */
function gather(db: Db, now: string, manifest?: Manifest) {
  const today = localDate(new Date(now));
  const month = today.slice(0, 7);

  const arrivals = lastArrivals(db);
  const summaries = accountSummaries(db, manifest, today);
  const investments = investmentsOf(db, today);
  // Una cuenta con previsión cuenta con ella (H8). El fondo cuenta a su precio, y lo que aún no
  // tiene precio (previstas y compras recientes) a su coste: así el dinero que sale de la cuenta
  // no desaparece del total mientras llega el precio. Con precio, aportado + previstas +
  // ganancia = valor + lo no valorado.
  const fundInTotal =
    investments === null
      ? null
      : investments.contributedCents + investments.plannedCents + (investments.gainCents ?? 0);
  const accounts: PanelAccount[] = summaries.map((a) => {
    const last = arrivals.get(a.id);
    return {
      accountId: a.id,
      name: a.name,
      balanceCents: a.balanceCents,
      source: last?.source ?? "MANUAL",
      updatedAt: last?.at ?? null,
      ...(a.marketValueCents == null ? {} : { marketValueCents: a.marketValueCents }),
      ...(a.projection == null ? {} : { projection: a.projection }),
      // Una cuenta que espera su primer extracto aún no tiene saldo: ni cifra ni total (019).
      inTotalCents: a.setup?.pending === true ? 0 : moneyValueOf(a, fundInTotal),
      ...(a.setup?.pending === true ? { pending: true } : {}),
    };
  });
  const totalCents = accounts.reduce((n, a) => n + (a.inTotalCents ?? 0), 0);

  // Una cuenta del manifiesto aún sin importar suma en el total con su apertura (como en
  // `GET /api/accounts`): en el histórico, también, desde su fecha de apertura.
  const notImported = summaries.filter((a) => !a.imported);
  const history = monthlyCloses(db, today, 12).map((h) => ({
    ...h,
    closeCents:
      h.closeCents +
      notImported
        .filter((a) => a.openingDate <= h.date)
        .reduce((n, a) => n + a.openingBalanceCents, 0),
  }));
  // El «mes» de las cifras: el natural o, con el ajuste, el de nómina (encargo 010).
  // Los mismos de la gráfica y del detalle del mes: así las medias salen de los mismos meses (022).
  const periods = yearPeriods(db, today);
  const period = periods[periods.length - 1] as Period;
  const previousList = periods.slice(0, -1);
  // El cierre con el que se compara es el del mes anterior al **nombre** del periodo (la frase dice
  // «desde el cierre de <ese mes>»); con el mes natural es el de siempre.
  const previousMonth = shiftMonth(period.month, -1);
  const previousClose = history.find((h) => h.month === previousMonth) ?? null;
  const firstMonth = history[0]?.month ?? month;
  const current = dashboardRange(db, period.month, period, previousList);
  const last = previousList.filter((p) => p.month >= firstMonth).at(-1);
  const previous =
    last === undefined
      ? null
      : { month: last.month, ...dashboardRange(db, last.month, last, []).totals };
  const groups = groupsOf(current.categories);

  return {
    today,
    month,
    accounts,
    totalCents,
    investments,
    history,
    previousClose,
    current,
    previous,
    groups,
    period,
  };
}

export function buildPanel(db: Db, now: string, manifest?: Manifest): PanelResponse {
  const {
    today,
    month,
    accounts,
    totalCents,
    investments,
    history,
    previousClose,
    current,
    previous,
    groups,
    period,
  } = gather(db, now, manifest);
  const worth = netWorth(db, today, now, manifest);
  const hasWorth =
    worth.loans.length > 0 ||
    worth.paidOff.length > 0 ||
    worth.assets.some((a) => a.kind === "HOME" && a.valueCents !== null);
  // Sin ninguna pasada de avisos, el panel no trae `alerts`: todo lo demás queda como estaba.
  const alerts = panelAlerts(db, now);
  const alertsPart = alerts === null ? {} : { alerts };
  // Cuenta común, objetivos y techo (encargo 010, P3): sin nada configurado, el panel no trae `plan`.
  const plan = panelPlan(db, today, manifest);
  const planPart = plan === null ? {} : { plan };
  const loanPayments = loanPaymentsOf(db, month);

  return {
    today,
    month: period.month,
    dataAsOf: dataAsOf(db),
    balance: {
      totalCents,
      previousCloseCents: previousClose?.closeCents ?? null,
      previousCloseDate: previousClose?.date ?? null,
      excludesInvestments: investments === null,
      investmentsPriceDate: investments?.price?.date ?? null,
    },
    accounts,
    history,
    incomeExpense: {
      incomeCents: current.totals.incomeCents,
      expenseCents: current.totals.expenseCents,
      previous,
    },
    groups,
    recent: listEntries(db, { limit: 5 }).entries,
    reviewPendingCount: reviewPendingCount(db),
    investments,
    netWorth: hasWorth
      ? {
          netCents: worth.netCents,
          assetsCents: worth.assetsCents,
          debtsCents: worth.debtsCents,
          previousNetCents: worth.previousNetCents,
        }
      : null,
    loanPayments,
    bills: panelBills(db, today),
    period,
    ...alertsPart,
    ...planPart,
    spending: panelSpending(db, today, current, loanCountsOf(db, period, loanPayments)),
  };
}
