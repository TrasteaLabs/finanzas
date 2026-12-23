/**
 * «Editar» un préstamo mal dado de alta (encargo 024): su nombre, el texto que reconoce sus cargos
 * y el día de cobro. No toca los asientos que ya son cuotas: solo cambia fechas y nombres.
 *
 * - **Día de cobro**: se mueven las fechas de todo el cuadro. El mes de la primera cuota se elige
 *   para que cada cuota siga siendo la misma: el que mejor casa con los cargos ya reconocidos o, sin
 *   ninguno, el más cercano a la fecha que había. Así, de «fin de mes» al día 1, la cuota del 30 de
 *   noviembre pasa al 1 de diciembre y no al 1 de noviembre (que dejaría una cuota de más sin pagar).
 * - **Concepto**: los cargos que ya están en el libro, posteriores al último saldo puesto, que con el
 *   texto nuevo casan con una cuota sin pagar pasan a ser esa cuota. Los de antes ya van dentro del
 *   saldo; los que no casan se quedan como están.
 *
 * Como el resto del alta, no abre transacción: lo hace quien la llama (la API).
 */
import { buildSchedule, daysBetween, installmentDates } from "@finanzas/ledger-engine";
import type {
  DueRule,
  EditLoanRequest,
  EditLoanResult,
  JournalEntry,
  LoanTerms,
} from "@finanzas/schema";
import { invalid, notFound } from "../books/errors";
import type { Db } from "../db/db";
import { loadEntries } from "../import/ledger";
import type { LoanContext } from "./create";
import {
  applyInstallment,
  assetAccountIds,
  checkMissedInstallments,
  classifyEntry,
  entryDate,
  type LoanState,
  loanState,
} from "./payments";
import {
  getLoan,
  installmentPayments,
  type LoanRow,
  loanEvents,
  moveDueDates,
  paymentOf,
  updateLoan,
} from "./store";

/** La primera cuota en el mes `index` (año × 12 + mes) con la regla nueva, sin mirar fines de semana. */
function firstDueIn(index: number, rule: DueRule, day: number | null): string {
  const year = Math.floor(index / 12);
  const month = index % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const d = rule === "DAY" && day !== null ? Math.min(day, last) : last;
  return new Date(Date.UTC(year, month, d)).toISOString().slice(0, 10);
}

/** Las condiciones con el día de cobro nuevo, sin que ninguna cuota cambie de número. */
export function moveDueDay(
  terms: LoanTerms,
  due: { rule: DueRule; day: number | null },
  payments: ReadonlyArray<{ installment: number; on: string }>,
): LoanTerms {
  const day = due.rule === "DAY" ? due.day : null;
  const before = installmentDates(terms);
  const month =
    Number(terms.firstDueOn.slice(0, 4)) * 12 + Number(terms.firstDueOn.slice(5, 7)) - 1;
  const known =
    payments.length > 0 ? payments : [{ installment: 1, on: before[0] ?? terms.firstDueOn }];
  let best: { terms: LoanTerms; cost: number } | null = null;
  // El mismo mes primero: a igual distancia, gana.
  for (const offset of [0, 1, -1]) {
    const next: LoanTerms = {
      ...terms,
      dueRule: due.rule,
      dueDay: day,
      firstDueOn: firstDueIn(month + offset, due.rule, day),
    };
    const dates = installmentDates(next);
    if ((dates[0] as string) < terms.signedOn) continue;
    const cost = known.reduce(
      (n, p) => n + Math.abs(daysBetween(dates[p.installment - 1] ?? p.on, p.on)),
      0,
    );
    if (best === null || cost < best.cost) best = { terms: next, cost };
  }
  if (best === null) throw invalid("Con ese día, la primera cuota sería de antes de la firma.");
  return best.terms;
}

/** Los cargos del libro que, con el concepto nuevo, son una cuota sin pagar. No escribe nada. */
function newInstallments(db: Db, state: LoanState) {
  const lastSet = loanEvents(db, state.loan.id)
    .filter((e) => e.kind === "BALANCE_SET")
    .at(-1);
  const from = lastSet ? lastSet.on : null;
  const inQueue = db.prepare(
    "SELECT 1 FROM loan_review_items WHERE entry_id = ? AND status = 'OPEN'",
  );
  const scratch: LoanState = { ...state, paid: new Set(state.paid) };
  const found: Array<{
    entry: JournalEntry;
    c: Extract<ReturnType<typeof classifyEntry>, { kind: "INSTALLMENT" }>;
  }> = [];
  const entries = loadEntries(db)
    .filter(
      (e) =>
        entryDate(e) >= state.loan.terms.signedOn &&
        (from === null || entryDate(e) > from) &&
        e.categorySource !== "MANUAL" &&
        paymentOf(db, e.id) === undefined &&
        inQueue.get(e.id) === undefined,
    )
    .sort((a, b) => entryDate(a).localeCompare(entryDate(b)) || a.id.localeCompare(b.id));
  for (const entry of entries) {
    const c = classifyEntry(scratch, entry);
    if (c.kind !== "INSTALLMENT") continue;
    scratch.paid.add(c.row.n);
    found.push({ entry, c });
  }
  return found;
}

/** Cambia nombre, concepto y día de cobro. Sin `confirm`, solo enseña cómo quedarían las fechas. */
export function editLoan(
  db: Db,
  id: string,
  req: EditLoanRequest,
  ctx: LoanContext,
): EditLoanResult {
  const loan = getLoan(db, id);
  if (!loan) throw notFound(`No existe el préstamo ${id}.`);
  const events = loanEvents(db, id);
  const moves =
    req.due !== undefined &&
    (req.due.rule !== loan.terms.dueRule ||
      (req.due.rule === "DAY" && req.due.day !== loan.terms.dueDay));
  const terms =
    req.due !== undefined && moves
      ? moveDueDay(loan.terms, req.due, installmentPayments(db, id))
      : loan.terms;
  const next: LoanRow = {
    ...loan,
    name: req.name ?? loan.name,
    conceptPattern: req.conceptPattern ?? loan.conceptPattern,
    terms,
  };
  const newConcept = next.conceptPattern !== loan.conceptPattern && loan.closedOn === null;
  // `loanState` lee eventos y pagos por id: con las condiciones nuevas da ya el cuadro nuevo.
  const matches = newConcept ? newInstallments(db, loanState(db, next, assetAccountIds(db))) : [];

  if (req.confirm) {
    updateLoan(db, next, loan.name);
    if (moves) {
      moveDueDates(db, id, installmentDates(loan.terms), installmentDates(terms));
    }
    const state = loanState(db, next, assetAccountIds(db));
    for (const { entry, c } of matches) applyInstallment(db, state, entry, c, ctx);
    // Los avisos de «no ha llegado» que seguían abiertos se han quitado al mover las fechas: vuelven
    // los que tocan con las nuevas.
    if (moves) checkMissedInstallments(db, ctx);
  }

  const dates = (t: LoanTerms) => {
    const rows = buildSchedule(t, events);
    return {
      nextOn: rows.find((r) => r.dueOn > ctx.today)?.dueOn ?? null,
      endsOn: rows.at(-1)?.dueOn ?? null,
    };
  };
  return {
    before: dates(loan.terms),
    after: dates(terms),
    matchedPayments: matches.length,
    applied: req.confirm,
  };
}
