/**
 * H6 (encargo 006, P3): al dar de alta un préstamo, los pagos que ya estaban importados desde su
 * firma (y las devoluciones de la otra persona) se reescriben como cuotas y compensaciones. Es un
 * paso de datos con código y no SQL suelto porque cada asiento tiene que pasar por `assertBalanced`
 * (regla 7, `updateEntry`).
 *
 *  1. Antes de tocar nada, una copia de la base (`VACUUM INTO`). Si falla, no se hace nada (y el
 *     alta tampoco). `VACUUM` no puede ir dentro de una transacción: si ya hay una abierta, quien la
 *     abrió (la API) hizo la copia antes con `backupDatabase`.
 *  2. Lo que casa con una cuota se reescribe; lo que no, queda en el libro y sale en la cola
 *     (`UNMATCHED`); lo que tiene la categoría puesta a mano no se pisa: sale en la cola
 *     (`RECLASSIFY`) y el usuario decide.
 *  3. Se apunta en `data_steps` (`reclassify-loan-<id>`). Idempotente.
 *
 * `planReclassify` hace lo mismo en memoria: sirve para la vista previa del alta («N pagos casan,
 * M irán a la cola») sin escribir nada.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildSchedule } from "@finanzas/ledger-engine";
import { formatCents, type JournalEntry, type LoanInput } from "@finanzas/schema";
import { conflict } from "../books/errors";
import { type Db, inTransaction } from "../db/db";
import { loadEntries } from "../import/ledger";
import {
  applyCompensation,
  applyInstallment,
  applyUnmatched,
  assetAccountIds,
  type Classification,
  classifyEntry,
  entryDate,
  type LoanState,
  loanState,
} from "./payments";
import { addReviewItem, getLoan, type LoanRow, paymentOf } from "./store";

export const reclassifyStep = (loanId: string) => `reclassify-loan-${loanId}`;
export const backupFileName = (now: string) =>
  `finanzas.antes-006-${now.replace(/[-:TZ.]/g, "").slice(0, 14)}.sqlite`;

/** La carpeta de la base de datos, o `undefined` si es una base en memoria. */
export function databaseDir(db: Db): string | undefined {
  const rows = db.prepare("PRAGMA database_list").all() as Array<{ name: string; file: string }>;
  const file = rows.find((r) => r.name === "main")?.file;
  return file ? dirname(file) : undefined;
}

/** Copia de la base antes de reescribir asientos. Lanza si no se puede (nada ha cambiado). */
export function backupDatabase(db: Db, dir: string, now: string): void {
  const target = join(dir, backupFileName(now));
  try {
    // Una copia ya existente es de antes de la reescritura (el paso solo se apunta al acabar).
    if (!existsSync(target)) db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw conflict(
      `No he podido hacer la copia de la base antes de tocar tus movimientos: ${reason}`,
    );
  }
}

export interface ReclassifyPlan {
  installments: Array<{ entry: JournalEntry; c: Extract<Classification, { kind: "INSTALLMENT" }> }>;
  compensations: JournalEntry[];
  unmatched: Array<{ entry: JournalEntry; c: Extract<Classification, { kind: "UNMATCHED" }> }>;
  /** Cargos con la categoría puesta a mano: no se pisan, se preguntan. */
  manual: Array<{ entry: JournalEntry; c: Classification }>;
}

/** Qué pasaría con lo ya importado desde la firma. No escribe nada. */
export function planReclassify(db: Db, state: LoanState): ReclassifyPlan {
  const plan: ReclassifyPlan = { installments: [], compensations: [], unmatched: [], manual: [] };
  const { loan } = state;
  const entries = loadEntries(db)
    .filter((e) => entryDate(e) >= loan.terms.signedOn && paymentOf(db, e.id) === undefined)
    .sort((a, b) =>
      entryDate(a) < entryDate(b) ? -1 : entryDate(a) > entryDate(b) ? 1 : a.id < b.id ? -1 : 1,
    );
  // El plan va casando cuotas en orden: la copia del conjunto de pagadas se queda en el plan.
  const paid = new Set(state.paid);
  const scratch: LoanState = { ...state, paid };
  for (const entry of entries) {
    const c = classifyEntry(scratch, entry);
    if (c.kind === "NONE") continue;
    if (entry.categorySource === "MANUAL") {
      plan.manual.push({ entry, c });
      continue;
    }
    if (c.kind === "INSTALLMENT") {
      paid.add(c.row.n);
      plan.installments.push({ entry, c });
    } else if (c.kind === "COMPENSATION") plan.compensations.push(entry);
    else plan.unmatched.push({ entry, c });
  }
  return plan;
}

export const planCounts = (p: ReclassifyPlan) => ({
  matched: p.installments.length + p.compensations.length,
  toReview: p.unmatched.length + p.manual.length,
});

export interface ReclassifyResult {
  /** `true` si el paso ya estaba hecho y no se ha tocado nada. */
  skipped: boolean;
  changed: number;
  toReview: number;
}

/** El estado de un préstamo recién guardado, para casar su historial. */
const freshState = (db: Db, loan: LoanRow): LoanState => loanState(db, loan, assetAccountIds(db));

/**
 * Reescribe el historial del préstamo `loanId`. Si no hay ninguna transacción abierta, hace antes la
 * copia en `backupDir` (si se da) y abre la suya; dentro de una transacción ajena no copia (VACUUM no
 * puede) y deja que la transacción lo deshaga todo si algo falla.
 */
export function reclassifyLoanHistory(
  db: Db,
  loanId: string,
  options: { backupDir?: string | undefined; now: string; newId: () => string },
): ReclassifyResult {
  const loan = getLoan(db, loanId);
  const step = reclassifyStep(loanId);
  if (!loan || db.prepare("SELECT 1 FROM data_steps WHERE name = ?").get(step) !== undefined) {
    return { skipped: true, changed: 0, toReview: 0 };
  }
  const plan = planReclassify(db, freshState(db, loan));
  const total =
    plan.installments.length +
    plan.compensations.length +
    plan.unmatched.length +
    plan.manual.length;
  if (total > 0 && options.backupDir !== undefined && !db.isTransaction) {
    backupDatabase(db, options.backupDir, options.now);
  }
  const run = () => {
    // Un solo estado vivo mientras se escribe: las cuotas ya pagadas cuentan para las siguientes.
    const state = freshState(db, loan);
    const ctx = { now: options.now, newId: options.newId };
    for (const { entry, c } of plan.installments) applyInstallment(db, state, entry, c, ctx);
    for (const entry of plan.compensations) applyCompensation(db, state, entry, ctx);
    for (const { entry, c } of plan.unmatched) applyUnmatched(db, state, entry, c, ctx);
    for (const { entry } of plan.manual) {
      addReviewItem(db, {
        id: ctx.newId(),
        loanId: loan.id,
        entryId: entry.id,
        kind: "RECLASSIFY",
        dueOn: null,
        expectedCents: null,
        explanation:
          (entry.splits[0]?.amountCents ?? 0) > 0
            ? `Esta entrada de ${formatCents(entry.splits[0]?.amountCents ?? 0)} coincide con la devolución de «${loan.name}», pero la pusiste tú en otra categoría. ¿La cuento como devolución?`
            : `Este cargo de «${loan.name}» (${formatCents(Math.abs(entry.splits[0]?.amountCents ?? 0))}) lo pusiste tú en otra categoría. ¿Lo paso a «Préstamos»?`,
        createdAt: ctx.now,
      });
    }
    db.prepare("INSERT INTO data_steps (name, done_at, detail) VALUES (?, ?, ?)").run(
      step,
      options.now,
      JSON.stringify({
        changed: plan.installments.length + plan.compensations.length,
        toReview: plan.unmatched.length + plan.manual.length,
      }),
    );
  };
  if (db.isTransaction) run();
  else inTransaction(db, run);
  return {
    skipped: false,
    changed: plan.installments.length + plan.compensations.length,
    toReview: plan.unmatched.length + plan.manual.length,
  };
}

/**
 * La vista previa del alta: cuántos pagos ya importados casarían con una cuota y cuántos irían a la
 * cola, sin escribir nada. `terms` que no dan cuadro lanzan `RangeError` (quien llama lo traduce).
 */
export function previewReclassify(
  db: Db,
  input: LoanInput,
): { matchedPayments: number; toReview: number } {
  const loan: LoanRow = {
    id: "vista-previa",
    name: input.name,
    lender: input.lender,
    accountId: "loan-vista-previa",
    payAccountId: input.payAccountId,
    categoryId: "prestamo-vista-previa",
    terms: input.terms,
    sharePct: input.sharePct,
    conceptPattern: input.conceptPattern,
    compensationPattern: input.compensationPattern,
    compensationName: input.compensationName,
    createdAt: "",
    closedOn: null,
    securesHome: input.securesHome,
  };
  const state: LoanState = {
    loan,
    rows: buildSchedule(input.terms),
    paid: new Set(),
    assetIds: assetAccountIds(db),
  };
  const counts = planCounts(planReclassify(db, state));
  return { matchedPayments: counts.matched, toReview: counts.toReview };
}
