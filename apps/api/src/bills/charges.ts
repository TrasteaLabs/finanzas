/**
 * Lee del libro lo que Recibos necesita (encargo 007, P2): las salidas de dinero de las cuentas
 * propias (candidatas a recibo), los ingresos (nómina y devoluciones). Solo lectura.
 *
 * Quedan fuera de los cargos: lo del grupo «Préstamos» y lo que ya es una cuota de un préstamo
 * dado de alta (son del 006), la compra del fondo (es del 003) y los movimientos que no son de una
 * cuenta de dinero en euros.
 */
import {
  BANK_WORDS,
  billKey,
  type Charge,
  type Cobro,
  isDirectDebit,
  LEGAL_FORMS,
  merchantTokens,
} from "@finanzas/ledger-engine";
import type { Db } from "../db/db";
import { LOAN_GROUP } from "../db/migrations";
import { FUND, normalizeConcept } from "../fund/config";
import { listLoans } from "../loans/store";
import { collapseRepeats } from "./names";

/** El nombre legible de un recibo: las palabras del concepto, en su orden y sin ruido del banco. */
export function tidyName(description: string): string {
  const words = merchantTokens(description).filter(
    (t) => !BANK_WORDS.has(t) && !LEGAL_FORMS.has(t) && !/\d{3,}/.test(t),
  );
  const text = collapseRepeats(words.map((w) => w.toLowerCase()).join(" "));
  return text === "" ? "Recibo" : text.charAt(0).toUpperCase() + text.slice(1);
}

interface Row {
  id: string;
  type: "WITHDRAWAL" | "DEPOSIT" | "TRANSFER";
  description: string;
  date: string;
  categoryId: string | null;
  parentId: string | null;
  accountId: string;
  cents: number;
  counterparts: string | null;
}

/** Un apunte a una cuenta de dinero (ASSET en euros) de un asiento ya asentado, desde `from`. */
function rows(db: Db, from: string, where: string, ...args: string[]): Row[] {
  return db
    .prepare(
      `SELECT e.id AS id, e.type AS type, e.description AS description,
              COALESCE(e.settled_date, substr(e.occurred_at, 1, 10)) AS date,
              e.category_id AS categoryId, c.parent_id AS parentId,
              s.account_id AS accountId, s.amount_cents AS cents,
              CASE WHEN e.type = 'TRANSFER' THEN
                (SELECT group_concat(o.account_id) FROM splits o
                  WHERE o.entry_id = e.id AND o.position <> s.position) END AS counterparts
         FROM journal_entries e
         JOIN splits s ON s.entry_id = e.id
         JOIN accounts a ON a.id = s.account_id AND a.type = 'ASSET' AND a.currency = 'EUR'
         LEFT JOIN categories c ON c.id = e.category_id
        WHERE e.status IN ('POSTED', 'RECONCILED')
          AND COALESCE(e.settled_date, substr(e.occurred_at, 1, 10)) >= ?
          AND ${where}
        ORDER BY date, e.id`,
    )
    .all(from, ...args) as unknown as Row[];
}

function toCharge(r: Row, kind: Charge["kind"]): Charge {
  return {
    entryId: r.id,
    date: r.date,
    amountCents: Math.abs(r.cents),
    key: billKey(r.description),
    accountId: r.accountId,
    kind,
    directDebit: isDirectDebit(r.description),
    name: tidyName(r.description),
  };
}

const OUTFLOW = "e.type IN ('WITHDRAWAL', 'TRANSFER') AND s.amount_cents < 0";

/** Las salidas candidatas a recibo (`BILL`) y los traspasos a otra cuenta propia (`OWN_TRANSFER`). */
export function readCharges(db: Db, from: string, upTo?: string): Charge[] {
  const loanPatterns = listLoans(db).flatMap((l) =>
    [l.conceptPattern, l.compensationPattern].flatMap((p) => (p ? [normalizeConcept(p)] : [])),
  );
  const loanEntries = new Set(
    (
      db.prepare("SELECT entry_id AS id FROM loan_payments").all() as unknown as Array<{
        id: string;
      }>
    ).map((r) => r.id),
  );
  return rows(db, from, OUTFLOW)
    .filter((r) => upTo === undefined || r.date <= upTo)
    .filter((r) => {
      const inLoanGroup = r.categoryId === LOAN_GROUP.id || r.parentId === LOAN_GROUP.id;
      const text = normalizeConcept(r.description);
      return (
        !inLoanGroup &&
        !loanEntries.has(r.id) &&
        !loanPatterns.some((p) => text.includes(p)) &&
        !(r.counterparts ?? "").split(",").includes(FUND.accountId)
      );
    })
    .map((r) => toCharge(r, r.type === "TRANSFER" ? "OWN_TRANSFER" : "BILL"));
}

/** Un cobro de nómina: de qué origen, a qué cuenta y cuánto. */
export interface Income extends Cobro {
  key: string;
  name: string;
  accountId: string;
  /** Categoría «Nómina»: solo estos entran en la nómina automática. */
  payroll: boolean;
}

const INFLOW = "e.type = 'DEPOSIT' AND s.amount_cents > 0";

/** Los ingresos de las cuentas propias, con su origen y, como «cargos», para anular uno devuelto. */
export function readDeposits(
  db: Db,
  from: string,
  upTo?: string,
): { incomes: Income[]; refunds: Charge[] } {
  const deposits = rows(db, from, INFLOW).filter((r) => upTo === undefined || r.date <= upTo);
  return { incomes: deposits.map(toIncome), refunds: deposits.map((r) => toCharge(r, "BILL")) };
}

const toIncome = (r: Row): Income => ({
  date: r.date,
  amountCents: r.cents,
  key: billKey(r.description),
  name: tidyName(r.description),
  accountId: r.accountId,
  payroll: r.categoryId === "nomina",
});

/** Meses de historial: del primer asiento asentado a hoy, ambos meses incluidos (0 si no hay nada). */
export function historyMonths(db: Db, today: string): number {
  const row = db
    .prepare(
      `SELECT MIN(COALESCE(settled_date, substr(occurred_at, 1, 10))) AS first
         FROM journal_entries WHERE status IN ('POSTED', 'RECONCILED')`,
    )
    .get() as { first: string | null };
  if (row.first === null) return 0;
  const idx = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
  return Math.max(0, idx(today) - idx(row.first) + 1);
}

/** La salida de una cuenta de dinero con ese id de asiento, o `undefined` («Convertir en recibo»). */
export function readOutflow(db: Db, entryId: string): Charge | undefined {
  const r = rows(db, "0000-01-01", `${OUTFLOW} AND e.id = ?`, entryId)[0];
  return r ? toCharge(r, r.type === "TRANSFER" ? "OWN_TRANSFER" : "BILL") : undefined;
}
