/**
 * Ayudas para los tests de los préstamos (encargo 006). No es código de producción. Todas las
 * cifras son inventadas: el cuadro es el A de `packages/ledger-engine/src/loan.fixtures.ts`.
 */
import { Account, JournalEntry, type LoanInput, type LoanTerms } from "@finanzas/schema";
import type { Db } from "../db/db";
import { ensureUncategorized } from "../import/importer";
import { saveAccount, saveEntry } from "../import/ledger";

/** Hoy en los tests: lunes 2 de noviembre de 2026 (ya cobradas las cuotas 1 a 10). */
export const TODAY = "2026-11-02";
export const NOW = "2026-11-02T09:00:00.000Z";

export const BANK = "banco";

/** El préstamo A de `loan.fixtures.ts` (ledger-engine): 12.000,00 € a 24 cuotas al 3 %. */
export const TERMS_A: LoanTerms = {
  principalCents: 1_200_000,
  signedOn: "2025-12-10",
  firstDueOn: "2026-01-31",
  termMonths: 24,
  rateE6: 30_000,
  dueRule: "EOM",
  dueDay: null,
  businessDay: "PREVIOUS",
  dayCount: "30_360",
  adjustment: "WITH_FIRST",
};

/** Una cuenta de banco con 5.000,00 € de apertura. */
export function addBank(db: Db, id = BANK): void {
  saveAccount(
    db,
    Account.parse({
      id,
      name: "Cuenta del banco",
      type: "ASSET",
      openingBalanceCents: 500_000,
      openingDate: "2025-01-01",
    }),
  );
}

/** Ids deterministas: `x_1`, `x_2`… */
export function counter(prefix = "x"): () => string {
  let n = 0;
  return () => `${prefix}_${++n}`;
}

/** Un solo contador para todo el fichero de tests: cada base es nueva y los ids no se repiten. */
const shared = counter("x");
export const ctx = () => ({ today: TODAY, now: NOW, newId: shared });

/** El préstamo A tal como lo escribiría el usuario: saldo que casa con el cuadro tras la cuota 10. */
export function loanInput(over: Partial<LoanInput> = {}): LoanInput {
  return {
    name: "Hipoteca de prueba",
    lender: "Banco de prueba",
    payAccountId: BANK,
    conceptPattern: "prestamo 0001",
    sharePct: 100,
    compensationPattern: null,
    compensationName: null,
    terms: TERMS_A,
    feeTiers: [
      { pctE6: 5_000, basis: "YEARS_SINCE_SIGNING", fromMonths: 0, toMonths: 60, isMax: true },
      { pctE6: 2_500, basis: "YEARS_SINCE_SIGNING", fromMonths: 60, toMonths: null, isMax: true },
    ],
    securesHome: false,
    statedPending: { on: "2026-10-31", cents: 710_806 },
    ...over,
  };
}

/** Un movimiento del banco como lo deja el importador: dos apuntes, `POSTED` y sin categoría. */
export function addMovement(
  db: Db,
  m: {
    id: string;
    date: string;
    cents: number;
    description: string;
    account?: string;
    /** Con categoría puesta a mano (`MANUAL`). */
    manualCategory?: string;
  },
): void {
  ensureUncategorized(db);
  const counter = m.cents < 0 ? "sin-categoria-gastos" : "sin-categoria-ingresos";
  saveEntry(
    db,
    JournalEntry.parse({
      id: m.id,
      type: m.cents < 0 ? "WITHDRAWAL" : "DEPOSIT",
      status: "POSTED",
      occurredAt: `${m.date}T10:00:00.000Z`,
      settledDate: m.date,
      description: m.description,
      ...(m.manualCategory ? { categoryId: m.manualCategory, categorySource: "MANUAL" } : {}),
      splits: [
        { accountId: m.account ?? BANK, amountCents: m.cents },
        { accountId: counter, amountCents: -m.cents },
      ],
    }),
  );
}
