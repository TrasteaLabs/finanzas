/**
 * La ficha y el resumen de un préstamo (encargo 006, P2; H9 y H13): lo que se debe (según el
 * libro), cuándo acaba, la cuota y el tipo de la próxima cuota y el cuadro entero.
 */
import { buildSchedule, daysBetween, simulatePrepayment } from "@finanzas/ledger-engine";
import type {
  LoanCompensation,
  LoanDetail,
  LoanEvent,
  LoanRowState,
  LoanSummary,
  ScheduleRow,
  SimulateRequest,
  SimulateResult,
} from "@finanzas/schema";
import { notFound } from "../books/errors";
import type { Db } from "../db/db";
import { loadEntry } from "../import/ledger";
import { loanDebtCents } from "./ledger";
import { entryDate } from "./payments";
import {
  feeTiers,
  getLoan,
  type LoanRow,
  listLoans,
  loanEvents,
  loanPayments,
  paidInstallments,
} from "./store";

const sumInterest = (rows: readonly ScheduleRow[]) => rows.reduce((a, r) => a + r.interestCents, 0);

/** El tipo que rige en la cuota `n`: el del último cambio que ya vale, o el del contrato. */
function rateAt(loan: LoanRow, events: readonly LoanEvent[], n: number): number {
  let rate = loan.terms.rateE6;
  let from = 0;
  for (const e of events) {
    if (e.kind === "RATE_CHANGE" && e.fromInstallment <= n && e.fromInstallment >= from) {
      rate = e.rateE6;
      from = e.fromInstallment;
    }
  }
  return rate;
}

/** Mi parte de `cents`, en % entero, redondeada a la mitad hacia arriba (todo con enteros). */
const share = (cents: number, pct: number) => Math.floor((2 * cents * pct + 100) / 200);

function summaryOf(
  db: Db,
  loan: LoanRow,
  rows: readonly ScheduleRow[],
  events: readonly LoanEvent[],
  today: string,
): LoanSummary {
  // Sin apertura ni saldo puesto no se sabe lo que se debe: `null`, nunca 0 € (encargo 006, H13).
  const known =
    (
      db.prepare("SELECT COUNT(*) AS n FROM splits WHERE account_id = ?").get(loan.accountId) as {
        n: number;
      }
    ).n > 0;
  const pending = known ? loanDebtCents(db, loan.accountId) : null;
  const next = rows.find((r) => r.dueOn > today);
  const principal = loan.terms.principalCents;
  const paid = pending === null ? 0 : Math.round(((principal - pending) * 100) / principal);
  return {
    id: loan.id,
    name: loan.name,
    lender: loan.lender,
    sharePct: loan.sharePct,
    pendingCents: pending,
    myPendingCents: pending === null ? null : share(pending, loan.sharePct),
    paidPct: Math.min(100, Math.max(0, paid)),
    endsOn: rows.at(-1)?.dueOn ?? null,
    installmentsLeft: rows.filter((r) => r.dueOn > today).length,
    paymentCents: next?.paymentCents ?? 0,
    rateE6: rateAt(loan, events, next?.n ?? rows.length + 1),
    closedOn: loan.closedOn,
    securesHome: loan.securesHome,
  };
}

/** Cada fila con su estado: pagada (con pago en el libro o cubierta por el saldo puesto) y la que toca. */
function rowStates(
  db: Db,
  loan: LoanRow,
  rows: readonly ScheduleRow[],
  events: readonly LoanEvent[],
): LoanRowState[] {
  const paid = paidInstallments(db, loan.id);
  const lastSet = events.filter((e) => e.kind === "BALANCE_SET").at(-1);
  const isPaid = (r: ScheduleRow) =>
    paid.has(r.n) || (lastSet !== undefined && r.dueOn <= lastSet.on);
  const next = rows.find((r) => !isPaid(r))?.n;
  return rows.map((r) => ({ ...r, paid: isPaid(r), next: r.n === next }));
}

/**
 * Lo de la otra persona que devuelve su parte: el mes de la última cuota pagada cuya devolución
 * aún no ha llegado, y la última que llegó. `null` si el préstamo es entero mío.
 */
export function compensationOf(db: Db, loan: LoanRow): LoanCompensation | null {
  if (loan.compensationPattern === null) return null;
  const lastInstallment = loanPayments(db, loan.id, "INSTALLMENT")
    .flatMap((p) => (p.dueOn ? [p.dueOn] : []))
    .sort()
    .at(-1);
  const received = loanPayments(db, loan.id, "COMPENSATION").flatMap((p) => {
    const e = loadEntry(db, p.entryId);
    return e ? [{ on: entryDate(e), cents: e.splits[0]?.amountCents ?? 0 }] : [];
  });
  received.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
  const last = received.at(-1);
  // La devolución puede llegar unos días antes de que venza la cuota: hasta 5 días antes cuenta.
  const pending =
    lastInstallment !== undefined && !received.some((r) => daysBetween(r.on, lastInstallment) <= 5);
  return {
    name: loan.compensationName ?? "La otra persona",
    monthPending: pending ? (lastInstallment as string).slice(0, 7) : null,
    lastOn: last?.on ?? null,
    lastCents: last?.cents ?? null,
  };
}

/** La ficha de un préstamo; 404 si no existe. */
export function loanDetail(db: Db, id: string, today: string): LoanDetail {
  const loan = getLoan(db, id);
  if (!loan) throw notFound(`No existe el préstamo ${id}.`);
  const events = loanEvents(db, id);
  const plain = buildSchedule(loan.terms, events);
  const rows = rowStates(db, loan, plain, events);
  return {
    ...summaryOf(db, loan, plain, events, today),
    terms: loan.terms,
    feeTiers: feeTiers(db, id),
    rows,
    compensation: compensationOf(db, loan),
    interestPaidCents: sumInterest(rows.filter((r) => r.paid)),
    interestLeftCents: sumInterest(rows.filter((r) => !r.paid)),
    conceptPattern: loan.conceptPattern,
  };
}

/** Una línea por préstamo, por nombre. */
export function listLoanSummaries(db: Db, today: string): LoanSummary[] {
  return listLoans(db).map((loan) => {
    const events = loanEvents(db, loan.id);
    return summaryOf(db, loan, buildSchedule(loan.terms, events), events, today);
  });
}

/** «¿Y si amortizo X?»: solo calcula, no apunta nada (H10). 404 si el préstamo no existe. */
export function simulateLoan(db: Db, id: string, req: SimulateRequest): SimulateResult {
  const loan = getLoan(db, id);
  if (!loan) throw notFound(`No existe el préstamo ${id}.`);
  return simulatePrepayment(loan.terms, loanEvents(db, id), req, feeTiers(db, id));
}
