/**
 * El mes de Recibos (encargo 007, P2; H1, H4, H5, H6, H8, H9): recibos, cuotas de préstamo (del
 * 006, solo lectura) y traspasos a otras cuentas propias, con sus estados, totales, la próxima
 * nómina y «libre hasta la nómina». Todo se calcula al leer a partir del libro: no hay datos
 * derivados guardados y nunca se escribe un asiento.
 */
import {
  addDays,
  type BillDef,
  billMonth,
  type Charge,
  type Cobro,
  daysBetween,
  detectRecurring,
  freeUntilPayday,
  LATE_AFTER_DAYS,
  linkCharges,
  nextPayday,
} from "@finanzas/ledger-engine";
import type {
  BillProposal,
  BillRow,
  BillsMonth,
  FreeUntilPayday,
  PanelBills,
  Payday,
} from "@finanzas/schema";
import type { PaydayCandidate } from "@finanzas/schema/api";
import type { Db } from "../db/db";
import { computeBalances, getAccount, loadEntry } from "../import/ledger";
import { loanDetail } from "../loans/detail";
import { entryDate } from "../loans/payments";
import { listLoans, loanPayments } from "../loans/store";
import { historyMonths, type Income, readCharges, readDeposits } from "./charges";
import { type BillRecord, getPayday, listBills, listDismissals, toDef } from "./store";

/** El historial que se lee del libro: 15 meses atrás desde el mes de hoy. */
const HISTORY_MONTHS = 15;
/** Un ingreso de nómina cuenta como reciente si es de los últimos 70 días. */
const RECENT_PAYROLL_DAYS = 70;

const monthIdx = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
const monthOf = (idx: number) =>
  `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
const nextMonth = (month: string) => monthOf(monthIdx(`${month}-01`) + 1);

/** Todo lo que se lee del libro para un día, para no repetir las consultas. */
export interface BillsContext {
  db: Db;
  today: string;
  records: BillRecord[];
  defs: BillDef[];
  charges: Charge[];
  refunds: Charge[];
  incomes: Income[];
  linked: Map<string, Charge[]>;
  /** La categoría de cada asiento que tiene una, y la madre de cada categoría (encargo 014). */
  entryCategory: Map<string, string>;
  parentOf: Map<string, string | null>;
}

/** Categoría de las suscripciones (encargo 014): un recibo en ella, o en un detalle suyo, lo es. */
export const SUBSCRIPTIONS_CATEGORY_ID = "suscripciones";

/** Cuántos de los últimos cargos deciden la categoría de un recibo sin categoría a mano. */
const CATEGORY_FROM_LAST = 3;

/**
 * La categoría de un recibo (encargo 014): la puesta a mano o, si no, la que más se repite entre
 * sus 3 últimos cargos (a igualdad, la del más reciente). `null` si ninguno tiene categoría.
 */
export function billCategory(
  ctx: Pick<BillsContext, "linked" | "entryCategory">,
  rec: Pick<BillRecord, "id" | "categoryId">,
): string | null {
  if (rec.categoryId !== null) return rec.categoryId;
  const last = [...(ctx.linked.get(rec.id) ?? [])]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, CATEGORY_FROM_LAST)
    .map((c) => ctx.entryCategory.get(c.entryId))
    .filter((c): c is string => c !== undefined);
  const count = new Map<string, number>();
  for (const c of last) count.set(c, (count.get(c) ?? 0) + 1);
  let best: string | null = null;
  for (const c of last) if (best === null || (count.get(c) ?? 0) > (count.get(best) ?? 0)) best = c;
  return best;
}

/** ¿Es Suscripciones o un detalle suyo? */
export function isSubscription(
  ctx: Pick<BillsContext, "parentOf">,
  categoryId: string | null,
): boolean {
  if (categoryId === null) return false;
  return (
    categoryId === SUBSCRIPTIONS_CATEGORY_ID ||
    ctx.parentOf.get(categoryId) === SUBSCRIPTIONS_CATEGORY_ID
  );
}

/**
 * `asOf`: lee solo lo que había hasta `today` (el ensayo de Avisos recorre días pasados); sin él,
 * todo lo asentado, como siempre.
 */
export function loadContext(db: Db, today: string, asOf = false): BillsContext {
  const from = `${monthOf(monthIdx(today) - HISTORY_MONTHS)}-01`;
  const records = listBills(db);
  const defs = records.map(toDef);
  const upTo = asOf ? today : undefined;
  const charges = readCharges(db, from, upTo);
  const { incomes, refunds } = readDeposits(db, from, upTo);
  const byId = new Map(charges.map((c) => [c.entryId, c]));
  const linked = new Map<string, Charge[]>(defs.map((d) => [d.id, []]));
  for (const [entryId, billId] of linkCharges(defs, charges)) {
    linked.get(billId)?.push(byId.get(entryId) as Charge);
  }
  const entryCategory = new Map(
    (
      db
        .prepare(
          "SELECT id, category_id AS categoryId FROM journal_entries WHERE category_id IS NOT NULL",
        )
        .all() as Array<{ id: string; categoryId: string }>
    ).map((r) => [r.id, r.categoryId]),
  );
  const parentOf = new Map(
    (
      db.prepare("SELECT id, parent_id AS parentId FROM categories").all() as Array<{
        id: string;
        parentId: string | null;
      }>
    ).map((r) => [r.id, r.parentId]),
  );
  return {
    entryCategory,
    parentOf,
    db,
    today,
    records,
    defs,
    charges,
    refunds,
    incomes,
    linked,
  };
}

/** Los «posibles recibos»: lo que se repite en el libro y todavía no es recibo ni se descartó. */
export function proposalsOf(ctx: BillsContext): BillProposal[] {
  return detectRecurring(ctx.charges, {
    today: ctx.today,
    known: ctx.defs.flatMap((d) => d.keys),
    dismissed: listDismissals(ctx.db),
  });
}

function billRows(ctx: BillsContext, month: string): { bills: BillRow[]; own: BillRow[] } {
  const bills: BillRow[] = [];
  const own: BillRow[] = [];
  for (const rec of ctx.records) {
    const def = ctx.defs.find((d) => d.id === rec.id) as BillDef;
    const refunds = ctx.refunds.filter((r) => def.keys.some((k) => k.key === r.key));
    const categoryId = billCategory(ctx, rec);
    const row: BillRow = {
      ...billMonth(def, ctx.linked.get(rec.id) ?? [], refunds, month, ctx.today),
      name: rec.name,
      accountId: rec.accountId,
      kind: rec.kind,
      sharePct: null,
      loanId: null,
      categoryId,
      categoryManual: rec.categoryId !== null,
      subscription: isSubscription(ctx, categoryId),
    };
    (rec.kind === "BILL" ? bills : own).push(row);
  }
  const byDue = (a: BillRow, b: BillRow) =>
    (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || a.name.localeCompare(b.name);
  return { bills: bills.sort(byDue), own: own.sort(byDue) };
}

/** Las cuotas de los préstamos vivos que vencen en el mes, tal como las cuenta el 006. */
function loanRows(ctx: BillsContext, month: string): BillRow[] {
  const out: BillRow[] = [];
  for (const loan of listLoans(ctx.db)) {
    if (loan.closedOn !== null) continue;
    const payments = loanPayments(ctx.db, loan.id, "INSTALLMENT");
    for (const r of loanDetail(ctx.db, loan.id, ctx.today).rows) {
      if (r.dueOn.slice(0, 7) !== month) continue;
      // El cargo de esa cuota, si está en el libro: cuándo y cuánto. Una cuota cubierta por el saldo
      // que se puso al darlo de alta está pagada, pero no se sabe cuándo.
      const payment = payments.find((p) => p.installment === r.n);
      const entry = payment ? loadEntry(ctx.db, payment.entryId) : undefined;
      const late = !r.paid && daysBetween(r.dueOn, ctx.today) >= LATE_AFTER_DAYS;
      out.push({
        id: `loan:${loan.id}`,
        kind: "LOAN",
        name: loan.name,
        accountId: loan.payAccountId,
        period: "MONTHLY",
        status: r.paid ? "PAID" : late ? "LATE" : "PENDING",
        dueOn: r.dueOn,
        expectedCents: r.paymentCents,
        variable: false,
        minCents: null,
        maxCents: null,
        paidOn: entry ? entryDate(entry) : null,
        paidCents: entry
          ? Math.abs(entry.splits[0]?.amountCents ?? r.paymentCents)
          : r.paid
            ? r.paymentCents
            : null,
        entryIds: [],
        doubleCharged: false,
        change: null,
        sharePct: loan.sharePct < 100 ? loan.sharePct : null,
        loanId: loan.id,
        daysLate: late ? daysBetween(r.dueOn, ctx.today) : 0,
        categoryId: loan.categoryId,
        categoryManual: false,
        subscription: false,
      });
    }
  }
  return out.sort((a, b) => (a.dueOn as string).localeCompare(b.dueOn as string));
}

/** Los recibos, las cuotas y los traspasos de un mes. */
export function rowsFor(ctx: BillsContext, month: string) {
  return { ...billRows(ctx, month), loans: loanRows(ctx, month) };
}

const sum = (rows: readonly BillRow[], f: (r: BillRow) => number) =>
  rows.reduce((a, r) => a + f(r), 0);
const paidOf = (rows: readonly BillRow[]) =>
  sum(rows, (r) => (r.status === "PAID" ? (r.paidCents ?? r.expectedCents) : 0));
const leftOf = (rows: readonly BillRow[]) =>
  sum(rows, (r) => (r.status === "PENDING" || r.status === "LATE" ? r.expectedCents : 0));

/** La nómina: la elegida a mano o, si no, la de importe mayor entre las cobradas hace poco. */
export function paydayOf(ctx: BillsContext): { payday: Payday; accountId: string } | null {
  const chosen = getPayday(ctx.db);
  const past = ctx.incomes.filter((i) => i.date <= ctx.today);
  const byKey = (key: string) => past.filter((i) => i.key === key);
  const payroll = past.filter((i) => i.payroll);
  const recentFrom = addDays(ctx.today, -RECENT_PAYROLL_DAYS);
  const recent = [...new Set(payroll.filter((i) => i.date >= recentFrom).map((i) => i.key))];
  const medianOf = (key: string) => {
    const amounts = byKey(key)
      .map((i) => i.amountCents)
      .sort((a, b) => a - b);
    return amounts[Math.floor(amounts.length / 2)] as number;
  };
  const latest = (key: string) =>
    byKey(key)
      .map((i) => i.date)
      .sort()
      .at(-1) as string;
  const auto =
    recent.sort((a, b) => medianOf(b) - medianOf(a) || latest(b).localeCompare(latest(a)))[0] ??
    payroll.map((i) => i.key).sort((a, b) => latest(b).localeCompare(latest(a)))[0];
  const key = chosen ?? auto;
  if (key === undefined) return null;
  const cobros = byKey(key);
  const next = nextPayday(cobros, ctx.today);
  if (next === null) return null;
  const last = [...cobros].sort((a, b) => a.date.localeCompare(b.date)).at(-1) as Income;
  return {
    payday: { ...next, key, name: last.name, chosen: chosen !== null },
    accountId: last.accountId,
  };
}

/**
 * Los cobros de la nómina (la de `paydayOf`) hasta hoy, para los periodos de nómina (encargo 010).
 * `[]` si no hay nómina conocida.
 */
export function paydayCobros(ctx: BillsContext): Cobro[] {
  const pay = paydayOf(ctx);
  if (pay === null) return [];
  return ctx.incomes
    .filter((i) => i.key === pay.payday.key && i.date <= ctx.today)
    .map((i) => ({ date: i.date, amountCents: i.amountCents }));
}

/**
 * Lo del mes pasado que sigue sin cobrarse (022): una cuota que vencía a fin de mes no deja de
 * deberse el día 1. Un recibo ya cobrado o parado este mes se da por saltado, no por pendiente.
 */
function overdueRows(ctx: BillsContext, month: string): BillRow[] {
  const before = rowsFor(ctx, monthOf(monthIdx(`${month}-01`) - 1));
  const { bills, own } = rowsFor(ctx, month);
  const done = new Set(
    [...bills, ...own]
      .filter((r) => r.status === "PAID" || r.status === "STOPPED")
      .map((r) => r.id),
  );
  return [...[...before.bills, ...before.own].filter((r) => !done.has(r.id)), ...before.loans];
}

/** «Libre hasta la nómina», de lo pendiente o retrasado en la cuenta de la nómina. */
function freeOf(
  ctx: BillsContext,
  pay: { payday: Payday; accountId: string },
): FreeUntilPayday | null {
  const balance = computeBalances(ctx.db, ctx.today).get(pay.accountId);
  if (balance === undefined) return null;
  const now = ctx.today.slice(0, 7);
  const rows = [
    ...overdueRows(ctx, now),
    ...[now, nextMonth(now)].flatMap((m) => {
      const r = rowsFor(ctx, m);
      return [...r.bills, ...r.own, ...r.loans];
    }),
  ];
  const items = rows
    .filter(
      (r) =>
        r.accountId === pay.accountId &&
        (r.status === "PENDING" || r.status === "LATE") &&
        r.dueOn !== null,
    )
    .map((r) => ({ dueOn: r.dueOn as string, cents: r.expectedCents, kind: r.kind }));
  const accountName = getAccount(ctx.db, pay.accountId)?.name;
  return {
    accountId: pay.accountId,
    ...(accountName === undefined ? {} : { accountName }),
    ...freeUntilPayday(balance, items, pay.payday.on, ctx.today),
  };
}

/** El mes `YYYY-MM` de Recibos. `dataAt` es la hora de los últimos datos (la pone quien llama). */
export function billsMonth(
  db: Db,
  month: string,
  today: string,
  dataAt: string | null,
): BillsMonth {
  const ctx = loadContext(db, today);
  const { bills, own, loans } = rowsFor(ctx, month);
  const pay = paydayOf(ctx);
  const endOfMonth = addDays(`${nextMonth(month)}-01`, -1);
  const upcoming =
    pay !== null && pay.payday.on > endOfMonth
      ? (() => {
          const r = rowsFor(ctx, nextMonth(month));
          return [...r.bills, ...r.own, ...r.loans].filter(
            (x) =>
              (x.status === "PENDING" || x.status === "LATE") &&
              x.dueOn !== null &&
              x.dueOn <= pay.payday.on,
          );
        })()
      : [];
  return {
    month,
    today,
    dataAt,
    bills,
    loans,
    own,
    totals: {
      bills: { paidCents: paidOf(bills), leftCents: leftOf(bills) },
      all: {
        paidCents: paidOf([...bills, ...loans, ...own]),
        leftCents: leftOf([...bills, ...loans, ...own]),
      },
    },
    upcoming,
    proposalsCount: proposalsOf(ctx).length,
    payday: pay?.payday ?? null,
    free: pay === null ? null : freeOf(ctx, pay),
    historyMonths: historyMonths(db, today),
  };
}

/** Los orígenes de ingresos entre los que el usuario puede elegir su nómina, el más reciente primero. */
export function paydayCandidates(db: Db, today: string): PaydayCandidate[] {
  const ctx = loadContext(db, today);
  const byKey = new Map<string, Income[]>();
  for (const i of ctx.incomes) {
    if (i.date <= today && i.key !== "") byKey.set(i.key, [...(byKey.get(i.key) ?? []), i]);
  }
  return [...byKey.entries()]
    .map(([key, list]) => {
      const last = [...list].sort((a, b) => a.date.localeCompare(b.date)).at(-1) as Income;
      return {
        key,
        name: last.name,
        lastOn: last.date,
        lastCents: last.amountCents,
        count: list.length,
        payroll: list.some((i) => i.payroll),
      };
    })
    .sort((a, b) => b.lastOn.localeCompare(a.lastOn) || a.key.localeCompare(b.key));
}

/** La tarjeta «Recibos de <mes>» del panel; `null` si aún no hay recibos ni nómina. */
export function panelBills(db: Db, today: string): PanelBills | null {
  const month = today.slice(0, 7);
  const m = billsMonth(db, month, today, null);
  if (m.bills.length + m.loans.length + m.own.length === 0 && m.payday === null) return null;
  return {
    month,
    paidCents: m.totals.all.paidCents,
    leftCents: m.totals.all.leftCents,
    leftCount: [...m.bills, ...m.loans, ...m.own].filter(
      (r) => r.status === "PENDING" || r.status === "LATE",
    ).length,
    freeCents: m.free?.freeCents ?? null,
    paydayOn: m.payday?.on ?? null,
  };
}

/**
 * Lo que Avisos (008) lee de Recibos: los recibos del mes de hoy y del anterior (estado, subida) y «libre hasta la
 * nómina». No recalcula nada: son las mismas filas de `billsMonth`.
 */
export function billsForAlerts(
  db: Db,
  today: string,
  asOf = false,
): { rows: BillRow[]; free: FreeUntilPayday | null; paydayOn: string | null } {
  const ctx = loadContext(db, today, asOf);
  // El mes pasado también: un recibo de allí puede seguir sin llegar, y una subida se ve dos meses.
  const previous = monthOf(monthIdx(today) - 1);
  const { bills } = rowsFor(ctx, today.slice(0, 7));
  const pay = paydayOf(ctx);
  return {
    rows: [...rowsFor(ctx, previous).bills, ...bills],
    free: pay === null ? null : freeOf(ctx, pay),
    paydayOn: pay?.payday.on ?? null,
  };
}

/**
 * Lo que Avisos (008) cuenta en «Tu semana»: recibos y cuotas pagados entre `from` y `to`, los que
 * vencen desde `today` en siete días y los recibos que bajaron en la semana. Mismas filas que
 * `billsMonth`; no recalcula estados.
 */
export function billsForWeek(
  db: Db,
  today: string,
  week: { from: string; to: string },
  asOf = false,
): {
  paid: { count: number; cents: number };
  coming: { count: number; cents: number };
  downs: { billName: string; fromCents: number; toCents: number }[];
} {
  const ctx = loadContext(db, today, asOf);
  const comingTo = addDays(today, 6);
  const months = new Set([
    week.from.slice(0, 7),
    week.to.slice(0, 7),
    today.slice(0, 7),
    comingTo.slice(0, 7),
  ]);
  const paid = { count: 0, cents: 0 };
  const coming = { count: 0, cents: 0 };
  const downs: { billName: string; fromCents: number; toCents: number }[] = [];
  // Una cuota que vencía a fin del mes anterior se cobra a veces ya en esta semana (022).
  const before = monthOf(monthIdx(week.from) - 1);
  for (const r of loanRows(ctx, before)) {
    if (r.paidOn !== null && r.paidOn >= week.from && r.paidOn <= week.to) {
      paid.count += 1;
      paid.cents += r.paidCents ?? r.expectedCents;
    }
  }
  for (const m of [...months].sort()) {
    const { bills, loans } = rowsFor(ctx, m);
    for (const r of [...bills, ...loans]) {
      if (
        r.status === "PAID" &&
        r.paidOn !== null &&
        r.paidOn >= week.from &&
        r.paidOn <= week.to
      ) {
        paid.count += 1;
        paid.cents += r.paidCents ?? r.expectedCents;
      }
      if (
        (r.status === "PENDING" || r.status === "LATE") &&
        r.dueOn !== null &&
        r.dueOn >= today &&
        r.dueOn <= comingTo
      ) {
        coming.count += 1;
        coming.cents += r.expectedCents;
      }
      if (
        r.kind === "BILL" &&
        r.change?.direction === "DOWN" &&
        r.change.on >= week.from &&
        r.change.on <= week.to
      ) {
        downs.push({ billName: r.name, fromCents: r.change.fromCents, toCents: r.change.toCents });
      }
    }
  }
  return { paid, coming, downs };
}
