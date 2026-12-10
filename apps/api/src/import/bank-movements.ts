/**
 * Asentar movimientos del banco (fase 4d): la parte común de un extracto (`FILE`) y de Enable
 * Banking (`PSD2`). `importStatement` lee el fichero y la sincronización trae el JSON del banco;
 * los dos acaban aquí con `ParsedMovement[]` por cuenta.
 *
 * Por cada cuenta (`planBankMovements`, solo lee):
 *  1. Lo anterior a `openingDate` se ignora.
 *  2. Lo que ya llegó por la misma fuente se salta: por huella en los ficheros; por `external_id`
 *     (más el importe) en Enable Banking, así un cambio de concepto no duplica ni cambia el texto.
 *  3. Emparejamiento banco-banco con la otra fuente: mismo movimiento del banco = misma cuenta,
 *     fecha de liquidación (`settled_date` = `booking_date` = «Fecha» de BBVA) e importe, uno a uno
 *     dentro de cada día. Si los dos traen saldo posterior, primero se emparejan los de igual
 *     saldo; los que queden, por orden. Un asiento que ya tiene un evento de esta fuente no se
 *     vuelve a usar. El evento emparejado se guarda `MATCHED` contra el asiento existente (se
 *     añade a sus `stagingEventIds`): ni asiento nuevo ni cambio de categoría.
 *  4. El resto es nuevo: evento `POSTED` y asiento contra «Sin categoría».
 *
 * Después (`finishBankMovements`), en la misma transacción y en este orden: conciliar borradores y
 * huérfanos (3b), retiradas de cajero (3e), el fondo de MyInvestor (encargo 003: transferencias
 * «inversión», su entrada en el extracto y las compras), reglas y transferencias (fase 2).
 *
 * Toda escritura de asientos va por `saveEntry` (`assertBalanced`, R7). Lo de un banco entra con
 * confianza 1: es el propio banco, no una suposición.
 */
import { createHash, randomUUID } from "node:crypto";
import { postStagingEvent } from "@finanzas/ledger-engine";
import { localDate } from "@finanzas/panel";
import { fingerprints } from "@finanzas/parsers";
import { type Account, type ParsedMovement, StagingEvent } from "@finanzas/schema";
import { flagOrphans, reconcile } from "../books/reconcile";
import { applyRules, listRules } from "../books/rules";
import { proposeTransfers } from "../books/transfers";
import type { Db } from "../db/db";
import { applyTransferRules, classifyFundPurchases, matchInferredLegs } from "../fund/movements";
import { confirmPlannedBuys } from "../fund/plan";
import { checkMissedInstallments, classifyLoanMovements } from "../loans/payments";
import { fingerprintExists, markStagingPosted, saveEntry, saveStagingEvent } from "./ledger";

/** Contrapartidas genéricas: una por signo, para que ingresos y gastos no se mezclen. */
export const UNCATEGORIZED_EXPENSE_ID = "sin-categoria-gastos";
export const UNCATEGORIZED_REVENUE_ID = "sin-categoria-ingresos";

/** De dónde viene el movimiento del banco. */
export type BankSource = "FILE" | "PSD2";

const other = (source: BankSource): BankSource => (source === "FILE" ? "PSD2" : "FILE");

export interface PlannedMovement {
  movement: ParsedMovement;
  fingerprint: string;
}

export interface MatchedMovement extends PlannedMovement {
  /** Asiento de la otra fuente con el que se empareja. */
  entryId: string;
}

/** Qué pasaría con los movimientos de una cuenta. No escribe nada (lo usa el modo ensayo). */
export interface BankMovementsPlan {
  account: Account;
  source: BankSource;
  /** Nuevos: evento y asiento propios. */
  toInsert: PlannedMovement[];
  /** Mismo movimiento que un asiento de la otra fuente: evento `MATCHED`, sin asiento. */
  matched: MatchedMovement[];
  /** Ya llegaron por esta misma fuente. */
  duplicateCount: number;
  /** Anteriores a la apertura. */
  beforeOpeningCount: number;
}

/** Huella de un movimiento de Enable Banking: cuenta + `external_id` + importe. */
function psd2Fingerprint(accountId: string, externalId: string, amountCents: number): string {
  const hash = createHash("sha256")
    .update(`${accountId}|${externalId}|${amountCents}`, "utf8")
    .digest("hex");
  return `psd2-${hash.slice(0, 24)}`;
}

/**
 * Huellas por fuente. Fichero: las de `parsers` (sin cambios desde la fase 1). Enable Banking: por
 * `external_id`; si el banco no lo da, la de `parsers` con prefijo (nunca chocan con las de un
 * fichero, que son el mismo movimiento y van emparejadas, no fundidas por huella).
 */
function sourceFingerprints(
  accountId: string,
  source: BankSource,
  movements: readonly ParsedMovement[],
): string[] {
  const byContent = fingerprints(accountId, movements);
  if (source === "FILE") return byContent;
  return movements.map((m, i) =>
    m.externalId === undefined
      ? `psd2-${byContent[i] as string}`
      : psd2Fingerprint(accountId, m.externalId, m.amountCents),
  );
}

interface CandidateRow {
  id: string;
  balance: number | null;
}

/** Asientos de la otra fuente en esa cuenta, día e importe que aún no tienen evento de esta. */
function candidates(
  db: Db,
  source: BankSource,
  accountId: string,
  date: string,
  amountCents: number,
): CandidateRow[] {
  return db
    .prepare(
      `SELECT e.id AS id, MAX(o.balance_after_cents) AS balance FROM journal_entries e
       JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
       JOIN entry_staging_events l ON l.entry_id = e.id
       JOIN staging_events o ON o.id = l.staging_event_id AND o.source = ?
       WHERE s0.account_id = ? AND s0.amount_cents = ? AND e.settled_date = ?
         AND e.status <> 'DRAFT'
         AND NOT EXISTS (
           SELECT 1 FROM entry_staging_events l2
           JOIN staging_events t ON t.id = l2.staging_event_id
           WHERE l2.entry_id = e.id AND t.source = ?)
       GROUP BY e.id ORDER BY e.id`,
    )
    .all(other(source), accountId, amountCents, date, source) as unknown as CandidateRow[];
}

/**
 * Decide qué es nuevo, qué ya estaba y qué se empareja con la otra fuente. Solo lee. `movements`
 * en el orden cronológico del parser o del normalizador.
 */
export function planBankMovements(
  db: Db,
  account: Account,
  source: BankSource,
  movements: readonly ParsedMovement[],
): BankMovementsPlan {
  const prints = sourceFingerprints(account.id, source, movements);
  const plan: BankMovementsPlan = {
    account,
    source,
    toInsert: [],
    matched: [],
    duplicateCount: 0,
    beforeOpeningCount: 0,
  };
  const seen = new Set<string>();
  const pending: PlannedMovement[] = [];
  movements.forEach((movement, i) => {
    const fingerprint = prints[i] as string;
    if (movement.date < account.openingDate) plan.beforeOpeningCount++;
    else if (seen.has(fingerprint) || fingerprintExists(db, fingerprint)) plan.duplicateCount++;
    else {
      seen.add(fingerprint);
      pending.push({ movement, fingerprint });
    }
  });

  // Emparejamiento banco-banco, uno a uno dentro de cada día e importe.
  const buckets = new Map<string, PlannedMovement[]>();
  for (const p of pending) {
    const key = `${p.movement.date}|${p.movement.amountCents}`;
    const list = buckets.get(key) ?? [];
    list.push(p);
    buckets.set(key, list);
  }
  const pairOf = new Map<PlannedMovement, string>();
  for (const list of buckets.values()) {
    const first = list[0] as PlannedMovement;
    const free = candidates(
      db,
      source,
      account.id,
      first.movement.date,
      first.movement.amountCents,
    );
    if (free.length === 0) continue;
    const used = new Set<string>();
    // Con saldo posterior en las dos fuentes, primero los de igual saldo.
    for (const p of list) {
      const balance = p.movement.balanceAfterCents;
      if (balance === undefined) continue;
      const c = free.find((f) => !used.has(f.id) && f.balance === balance);
      if (c) {
        used.add(c.id);
        pairOf.set(p, c.id);
      }
    }
    // El resto, por orden.
    for (const p of list) {
      if (pairOf.has(p)) continue;
      const c = free.find((f) => !used.has(f.id));
      if (!c) break;
      used.add(c.id);
      pairOf.set(p, c.id);
    }
  }
  for (const p of pending) {
    const entryId = pairOf.get(p);
    if (entryId === undefined) plan.toInsert.push(p);
    else plan.matched.push({ ...p, entryId });
  }
  return plan;
}

export interface ApplyOptions {
  now: string;
  /** Lote del fichero (solo `FILE`). */
  importBatchId?: string | undefined;
}

function toEvent(
  plan: BankMovementsPlan,
  p: PlannedMovement,
  options: ApplyOptions,
  status: "NEW" | "MATCHED",
  matchedEntryId?: string,
): StagingEvent {
  const { movement } = p;
  return StagingEvent.parse({
    id: `se_${p.fingerprint}`,
    source: plan.source,
    accountId: plan.account.id,
    ...(movement.externalId === undefined ? {} : { externalId: movement.externalId }),
    fingerprint: p.fingerprint,
    rawText: movement.description,
    capturedAt: options.now,
    bookingDate: movement.date,
    ...(movement.valueDate === undefined ? {} : { valueDate: movement.valueDate }),
    description: movement.description,
    amountCents: movement.amountCents,
    ...(movement.balanceAfterCents === undefined
      ? {}
      : { balanceAfterCents: movement.balanceAfterCents }),
    ...(options.importBatchId === undefined ? {} : { importBatchId: options.importBatchId }),
    status,
    ...(matchedEntryId === undefined ? {} : { matchedEntryId }),
  });
}

/** Escribe el plan: eventos, asientos nuevos y vínculos. Devuelve los asientos nuevos. */
export function applyBankMovements(
  db: Db,
  plan: BankMovementsPlan,
  options: ApplyOptions,
): string[] {
  const newEntryIds: string[] = [];
  for (const p of plan.toInsert) {
    const event = toEvent(plan, p, options, "NEW");
    const counterpart =
      p.movement.amountCents < 0 ? UNCATEGORIZED_EXPENSE_ID : UNCATEGORIZED_REVENUE_ID;
    // Antes de tocar la base: si el movimiento no se puede asentar, lanza y se revierte todo.
    const entry = postStagingEvent(event, plan.account.id, counterpart);
    saveStagingEvent(db, event);
    saveEntry(db, entry);
    markStagingPosted(db, event.id, entry.id);
    newEntryIds.push(entry.id);
  }
  const link = db.prepare(
    "INSERT INTO entry_staging_events (entry_id, staging_event_id) VALUES (?, ?)",
  );
  for (const p of plan.matched) {
    const event = toEvent(plan, p, options, "MATCHED", p.entryId);
    saveStagingEvent(db, event);
    link.run(p.entryId, event.id);
  }
  return newEntryIds;
}

export interface FinishResult {
  /** Movimientos nuevos que una regla ha categorizado. */
  categorizedCount: number;
  /** Propuestas de transferencia nuevas. */
  transfersProposed: number;
}

/**
 * Lo que viene tras asentar, en este orden: conciliar los borradores de notificaciones con lo
 * asentado y marcar los huérfanos (3b), aplicar las reglas a lo nuevo y buscar transferencias
 * entre cuentas propias (fase 2).
 */
export function finishBankMovements(
  db: Db,
  input: {
    accountIds: ReadonlySet<string>;
    newEntryIds: ReadonlySet<string>;
    now: string;
  },
): FinishResult {
  reconcile(db, input.now, { accountIds: input.accountIds });
  flagOrphans(db, input.accountIds);
  let transfersProposed = 0;
  // El fondo de MyInvestor y los PIAS (reglas «concepto → cuenta»), antes de las reglas de categoría:
  // ninguna debe categorizar lo que es una aportación.
  const fresh = new Set(input.newEntryIds);
  applyTransferRules(db, { newEntryIds: fresh, now: input.now });
  for (const merged of matchInferredLegs(db, { newEntryIds: fresh, now: input.now })) {
    fresh.delete(merged);
  }
  classifyFundPurchases(db, { newEntryIds: fresh, now: input.now });
  // H5: el extracto confirma las aportaciones previstas, o las da por no hechas.
  confirmPlannedBuys(db, input.now);
  // Los préstamos (encargo 006): cada cuota baja la deuda y la devolución de la otra persona resta
  // del gasto; antes de las reglas y de las transferencias, para que ninguna los toque.
  const newLoanId = () => `lr_${randomUUID()}`;
  classifyLoanMovements(db, { newEntryIds: fresh, now: input.now, newId: newLoanId });
  const categorizedCount = applyRules(db, listRules(db), fresh);
  transfersProposed += proposeTransfers(db, input.now);
  // Una cuota que no llega sale en la cola (una vez); no se inventa ningún pago.
  checkMissedInstallments(db, {
    today: localDate(new Date(input.now)),
    now: input.now,
    newId: newLoanId,
  });
  return { categorizedCount, transfersProposed };
}
