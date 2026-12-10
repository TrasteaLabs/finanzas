/**
 * Movimientos del fondo de MyInvestor al importar (encargo 003, P2). Tres pasos deterministas que
 * `finishBankMovements` ejecuta antes de las reglas y de `proposeTransfers`:
 *
 *  1. `classifyInvestmentTransfers` (H1): una salida de BBVA cuyo concepto lleva la palabra
 *     «inversión» es una transferencia a `myinvestor-cuenta` (R11). Como MyInvestor no se
 *     sincroniza, se crea la otra pata (`inferred_from_entry_id`) para que la cuenta suba ya. Si
 *     la entrada `INVERSION` de MyInvestor ya estaba importada, se usa esa y no se inventa nada.
 *  2. `matchInferredLegs` (H1): al importar el CSV de MyInvestor, su entrada `INVERSION` se funde
 *     con la pata inferida del mismo importe (±4 días hábiles): el evento pasa a la pata, que
 *     queda `RECONCILED`, y no queda asiento duplicado.
 *  3. `classifyFundPurchases` (H6): cada compra del fondo (cargo con su nombre) es una aportación
 *     (`TRANSFER` a `myinvestor-fondo`), ni gasto ni ingreso. Un abono con el nombre del fondo
 *     (venta o reembolso) no se modela: se queda con una frase que lo explica.
 *
 * Toda escritura de asientos va por `saveEntry` o `updateEntry` (`assertBalanced`, R7).
 */
import { businessDaysBetween } from "@finanzas/ledger-engine";
import { type JournalEntry, TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import { withChanges } from "../books/entries";
import type { Db } from "../db/db";
import { getAccount, loadAccounts, loadEntry, saveEntry, updateEntry } from "../import/ledger";
import { FUND, normalizeConcept } from "./config";
import { ensureFundAccount } from "./setup";

/** Ventana de días hábiles entre la salida de BBVA y la entrada de MyInvestor (la de `detectTransfers`). */
const MAX_BUSINESS_DAYS = 4;

/** Frase de una venta o reembolso del fondo, que este encargo no modela. */
export const SALE_EXPLANATION =
  "Parece una venta o reembolso del fondo; este encargo no los modela";

const CONFIRMED_EXPLANATION = "Transferencia desde BBVA, confirmada por el extracto de MyInvestor.";
const BRIDGE_EXPLANATION = "Transferencia a MyInvestor (concepto «inversión»).";
const INFERRED_EXPLANATION =
  "Deducida de la salida «inversión» de BBVA: el extracto de MyInvestor la confirmará.";
const PURCHASE_EXPLANATION =
  "Compra del fondo: aportación a MyInvestor fondo, ni gasto ni ingreso.";

/** Una regla «concepto → cuenta» (tabla `transfer_rules`, encargo 006, P4). */
export interface TransferRule {
  id: string;
  pattern: string;
  toAccountId: string;
  active: boolean;
}

/** Versión de la base desde la que existe la tabla `transfer_rules` (V11). */
const RULES_SCHEMA_VERSION = 11;

function rulesReady(db: Db): boolean {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version >= RULES_SCHEMA_VERSION;
}

/** Las reglas, por id (las dos de la migración 11 y las que se añadan). */
export function transferRules(db: Db): TransferRule[] {
  if (!rulesReady(db)) return [];
  const rows = db
    .prepare("SELECT id, pattern, to_account_id, active FROM transfer_rules ORDER BY id")
    .all() as unknown as Array<{
    id: string;
    pattern: string;
    to_account_id: string;
    active: number;
  }>;
  return rows.map((r) => ({
    id: r.id,
    pattern: r.pattern,
    toAccountId: r.to_account_id,
    active: r.active === 1,
  }));
}

/** Cambia una regla: activarla o desactivarla y/o el texto que busca. `undefined` si no existe. */
export function updateTransferRule(
  db: Db,
  id: string,
  change: { active?: boolean | undefined; pattern?: string | undefined },
): TransferRule | undefined {
  const current = transferRules(db).find((r) => r.id === id);
  if (!current) return undefined;
  const pattern = change.pattern === undefined ? current.pattern : normalizeConcept(change.pattern);
  const active = change.active ?? current.active;
  db.prepare("UPDATE transfer_rules SET pattern = ?, active = ? WHERE id = ?").run(
    pattern,
    active ? 1 : 0,
    id,
  );
  return { ...current, pattern, active };
}

/** El concepto contiene el texto de la regla como palabra o frase entera (sin tildes ni mayúsculas). */
export function hasWord(description: string, pattern: string): boolean {
  // Sin expresiones regulares: las palabras sueltas, rodeadas de espacios, para que «inversion» no
  // case dentro de «reinversion».
  const words = (text: string) =>
    ` ${normalizeConcept(text)
      .replace(/[^a-z0-9]+/g, " ")
      .trim()} `;
  return words(description).includes(words(pattern));
}

/**
 * ¿Es la entrada que llega a la cuenta destino la de esta regla? En MyInvestor (cuenta remunerada,
 * con intereses y otras entradas) tiene que llevar la misma palabra; el extracto de los PIAS solo
 * trae aportaciones (su concepto es otro: «APORT. PERIOD.»), así que allí basta el importe y la fecha.
 */
function incomingMatches(rule: TransferRule, targetId: string, description: string): boolean {
  return targetId === FUND.cashAccountId ? hasWord(description, rule.pattern) : true;
}

/** Los textos de lo que se dice al usuario: los de siempre para MyInvestor y genéricos para el resto. */
function ruleTexts(targetId: string, targetName: string | undefined) {
  if (targetId === FUND.cashAccountId) {
    return {
      bridge: BRIDGE_EXPLANATION,
      inferred: INFERRED_EXPLANATION,
      confirmed: CONFIRMED_EXPLANATION,
    };
  }
  const name = targetName ?? targetId;
  return {
    bridge: `Transferencia a ${name} (regla de la aportación).`,
    inferred: `Deducida de la salida de BBVA: el extracto de ${name} la confirmará.`,
    confirmed: `Transferencia desde BBVA, confirmada por el extracto de ${name}.`,
  };
}

/**
 * Versión de la base desde la que existen las tablas y la columna del fondo (V10). Las pruebas de
 * migración importan en bases más viejas con el importador de hoy: ahí estos pasos no hacen nada.
 */
const FUND_SCHEMA_VERSION = 10;

function fundSchemaReady(db: Db): boolean {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version >= FUND_SCHEMA_VERSION;
}

const WORD = new RegExp(`\\b${FUND.transferWord}\\b`);

/** El concepto contiene la palabra «inversión» entera (sin tildes ni mayúsculas). */
export function hasTransferWord(description: string): boolean {
  return WORD.test(normalizeConcept(description));
}

/** El concepto lleva el nombre del fondo (alguna de sus variantes). */
export function hasFundName(description: string): boolean {
  const text = normalizeConcept(description);
  return FUND.purchasePatterns.some((p) => text.includes(p));
}

const dateOf = (e: JournalEntry): string => e.settledDate ?? e.occurredAt.slice(0, 10);

const affectsBalance = (e: JournalEntry): boolean =>
  e.status === "POSTED" || e.status === "RECONCILED";

/** Asiento de dos apuntes (cuenta propia + contrapartida), el único que se reclasifica. */
function twoSplits(e: JournalEntry): { own: JournalEntry["splits"][number] } | undefined {
  const [own, counterpart, ...rest] = e.splits;
  return own && counterpart && rest.length === 0 ? { own } : undefined;
}

/** `true` si es un cargo del efectivo de MyInvestor con el nombre del fondo que aún no es `TRANSFER`. */
export function isFundPurchase(e: JournalEntry): boolean {
  const two = twoSplits(e);
  return (
    two !== undefined &&
    two.own.accountId === FUND.cashAccountId &&
    two.own.amountCents < 0 &&
    e.type !== "TRANSFER" &&
    affectsBalance(e) &&
    hasFundName(e.description)
  );
}

/** La compra reescrita como aportación: `cuenta −X`, `fondo +X`, sin categoría, `POSTED`. */
export function asFundContribution(e: JournalEntry, now: string): JournalEntry {
  const own = e.splits[0] as JournalEntry["splits"][number];
  return withChanges(e, {
    type: "TRANSFER",
    status: "POSTED",
    categoryId: undefined,
    categorySource: undefined,
    ruleId: undefined,
    reviewedAt: e.reviewedAt ?? now,
    explanation: PURCHASE_EXPLANATION,
    splits: [own, { accountId: FUND.accountId, amountCents: -own.amountCents }],
  });
}

/** Una pata propia reescrita como transferencia contra la cuenta puente. */
function asBridgeTransfer(e: JournalEntry, now: string, explanation: string): JournalEntry {
  const own = e.splits[0] as JournalEntry["splits"][number];
  return withChanges(e, {
    type: "TRANSFER",
    categoryId: undefined,
    categorySource: undefined,
    ruleId: undefined,
    reviewedAt: e.reviewedAt ?? now,
    explanation,
    splits: [own, { accountId: TRANSFER_BRIDGE_ACCOUNT_ID, amountCents: -own.amountCents }],
  });
}

const inferredLegId = (bankEntryId: string) => `je_inf_${bankEntryId}`;

function pairedIds(db: Db): Set<string> {
  const rows = db
    .prepare("SELECT outgoing_entry_id AS a, incoming_entry_id AS b FROM transfer_candidates")
    .all() as unknown as Array<{ a: string; b: string }>;
  return new Set(rows.flatMap((r) => [r.a, r.b]));
}

/** Ids de las patas que la app dedujo (siguen sin extracto que las confirme si son `POSTED`). */
function inferredFrom(db: Db, entryId: string): string | undefined {
  const row = db
    .prepare("SELECT inferred_from_entry_id AS f FROM journal_entries WHERE id = ?")
    .get(entryId) as { f: string | null } | undefined;
  return row?.f ?? undefined;
}

/** La candidata más cercana en días hábiles (y luego naturales) a `date`, o `undefined`. */
function closest<T extends { date: string; id: string }>(date: string, items: T[]): T | undefined {
  const near = items
    .map((item) => ({ item, days: businessDaysBetween(date, item.date) }))
    .filter((c) => c.days <= MAX_BUSINESS_DAYS)
    .sort(
      (a, b) =>
        a.days - b.days ||
        Math.abs(Date.parse(a.item.date) - Date.parse(date)) -
          Math.abs(Date.parse(b.item.date) - Date.parse(date)) ||
        (a.item.id < b.item.id ? -1 : 1),
    );
  return near[0]?.item;
}

/**
 * H1, primer paso, generalizado (encargo 006, P4): cada regla activa de `transfer_rules` («concepto →
 * cuenta») convierte una salida de BBVA cuyo concepto lleva su palabra en una transferencia a su
 * cuenta (R11). Mira solo los asientos nuevos (`newEntryIds`). Hoy hay dos reglas: «inversión» →
 * MyInvestor (la del 003) y «cuotas sucesivas» → los PIAS. Devuelve cuántas salidas pasaron a
 * transferencia.
 */
export function applyTransferRules(
  db: Db,
  input: { newEntryIds: ReadonlySet<string>; now: string },
): number {
  if (!rulesReady(db)) return 0;
  let changed = 0;
  for (const rule of transferRules(db).filter((r) => r.active)) {
    changed += applyRule(db, rule, input);
  }
  return changed;
}

/** El nombre de siempre del 003: es la misma función, ahora con todas las reglas. */
export const classifyInvestmentTransfers = applyTransferRules;

function applyRule(
  db: Db,
  rule: TransferRule,
  input: { newEntryIds: ReadonlySet<string>; now: string },
): number {
  const target = getAccount(db, rule.toAccountId);
  if (target === undefined) return 0;
  const texts = ruleTexts(target.id, target.name);
  const bbva = new Set(
    loadAccounts(db)
      .filter((a) => a.institution === "BBVA")
      .map((a) => a.id),
  );
  const taken = pairedIds(db);
  let changed = 0;
  for (const id of [...input.newEntryIds].sort()) {
    const bank = loadEntry(db, id);
    if (!bank || !affectsBalance(bank) || bank.type === "TRANSFER") continue;
    if (bank.categorySource === "MANUAL" || taken.has(bank.id)) continue;
    const two = twoSplits(bank);
    if (!two || !bbva.has(two.own.accountId) || two.own.amountCents >= 0) continue;
    if (!hasWord(bank.description, rule.pattern)) continue;
    const date = dateOf(bank);
    if (date < target.openingDate) continue;
    const amount = -two.own.amountCents;

    // ¿Ya estaba importada la entrada de la cuenta destino? Entonces es ella, no una pata inventada.
    const real = closest(
      date,
      loadAccountEntries(db, target.id)
        .filter(
          (e) =>
            e.type !== "TRANSFER" &&
            affectsBalance(e) &&
            e.categorySource !== "MANUAL" &&
            !taken.has(e.id) &&
            inferredFrom(db, e.id) === undefined &&
            twoSplits(e)?.own.amountCents === amount &&
            incomingMatches(rule, target.id, e.description),
        )
        .map((e) => ({ id: e.id, date: dateOf(e), entry: e })),
    );
    updateEntry(db, asBridgeTransfer(bank, input.now, texts.bridge));
    if (real) {
      updateEntry(db, asBridgeTransfer(real.entry, input.now, texts.bridge));
    } else {
      const leg: JournalEntry = {
        id: inferredLegId(bank.id),
        type: "TRANSFER",
        status: "POSTED",
        occurredAt: bank.occurredAt,
        ...(bank.settledDate === undefined ? {} : { settledDate: bank.settledDate }),
        description: bank.description,
        explanation: texts.inferred,
        stagingEventIds: [],
        splits: [
          { accountId: target.id, amountCents: amount },
          { accountId: TRANSFER_BRIDGE_ACCOUNT_ID, amountCents: -amount },
        ],
      };
      saveEntry(db, leg);
      db.prepare("UPDATE journal_entries SET inferred_from_entry_id = ? WHERE id = ?").run(
        bank.id,
        leg.id,
      );
    }
    taken.add(bank.id);
    if (real) taken.add(real.id);
    changed++;
  }
  return changed;
}

function loadAccountEntries(db: Db, accountId: string): JournalEntry[] {
  const ids = db
    .prepare("SELECT entry_id AS id FROM splits WHERE position = 0 AND account_id = ? ORDER BY 1")
    .all(accountId) as unknown as Array<{ id: string }>;
  return ids.flatMap((r) => {
    const e = loadEntry(db, r.id);
    return e ? [e] : [];
  });
}

/**
 * H1, segundo paso, generalizado (encargo 006, P4). Cada entrada nueva de la cuenta destino de una
 * regla activa (la entrada `INVERSION` de MyInvestor, la aportación de los PIAS) busca una pata
 * inferida de esa misma cuenta del mismo importe a ±4 días hábiles. Si hay, el evento se enlaza a la
 * pata (que pasa a `RECONCILED` con la fecha del extracto) y el asiento nuevo se borra: no cuenta
 * dos veces. Devuelve los ids de los asientos nuevos que se han fundido (ya no existen).
 */
export function matchInferredLegs(
  db: Db,
  input: { newEntryIds: ReadonlySet<string>; now: string },
): string[] {
  const merged: string[] = [];
  if (!rulesReady(db)) return merged;
  const legs = db
    .prepare(
      "SELECT id FROM journal_entries WHERE inferred_from_entry_id IS NOT NULL AND status = 'POSTED' ORDER BY id",
    )
    .all() as unknown as Array<{ id: string }>;
  const free = new Map<string, JournalEntry>();
  for (const l of legs) {
    const e = loadEntry(db, l.id);
    if (e) free.set(e.id, e);
  }
  if (free.size === 0) return merged;
  const rules = transferRules(db).filter((r) => r.active);
  const byTarget = new Map(rules.map((r) => [r.toAccountId, r]));
  for (const id of [...input.newEntryIds].sort()) {
    const fresh = loadEntry(db, id);
    if (!fresh || !affectsBalance(fresh) || fresh.type === "TRANSFER") continue;
    const two = twoSplits(fresh);
    if (!two || two.own.amountCents <= 0) continue;
    const rule = byTarget.get(two.own.accountId);
    if (!rule || !incomingMatches(rule, two.own.accountId, fresh.description)) continue;
    const date = dateOf(fresh);
    const leg = closest(
      date,
      [...free.values()]
        .filter(
          (l) =>
            twoSplits(l)?.own.accountId === two.own.accountId &&
            twoSplits(l)?.own.amountCents === two.own.amountCents,
        )
        .map((l) => ({ id: l.id, date: dateOf(l), entry: l })),
    );
    if (!leg) continue;
    free.delete(leg.id);
    // Los eventos del asiento nuevo pasan a la pata; el asiento nuevo sobra.
    db.prepare("UPDATE entry_staging_events SET entry_id = ? WHERE entry_id = ?").run(leg.id, id);
    db.prepare(
      "UPDATE staging_events SET status = 'MATCHED', matched_entry_id = ? WHERE matched_entry_id = ?",
    ).run(leg.id, id);
    // Una pareja de notificación propuesta con este asiento apuntaría a algo que ya no existe.
    db.prepare("DELETE FROM reconcile_candidates WHERE bank_entry_id = ?").run(id);
    db.prepare("DELETE FROM journal_entries WHERE id = ?").run(id);
    updateEntry(
      db,
      withChanges(leg.entry, {
        status: "RECONCILED",
        occurredAt: fresh.occurredAt,
        settledDate: fresh.settledDate,
        description: fresh.description,
        explanation: ruleTexts(two.own.accountId, getAccount(db, two.own.accountId)?.name)
          .confirmed,
      }),
    );
    merged.push(id);
  }
  return merged;
}

/**
 * H6 al importar. Cada compra nueva del fondo pasa a aportación; un abono con su nombre se queda
 * con la frase de «venta o reembolso» (se queda sin categoría, con su frase, y sin tocar el saldo). Devuelve cuántas compras.
 */
export function classifyFundPurchases(
  db: Db,
  input: { newEntryIds: ReadonlySet<string>; now: string },
): number {
  let purchases = 0;
  if (!fundSchemaReady(db)) return purchases;
  for (const id of [...input.newEntryIds].sort()) {
    const entry = loadEntry(db, id);
    if (!entry || !affectsBalance(entry) || entry.type === "TRANSFER") continue;
    const two = twoSplits(entry);
    if (!two || two.own.accountId !== FUND.cashAccountId || !hasFundName(entry.description)) {
      continue;
    }
    if (two.own.amountCents > 0) {
      // Ni se mueve ni se categoriza sola: el saldo sigue siendo el del banco.
      if (entry.explanation === undefined) {
        updateEntry(db, withChanges(entry, { explanation: SALE_EXPLANATION }));
      }
      continue;
    }
    if (!isFundPurchase(entry) || !ensureFundAccount(db)) continue;
    updateEntry(db, asFundContribution(entry, input.now));
    purchases++;
  }
  return purchases;
}
