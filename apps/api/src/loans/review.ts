/**
 * Los avisos de préstamos en la cola de revisión (encargo 006, P3; H3, H8): lo que no cuadra, lo
 * que se ha puesto a mano y las cuotas que no llegan. Cada resolución se puede deshacer: lo que se
 * decidió guarda el asiento tal como estaba antes (`resolution`, en JSON).
 *
 * Toda escritura de asientos va por `updateEntry` (`assertBalanced`, regla 7).
 */
import { randomUUID } from "node:crypto";
import { daysBetween, splitPayment } from "@finanzas/ledger-engine";
import { JournalEntry, type ResolveLoanItem } from "@finanzas/schema";
import type { ReviewLoanItem } from "@finanzas/schema/api";
import { getEntrySummary, withChanges } from "../books/entries";
import { conflict, invalid, notFound } from "../books/errors";
import type { Db } from "../db/db";
import { loadEntry, updateEntry } from "../import/ledger";
import { asInterest, asPrepayment, loanDebtCents, postBalanceSet } from "./ledger";
import {
  type ApplyContext,
  applyCompensation,
  applyInstallment,
  assetAccountIds,
  entryDate,
  loanState,
} from "./payments";
import {
  addLoanEvent,
  closeLoan,
  deleteLoanEventByEntry,
  deletePayment,
  getLoan,
  getReviewItem,
  loanEvents,
  openReviewItems,
  paidInstallments,
  paymentOf,
  recordPayment,
  reopenReviewItem,
  resolveReviewItem,
} from "./store";

/** Los avisos abiertos, con el cargo (si lo hay) y el nombre del préstamo. */
export function loanReviewItems(db: Db): ReviewLoanItem[] {
  return openReviewItems(db).flatMap((item) => {
    const loan = getLoan(db, item.loanId);
    if (!loan) return [];
    const entry = item.entryId ? getEntrySummary(db, item.entryId) : null;
    return [
      {
        id: item.id,
        loanId: item.loanId,
        loanName: loan.name,
        kind: item.kind,
        entry,
        dueOn: item.dueOn,
        expectedCents: item.expectedCents,
        explanation: item.explanation,
      },
    ];
  });
}

const ALLOWED: Record<string, readonly ResolveLoanItem["resolution"][]> = {
  UNMATCHED: ["PAYMENT", "PREPAYMENT", "INTEREST", "NOT_LOAN"],
  RECLASSIFY: ["ACCEPT", "REJECT"],
  MISSED: ["ACK"],
};

interface Stored {
  resolution: ResolveLoanItem["resolution"];
  /** El asiento tal como estaba antes de resolver (para deshacer), o `null` si no se tocó. */
  previous: unknown;
}

/** Un cargo puede ser de una cuota que vence hasta 16 días después (se paga antes del día de cobro). */
const EARLY_DAYS = 16;

/** El último saldo puesto a mano (H1) del préstamo, si lo hay. */
function lastBalanceSet(db: Db, loanId: string): { on: string; pendingCents: number } | undefined {
  return loanEvents(db, loanId)
    .filter((e) => e.kind === "BALANCE_SET")
    .at(-1) as { on: string; pendingCents: number } | undefined;
}

/**
 * Un pago anterior al saldo puesto: ese saldo ya lo daba por pagado. Al apuntarlo como cuota la
 * deuda baja otra vez por su capital, así que se vuelve a poner la deuda en el saldo conocido (un
 * asiento de ajuste por la diferencia) y sigue cuadrando con el banco.
 */
function reapplyBalance(db: Db, loanId: string, entryDate: string, ctx: ApplyContext): void {
  const set = lastBalanceSet(db, loanId);
  const loan = getLoan(db, loanId);
  if (set && loan && entryDate <= set.on) postBalanceSet(db, loan, set, ctx);
}

/**
 * Resuelve un aviso. `PAYMENT` y `ACCEPT` lo reescriben como la cuota sin pagar más cercana (o como
 * la devolución si entra dinero); `PREPAYMENT` lo lleva entero a capital y apunta el evento que
 * rehace el cuadro; `INTEREST`, todo a gasto del préstamo; `NOT_LOAN` y `REJECT`, lo dejan como está.
 */
export function resolveLoanItem(db: Db, id: string, req: ResolveLoanItem, ctx: ApplyContext): void {
  const item = getReviewItem(db, id);
  if (!item) throw notFound(`No existe el aviso ${id}.`);
  if (item.status === "RESOLVED") throw conflict("Ese aviso ya está resuelto: recarga la cola.");
  if (!ALLOWED[item.kind]?.includes(req.resolution)) {
    throw invalid("Esa respuesta no vale para este aviso.");
  }
  const loan = getLoan(db, item.loanId);
  if (!loan) throw notFound(`No existe el préstamo ${item.loanId}.`);

  if (item.kind === "MISSED") {
    resolveReviewItem(
      db,
      id,
      JSON.stringify({ resolution: "ACK", previous: null } satisfies Stored),
      ctx.now,
    );
    return;
  }
  const entry = item.entryId ? loadEntry(db, item.entryId) : undefined;
  if (!entry) throw conflict("El movimiento ya no existe: recarga la cola.");
  if (entry.splits.length !== 2) {
    throw conflict("Ese movimiento tiene más de dos apuntes: no lo toco desde aquí.");
  }
  const own = entry.splits[0];
  const cents = own?.amountCents ?? 0;
  const explanation = `${loan.name}: ${req.resolution === "INTEREST" ? "intereses" : "amortización"} apuntada a mano.`;

  if (req.resolution === "PAYMENT" || req.resolution === "ACCEPT") {
    const state = loanState(db, loan, assetAccountIds(db));
    if (cents > 0) {
      applyCompensation(db, state, entry, ctx);
    } else {
      const paid = -cents;
      const date = entryDate(entry);
      // Un pago anterior al saldo puesto compite solo con las cuotas sin pago real; uno nuevo, con
      // las que el saldo no cubre. Siempre la más antigua cuyo vencimiento case con el cargo.
      const set = lastBalanceSet(db, loan.id);
      const historic = set !== undefined && date <= set.on;
      const taken = historic ? paidInstallments(db, loan.id) : state.paid;
      const row = state.rows.find(
        (r) => !taken.has(r.n) && daysBetween(r.dueOn, date) >= -EARLY_DAYS,
      );
      if (!row)
        throw conflict(
          "No queda ninguna cuota sin pagar a la que asignarlo: prueba con «Es amortización».",
        );
      const parts = splitPayment(row, paid);
      if (parts.principalCents < 0) {
        throw conflict(
          "Ese importe no cubre ni los intereses de la cuota: prueba con «Son intereses».",
        );
      }
      applyInstallment(
        db,
        state,
        entry,
        { kind: "INSTALLMENT", row, paidCents: paid, ...parts },
        ctx,
      );
      if (historic) reapplyBalance(db, loan.id, date, ctx);
    }
  } else if (req.resolution === "PREPAYMENT") {
    const debt = loanDebtCents(db, loan.accountId, entryDate(entry));
    if (-cents > debt)
      throw conflict("Eso es más de lo que debes del préstamo: revisa el importe.");
    updateEntry(db, asPrepayment(loan, entry, explanation, ctx.now));
    recordPayment(db, {
      entryId: entry.id,
      loanId: loan.id,
      kind: "PREPAYMENT",
      installment: null,
      dueOn: null,
      createdAt: ctx.now,
    });
    addLoanEvent(db, {
      id: ctx.newId(),
      loanId: loan.id,
      effectiveOn: entryDate(entry),
      event: {
        kind: "PREPAYMENT",
        on: entryDate(entry),
        amountCents: -cents,
        mode: req.mode as "REDUCE_PAYMENT" | "REDUCE_TERM",
      },
      entryId: entry.id,
      createdAt: ctx.now,
    });
    if (loanDebtCents(db, loan.accountId) === 0) closeLoan(db, loan.id, entryDate(entry));
  } else if (req.resolution === "INTEREST") {
    updateEntry(db, asInterest(loan, entry, explanation, ctx.now));
    recordPayment(db, {
      entryId: entry.id,
      loanId: loan.id,
      kind: "INTEREST",
      installment: null,
      dueOn: null,
      createdAt: ctx.now,
    });
  } else if (req.resolution === "NOT_LOAN" && item.kind === "UNMATCHED") {
    // Vuelve al camino de siempre: otra vez «sin categoría», sin la frase del préstamo.
    updateEntry(db, withChanges(entry, { reviewedAt: undefined, explanation: undefined }));
  }
  resolveReviewItem(
    db,
    id,
    JSON.stringify({ resolution: req.resolution, previous: entry } satisfies Stored),
    ctx.now,
  );
}

/** Deshace una resolución: el asiento vuelve a como estaba y el aviso a la cola. */
export function undoLoanItem(db: Db, id: string, ctx?: ApplyContext): void {
  const item = getReviewItem(db, id);
  if (!item) throw notFound(`No existe el aviso ${id}.`);
  if (item.status !== "RESOLVED" || item.resolution === null) {
    throw conflict("Ese aviso no está resuelto.");
  }
  const stored = JSON.parse(item.resolution) as Partial<Stored> & { auto?: string };
  if (stored.auto !== undefined) {
    throw conflict("Ese aviso se resolvió solo, porque llegó el pago: no hay nada que deshacer.");
  }
  if (stored.previous) {
    const previous = JournalEntry.parse(stored.previous);
    updateEntry(db, previous);
    const payment = paymentOf(db, previous.id);
    if (payment?.kind === "INSTALLMENT" && payment.dueOn !== null) {
      // La cuota vuelve a estar sin pagar: su aviso de «no ha llegado», que se cerró solo, vuelve.
      db.prepare(
        `UPDATE loan_review_items SET status = 'OPEN', resolution = NULL, decided_at = NULL
         WHERE loan_id = ? AND kind = 'MISSED' AND due_on = ? AND resolution = '{"auto":"PAID"}'`,
      ).run(item.loanId, payment.dueOn);
    }
    deletePayment(db, previous.id);
    deleteLoanEventByEntry(db, previous.id);
    if (payment?.kind === "INSTALLMENT") {
      reapplyBalance(
        db,
        item.loanId,
        entryDate(previous),
        ctx ?? { now: new Date().toISOString(), newId: () => `je_${randomUUID()}` },
      );
    }
    const loan = getLoan(db, item.loanId);
    if (loan && loan.closedOn !== null && loanDebtCents(db, loan.accountId) > 0) {
      closeLoan(db, loan.id, null);
    }
  }
  reopenReviewItem(db, id);
}
