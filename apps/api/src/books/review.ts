/**
 * Cola de revisión (decisión 5): sin categoría (agrupados por comercio normalizado), pendientes
 * (`PENDING_REVIEW`), transferencias propuestas y, desde 3b, parejas borrador ↔ extracto y
 * notificaciones en espera. Y sus acciones: confirmar, corregir, ignorar.
 */
import { normalizeMerchant, ruleFromCorrection } from "@finanzas/categorizer";
import { isPersonMovement } from "@finanzas/categorizer/ai-input";
import type {
  AcceptBatchRequest,
  AcceptBatchResponse,
  CategoryProposal,
  CorrectionResponse,
  EntrySummary,
  ReviewFundItem,
  ReviewLoanItem,
  ReviewResponse,
  TransferProposal,
  UncategorizedGroup,
} from "@finanzas/schema/api";
import { classifierFor } from "../ai/classifier";
import type { Db } from "../db/db";
import { asFundContribution, isFundPurchase } from "../fund/movements";
import { loadEntry, updateEntry } from "../import/ledger";
import { waitingNotifications } from "../ingest/ingest";
import { loanReviewItems } from "../loans/review";
import { fittingCategory } from "./categories";
import {
  getEntryRow,
  getEntrySummary,
  IN_PROPOSED_MATCH_SQL,
  IN_PROPOSED_PAIR_SQL,
  selectEntryRows,
  toCategorizeInput,
  toSummary,
  UNCATEGORIZED_SQL,
  withChanges,
} from "./entries";
import { recategorizeMerchant } from "./entry-edit";
import { conflict, notFound } from "./errors";
import { dropDraftMatches, listMatches } from "./reconcile";
import { applyRules, listRules, saveRule } from "./rules";
import { confirmTransfer, hasReimbursement, listTransfers } from "./transfers";

const legsOf = (t: TransferProposal) => [t.outgoing, t.incoming];

/** Propuesta pendiente de cada movimiento (la más reciente), para enseñarla en su grupo (H1, H2). */
function pendingProposals(db: Db): Map<string, CategoryProposal & { createdAt: string }> {
  const rows = db
    .prepare(
      `SELECT id, entry_id, category_id, confidence, explanation, searches_json, source, created_at
       FROM category_proposals WHERE status = 'PENDING' ORDER BY created_at DESC, id DESC`,
    )
    .all() as Array<{
    id: string;
    entry_id: string;
    category_id: string | null;
    confidence: number | null;
    explanation: string | null;
    searches_json: string;
    source: "AI" | "MCP";
    created_at: string;
  }>;
  const byEntry = new Map<string, CategoryProposal & { createdAt: string }>();
  for (const r of rows) {
    if (byEntry.has(r.entry_id)) continue;
    byEntry.set(r.entry_id, {
      id: r.id,
      categoryId: r.category_id,
      confidence: r.confidence,
      explanation: r.explanation ?? "",
      searches: JSON.parse(r.searches_json) as string[],
      source: r.source,
      createdAt: r.created_at,
    });
  }
  return byEntry;
}

/**
 * Compras del fondo con categoría puesta a mano que esperan decisión (encargo 003, H6): el paso
 * de datos no las pisó. Las que ya no son una compra (cambiadas a mano después) no salen.
 */
function reclassifyItems(db: Db): ReviewFundItem[] {
  const rows = db
    .prepare(
      `SELECT p.id, p.entry_id FROM fund_reclass_proposals p WHERE p.status = 'PROPOSED' ORDER BY p.created_at, p.id`,
    )
    .all() as unknown as Array<{ id: string; entry_id: string }>;
  const items: ReviewFundItem[] = [];
  for (const r of rows) {
    const entry = loadEntry(db, r.entry_id);
    if (!entry || !isFundPurchase(entry)) continue;
    const summary = getEntrySummary(db, r.entry_id);
    const category = summary.categoryId
      ? (
          db.prepare("SELECT name FROM categories WHERE id = ?").get(summary.categoryId) as
            | { name: string }
            | undefined
        )?.name
      : undefined;
    items.push({
      id: r.id,
      kind: "RECLASSIFY",
      entry: summary,
      dueDate: null,
      amountCents: -summary.amountCents,
      explanation: `Esta compra del fondo la pusiste en «${category ?? "otra categoría"}». ¿La paso a aportación al fondo?`,
    });
  }
  return items;
}

const monthOf = (entry: EntrySummary) => entry.effectiveDate.slice(0, 7);

const SHORT_MONTHS = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
];

/** «3 nov» a partir de una fecha ISO. */
const shortDate = (iso: string) =>
  `${Number(iso.slice(8, 10))} ${SHORT_MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/**
 * Aportaciones previstas que el extracto de MyInvestor no trae (encargo 003, H5): ya cubre su
 * fecha y no hay compra. Se quedan en la cola hasta que se archivan («de acuerdo, no la hubo»).
 */
function missedBuyItems(db: Db): ReviewFundItem[] {
  const rows = db
    .prepare(
      `SELECT id, due_date, amount_cents FROM fund_planned_buys
        WHERE status = 'MISSED' AND dismissed_at IS NULL ORDER BY due_date, id`,
    )
    .all() as unknown as Array<{ id: string; due_date: string; amount_cents: number }>;
  return rows.map((r) => ({
    id: r.id,
    kind: "MISSED_BUY",
    entry: null,
    dueDate: r.due_date,
    amountCents: r.amount_cents,
    explanation: `La aportación prevista del ${shortDate(r.due_date)} no está en el extracto de MyInvestor: ¿se pausó o faltó saldo?`,
  }));
}

/** Mes de un aviso del fondo: el de su compra o, si no hay, el de su fecha prevista. */
const fundMonth = (f: ReviewFundItem): string =>
  f.entry ? monthOf(f.entry) : (f.dueDate as string).slice(0, 7);

/** Mes de un aviso de préstamo: el de su cargo o, si no hay, el de la cuota que no llegó. */
const loanMonth = (l: ReviewLoanItem): string =>
  l.entry ? monthOf(l.entry) : (l.dueOn as string).slice(0, 7);

/**
 * Lo que el asistente ha propuesto por el MCP y espera respuesta (023): cada movimiento con su mes
 * y cuántas reglas. Se lee aquí, sin `proposals.ts`, que ya depende de este fichero.
 */
function assistantPending(db: Db): { entryIds: string[]; rules: number } {
  const entries = db
    .prepare(
      "SELECT entry_id FROM category_proposals WHERE source = 'MCP' AND status = 'PENDING' ORDER BY created_at, id",
    )
    .all() as unknown as Array<{ entry_id: string }>;
  const rules = db
    .prepare("SELECT COUNT(*) AS n FROM rule_proposals WHERE status = 'PENDING'")
    .get() as { n: number };
  return { entryIds: entries.map((r) => r.entry_id), rules: Number(rules.n) };
}

/**
 * `GET /api/review`. Con `month`, solo lo de ese mes por fecha efectiva (R9): los movimientos
 * sueltos, y las transferencias que tengan alguna pata en él. `months` y `total` cuentan siempre
 * toda la cola, en decisiones: cada comercio una vez, cada transferencia una vez (023).
 */
export function reviewQueue(db: Db, month?: string): ReviewResponse {
  const rawUncategorized = selectEntryRows(db, UNCATEGORIZED_SQL);
  const uncategorizedRows = rawUncategorized.map(toSummary);
  // Bizum y transferencias de personas: su zona en la limpieza (014).
  const people = new Set(
    rawUncategorized
      .filter((r) => isPersonMovement(r.description) || isPersonMovement(r.raw_text ?? ""))
      .map((r) => r.id),
  );
  // Un borrador con pareja propuesta sale en `matches`, no en `pending`.
  const pending = selectEntryRows(
    db,
    `e.status = 'PENDING_REVIEW' AND NOT ${IN_PROPOSED_MATCH_SQL}`,
  ).map(toSummary);
  const transfers = listTransfers(db, "PROPOSED");
  const matches = listMatches(db);
  const notifications = waitingNotifications(db);
  const fund = [...reclassifyItems(db), ...missedBuyItems(db)];
  const loans = loanReviewItems(db);

  // Lo del asistente. Un movimiento que ya está en la cola por otro motivo no cuenta dos veces.
  const assistant = assistantPending(db);
  const queued = new Set([...uncategorizedRows, ...pending].map((e) => e.id));
  const proposed = assistant.entryIds
    .filter((id) => !queued.has(id))
    .map((id) => getEntrySummary(db, id));

  // Cada decisión, una vez por mes en el que sale: lo mismo que se ve al elegir ese mes.
  const perMonth = new Map<string, Set<string>>();
  const everything = new Set<string>();
  const count = (month: string, decision: string) => {
    everything.add(decision);
    perMonth.set(month, (perMonth.get(month) ?? new Set()).add(decision));
  };
  for (const e of uncategorizedRows) count(monthOf(e), `g:${normalizeMerchant(e.description)}`);
  for (const e of pending) count(monthOf(e), `p:${e.id}`);
  for (const t of transfers) for (const leg of legsOf(t)) count(monthOf(leg), `t:${t.id}`);
  // La pareja, en el mes del movimiento del banco; la notificación, en el de su fecha.
  for (const m of matches) count(monthOf(m.bank), `m:${m.id}`);
  for (const n of notifications) count(n.postedAt.slice(0, 7), `n:${n.eventId}`);
  for (const f of fund) count(fundMonth(f), `f:${f.id}`);
  for (const l of loans) count(loanMonth(l), `l:${l.id}`);
  for (const e of proposed) count(monthOf(e), `a:${e.id}`);
  const months = [...perMonth]
    .map(([m, decisions]) => ({ month: m, count: decisions.size }))
    .sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));

  const inMonth = (e: EntrySummary) => month === undefined || monthOf(e) === month;
  const proposals = pendingProposals(db);
  const groups = new Map<string, UncategorizedGroup>();
  const newest = new Map<string, CategoryProposal & { createdAt: string }>();
  for (const entry of uncategorizedRows.filter(inMonth)) {
    const merchant = normalizeMerchant(entry.description);
    const group = groups.get(merchant) ?? {
      merchant,
      count: 0,
      totalCents: 0,
      entries: [],
      person: false,
    };
    if (people.has(entry.id)) group.person = true;
    group.count++;
    group.totalCents += entry.amountCents;
    group.entries.push(entry);
    groups.set(merchant, group);
    const proposal = proposals.get(entry.id);
    const current = newest.get(merchant);
    if (proposal && (!current || proposal.createdAt > current.createdAt)) {
      newest.set(merchant, proposal);
    }
  }
  for (const [merchant, { createdAt: _, ...proposal }] of newest) {
    const group = groups.get(merchant);
    if (group) group.proposal = proposal;
  }
  const uncategorized = [...groups.values()].sort(
    (a, b) =>
      b.count - a.count ||
      Math.abs(b.totalCents) - Math.abs(a.totalCents) ||
      (a.merchant < b.merchant ? -1 : a.merchant > b.merchant ? 1 : 0),
  );
  const shown = {
    uncategorized,
    pending: pending.filter(inMonth),
    transfers: transfers.filter((t) => legsOf(t).some(inMonth)),
    matches: matches.filter((m) => inMonth(m.bank)),
    notifications: notifications.filter((n) => month === undefined || n.postedAt.startsWith(month)),
    fund: fund.filter((f) => month === undefined || fundMonth(f) === month),
    loans: loans.filter((l) => month === undefined || loanMonth(l) === month),
  };
  const classifier = classifierFor(db);
  // Una regla propuesta no es de ningún mes: solo cuenta en «Todos».
  const total = everything.size + assistant.rules;
  return {
    ...shown,
    assistant: assistant.entryIds.length + assistant.rules,
    total,
    months,
    aiBudgetReached: classifier?.budgetReached() ?? false,
    aiWaiting: classifier?.waiting() ?? 0,
    decisions: month === undefined ? total : (perMonth.get(month)?.size ?? 0),
  };
}

type QueueKind = "pending" | "uncategorized" | "none";

/**
 * Lo que la cola pide decidir, para la insignia (encargo 014): cada grupo de comercio una vez (no
 * cada movimiento), cada transferencia una vez (no sus dos patas), y cada pendiente, pareja,
 * notificación, aviso del fondo o de un préstamo y propuesta del asistente. Es el `total` de la
 * cola, el mismo número en el menú, la campana y la pantalla (023).
 */
export function reviewPendingCount(db: Db): number {
  return reviewQueue(db).total ?? 0;
}

function queueKind(db: Db, entryId: string): QueueKind {
  const row = getEntryRow(db, entryId);
  if (row.status === "PENDING_REVIEW") return "pending";
  const uncategorized = selectEntryRows(db, `e.id = ? AND ${UNCATEGORIZED_SQL}`, [entryId]);
  return uncategorized.length > 0 ? "uncategorized" : "none";
}

const alreadyReviewed = () =>
  conflict("Este movimiento no está en la cola de revisión: ya está revisado o categorizado.");

/**
 * Cierra las propuestas pendientes de los movimientos que ya salieron de la cola (H7): `ACCEPTED`
 * si se quedaron con la categoría propuesta y `REJECTED` si no (otra categoría o ninguna). Así una
 * propuesta de un movimiento ya resuelto no se reutiliza para otros del mismo comercio.
 *
 * Las de Claude (`MCP`, P3) pueden ser de un movimiento que ya tenía categoría: esas solo se
 * cierran solas si el movimiento ya tiene la categoría propuesta o si alguien lo revisó después
 * de proponerla; si no, esperan a «Aceptar» o «Descartar».
 */
function resolveProposals(db: Db, now: string): void {
  db.prepare(
    `UPDATE category_proposals SET resolved_at = ?,
       status = CASE WHEN category_id IS NOT NULL AND category_id =
         (SELECT e.category_id FROM journal_entries e WHERE e.id = entry_id)
         THEN 'ACCEPTED' ELSE 'REJECTED' END
     WHERE status = 'PENDING' AND entry_id IN (SELECT e.id FROM journal_entries e
       WHERE e.category_id IS NOT NULL OR e.reviewed_at IS NOT NULL)
       AND (source <> 'MCP' OR EXISTS (SELECT 1 FROM journal_entries e
         WHERE e.id = entry_id AND (e.category_id = category_proposals.category_id
           OR e.reviewed_at >= category_proposals.created_at)))`,
  ).run(now);
}

/** Lo deja revisado sin categoría. */
function markReviewed(db: Db, entryId: string, now: string): EntrySummary {
  const entry = loadEntry(db, entryId);
  if (!entry) throw alreadyReviewed();
  updateEntry(db, withChanges(entry, { reviewedAt: now }));
  resolveProposals(db, now);
  return getEntrySummary(db, entryId);
}

/**
 * `POST /api/review/:entryId/confirm`: un pendiente pasa a `POSTED` (y su evento también); uno
 * sin categoría queda revisado sin categoría.
 */
export function confirmEntry(db: Db, entryId: string, now: string): EntrySummary {
  if (getEntrySummary(db, entryId).origin === "NOTIFICATION") {
    throw conflict(
      "Es una notificación sin su movimiento del extracto: no se confirma a mano, el saldo solo lo pone el extracto. Si no va a llegar, ignórala.",
    );
  }
  const kind = queueKind(db, entryId);
  if (kind === "none") throw alreadyReviewed();
  if (kind === "uncategorized") return markReviewed(db, entryId, now);
  const entry = loadEntry(db, entryId);
  if (!entry) throw alreadyReviewed();
  updateEntry(db, withChanges(entry, { status: "POSTED", reviewedAt: now }));
  db.prepare(
    `UPDATE staging_events SET status = 'POSTED', matched_entry_id = ?
     WHERE id IN (SELECT staging_event_id FROM entry_staging_events WHERE entry_id = ?)`,
  ).run(entryId, entryId);
  return getEntrySummary(db, entryId);
}

/**
 * `POST /api/review/:entryId/ignore`: un pendiente se borra y su evento queda `IGNORED` (devuelve
 * `null`); uno sin categoría queda revisado sin categoría.
 */
export function ignoreEntry(db: Db, entryId: string, now: string): EntrySummary | null {
  const kind = queueKind(db, entryId);
  if (kind === "none") throw alreadyReviewed();
  if (kind === "uncategorized") return markReviewed(db, entryId, now);
  const events = (
    db
      .prepare("SELECT staging_event_id AS id FROM entry_staging_events WHERE entry_id = ?")
      .all(entryId) as unknown as Array<{ id: string }>
  ).map((r) => r.id);
  dropDraftMatches(db, entryId);
  // Los apuntes y los vínculos se van con el asiento (ON DELETE CASCADE).
  db.prepare("DELETE FROM journal_entries WHERE id = ?").run(entryId);
  const ignore = db.prepare(
    "UPDATE staging_events SET status = 'IGNORED', matched_entry_id = NULL WHERE id = ?",
  );
  for (const id of events) ignore.run(id);
  return null;
}

/**
 * Corrección (regla 4): `PATCH /api/entries/:id` y `POST /api/review/:entryId/correct`. Pone la
 * categoría a mano, crea o actualiza la regla del comercio y, con `applyToGroup`, la aplica a los
 * movimientos sin categoría que case. Con `createRule: false` (014, «solo este»), sin regla.
 */
export function correctEntry(
  db: Db,
  entryId: string,
  categoryId: string,
  options: {
    applyToGroup: boolean;
    now: string;
    newRuleId: () => string;
    createRule?: boolean;
    /** «Todos los de este comercio» (014): también los que ya tenían categoría, salvo a mano. */
    allOfMerchant?: boolean;
  },
): CorrectionResponse {
  const row = getEntryRow(db, entryId);
  if (row.type === "TRANSFER") {
    throw conflict("Es una transferencia entre cuentas propias: no lleva categoría.");
  }
  if (selectEntryRows(db, `e.id = ? AND ${IN_PROPOSED_PAIR_SQL}`, [entryId]).length > 0) {
    throw conflict("Está en una transferencia propuesta: confírmala o recházala primero.");
  }
  if (row.category_from !== null) {
    throw conflict(
      "Está atado como devolución de un gasto y lleva su categoría: cambia la del gasto o desátalo.",
    );
  }
  fittingCategory(db, categoryId, row.amount_cents);

  const entry = loadEntry(db, entryId);
  if (!entry) throw alreadyReviewed();
  updateEntry(
    db,
    withChanges(entry, {
      categoryId,
      categorySource: "MANUAL",
      ruleId: undefined,
      reviewedAt: options.now,
      // Uno pendiente conserva el aviso con el texto original (regla 3).
      explanation:
        entry.status === "PENDING_REVIEW" ? entry.explanation : "Categoría puesta a mano.",
    }),
  );

  // «Solo este» (014): sin regla; la siguiente vez el comercio vuelve a preguntar.
  const result =
    options.createRule === false
      ? null
      : ruleFromCorrection(toCategorizeInput(row), categoryId, listRules(db), {
          id: options.newRuleId(),
          now: options.now,
        });
  if (result) saveRule(db, result.rule);
  const appliedCount = !result
    ? 0
    : options.allOfMerchant
      ? recategorizeMerchant(db, result.rule, entryId)
      : options.applyToGroup
        ? applyRules(db, [result.rule])
        : 0;
  resolveProposals(db, options.now);
  return {
    entry: getEntrySummary(db, entryId),
    rule: result?.rule ?? null,
    ruleCreated: result?.created ?? false,
    appliedCount,
  };
}

/**
 * `POST /api/review/proposals/:id/accept` (H7): pone la categoría propuesta como una corrección
 * (crea o actualiza la regla y la aplica al grupo), y la propuesta pasa a `ACCEPTED`.
 */
export function acceptProposal(
  db: Db,
  proposalId: string,
  options: { now: string; newRuleId: () => string },
): CorrectionResponse {
  const proposal = db
    .prepare("SELECT entry_id, status, category_id FROM category_proposals WHERE id = ?")
    .get(proposalId) as
    | { entry_id: string; status: string; category_id: string | null }
    | undefined;
  if (!proposal) throw notFound("Esa propuesta no existe.");
  if (proposal.status !== "PENDING") {
    throw conflict("Esa propuesta ya está resuelta: recarga la cola.");
  }
  if (proposal.category_id === null) {
    throw conflict("La propuesta no propone ninguna categoría: elige una con el selector.");
  }
  return correctEntry(db, proposal.entry_id, proposal.category_id, {
    applyToGroup: true,
    ...options,
  });
}

/**
 * `POST /api/review/accept-batch` (encargo 014): la pantalla de limpieza acepta varios comercios
 * de un clic. Cada uno se corrige como hoy, con su regla aplicada a los del mismo comercio. Un
 * comercio que ya salió de la cola (lo categorizó la regla de otro del lote) se salta. Corre dentro
 * de la transacción de quien llama: si uno falla, no se acepta ninguno.
 */
export function acceptBatch(
  db: Db,
  request: AcceptBatchRequest,
  options: { now: string; newRuleId: () => string },
): AcceptBatchResponse {
  const before = selectEntryRows(db, UNCATEGORIZED_SQL).length;
  const out = { merchants: 0, entries: 0, rulesCreated: 0, rulesUpdated: 0 };
  for (const item of request.items) {
    if (queueKind(db, item.entryId) === "none") continue;
    const r = correctEntry(db, item.entryId, item.categoryId, { applyToGroup: true, ...options });
    out.merchants++;
    if (r.rule && r.ruleCreated) out.rulesCreated++;
    else if (r.rule) out.rulesUpdated++;
  }
  out.entries = before - selectEntryRows(db, UNCATEGORIZED_SQL).length;
  return out;
}

/**
 * ¿Casa exacto? (encargo 014): mismo importe (lo es siempre), cuentas propias distintas, como
 * mucho un día hábil entre las dos patas y ninguna pata en otra propuesta. Lo demás, uno a uno.
 */
export function isExactTransfer(t: TransferProposal, all: readonly TransferProposal[]): boolean {
  const legs = new Set([t.outgoing.id, t.incoming.id]);
  const shared = all.some(
    (o) => o.id !== t.id && (legs.has(o.outgoing.id) || legs.has(o.incoming.id)),
  );
  return !shared && t.businessDaysApart <= 1 && t.outgoing.accountId !== t.incoming.accountId;
}

/** `POST /api/review/transfers/confirm-exact`: confirma de una vez los pares que casan exactos. */
export function confirmExactTransfers(db: Db, now: string): number {
  const proposed = listTransfers(db, "PROPOSED");
  // Una propuesta de antes con una pata enganchada a una devolución se queda para decidirla a mano.
  const exact = proposed.filter(
    (t) =>
      isExactTransfer(t, proposed) &&
      !hasReimbursement(db, t.outgoing.id) &&
      !hasReimbursement(db, t.incoming.id),
  );
  for (const t of exact) confirmTransfer(db, t.id, now);
  return exact.length;
}

/** Una prevista no cumplida que sigue en la cola (`MISSED` y sin archivar), o `undefined`. */
function missedBuy(db: Db, id: string): { id: string } | undefined {
  return db
    .prepare(
      "SELECT id FROM fund_planned_buys WHERE id = ? AND status = 'MISSED' AND dismissed_at IS NULL",
    )
    .get(id) as { id: string } | undefined;
}

function fundProposal(db: Db, id: string): { entry_id: string } {
  const row = db
    .prepare("SELECT entry_id, status FROM fund_reclass_proposals WHERE id = ?")
    .get(id) as { entry_id: string; status: string } | undefined;
  if (!row) throw notFound("Esa propuesta del fondo no existe.");
  if (row.status !== "PROPOSED") throw conflict("Esa propuesta ya está resuelta: recarga la cola.");
  return row;
}

const decideFund = (db: Db, id: string, status: "ACCEPTED" | "REJECTED", now: string) =>
  db
    .prepare("UPDATE fund_reclass_proposals SET status = ?, decided_at = ? WHERE id = ?")
    .run(status, now, id);

/**
 * `POST /api/review/fund/:id/accept`. `RECLASSIFY`: la compra pasa a aportación al fondo
 * (`TRANSFER`, sin categoría) y la propuesta queda `ACCEPTED`; devuelve el asiento. `MISSED_BUY`:
 * «de acuerdo, no la hubo»; se archiva (`dismissed_at`) y no devuelve asiento (`null`).
 */
export function acceptFundItem(db: Db, id: string, now: string): EntrySummary | null {
  if (missedBuy(db, id)) {
    db.prepare("UPDATE fund_planned_buys SET dismissed_at = ? WHERE id = ?").run(now, id);
    return null;
  }
  const { entry_id } = fundProposal(db, id);
  const entry = loadEntry(db, entry_id);
  if (!entry || !isFundPurchase(entry)) {
    throw conflict("Esa compra ya no se puede pasar a aportación: recarga la cola.");
  }
  updateEntry(db, asFundContribution(entry, now));
  decideFund(db, id, "ACCEPTED", now);
  return getEntrySummary(db, entry_id);
}

/** `POST /api/review/fund/:id/reject`: la compra se queda como está y la propuesta no vuelve. */
export function rejectFundItem(db: Db, id: string, now: string): EntrySummary {
  if (missedBuy(db, id)) {
    throw conflict("Un aviso de aportación no hecha solo se archiva: acéptalo.");
  }
  const { entry_id } = fundProposal(db, id);
  decideFund(db, id, "REJECTED", now);
  return getEntrySummary(db, entry_id);
}
