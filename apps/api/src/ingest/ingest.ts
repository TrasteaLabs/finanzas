/**
 * Ingesta de las notificaciones del móvil (fase 3b, requisitos 4, 5, 6 y 9).
 *
 * El móvil manda la notificación en bruto y aquí se interpreta con `@finanzas/parsers` (decisión
 * 2): así una plantilla o una tarjeta nuevas se aplican con `reprocess` sin tocar la app. Una
 * notificación reconocida y con cuenta crea un borrador `DRAFT`, que no cuenta en el saldo (R10)
 * hasta fundirse con el extracto (`reconcile`). Todo va dentro de la transacción de quien llama.
 */
import { createHash } from "node:crypto";
import { postStagingEvent } from "@finanzas/ledger-engine";
import { type NotificationTemplate, parseNotification } from "@finanzas/parsers/notifications";
import { type ParseNotificationResult, RecorderNotification, StagingEvent } from "@finanzas/schema";
import type {
  IngestEvent,
  IngestEventResult,
  IngestReason,
  IngestRequest,
  IngestStatusResponse,
  NotificationIngestEvent,
  ReprocessResponse,
  ReviewNotification,
} from "@finanzas/schema/api";
import { withChanges } from "../books/entries";
import { conflict, notFound } from "../books/errors";
import { flagOrphans, reconcile } from "../books/reconcile";
import type { Db } from "../db/db";
import {
  ensureAccount,
  ensureUncategorized,
  UNCATEGORIZED_EXPENSE_ID,
  UNCATEGORIZED_REVENUE_ID,
} from "../import/importer";
import { saveEntry } from "../import/ledger";
import { accountForNotification, type Manifest } from "../import/manifest";
import { appName, draftExplanation } from "./explain";

export interface IngestDeps {
  manifest: Manifest | undefined;
  /** Plantillas del parser; por defecto, las de `@finanzas/parsers` (los tests inyectan otras). */
  templates?: readonly NotificationTemplate[] | undefined;
  now: string;
}

/** Ventana para dar por la misma compra dos notificaciones de apps distintas (requisito 6). */
const SAME_PURCHASE_MS = 120_000;
const WAITING: readonly IngestReason[] = ["UNKNOWN_FORMAT", "NO_ACCOUNT"];
const DAY_MS = 86_400_000;

/** Texto original de la notificación: título y texto, como los ve el usuario. */
function rawTextOf(n: RecorderNotification): string {
  const text = n.text ?? n.bigText ?? "";
  return [n.title ?? "", text]
    .map((t) => t.trim())
    .filter((t) => t !== "")
    .join("\n");
}

function contentHash(n: RecorderNotification): string {
  return createHash("sha256")
    .update(JSON.stringify([n.title, n.text, n.bigText, n.subText]))
    .digest("hex");
}

/** Lo que se guarda de un OTP: nada de texto (R21), ni título ni extras con texto. */
function withoutText(n: RecorderNotification): RecorderNotification {
  const { key, id, tag, channelId, category, template, ongoing, groupSummary } = n.extras;
  return RecorderNotification.parse({
    id: n.id,
    package: n.package,
    postedAt: n.postedAt,
    postedAtIso: n.postedAtIso,
    otpDetected: true,
    title: null,
    text: null,
    bigText: null,
    subText: null,
    extras: { key, id, tag, channelId, category, template, ongoing, groupSummary },
  });
}

interface EventRow {
  id: string;
  external_id: string;
  captured_at: string;
  fingerprint: string;
  raw_text: string;
  package_name: string;
  posted_at: string;
  notification_json: string;
  status: string;
  reason: string | null;
  matched_entry_id: string | null;
  card_last4: string | null;
  card_alias: string | null;
}

type Outcome = Omit<IngestEventResult, "localEventId">;

/** Descripción del borrador: el comercio, o quién paga en un Bizum. */
function describe(parsed: Extract<ParseNotificationResult, { ok: true }>["parsed"]): string {
  if (parsed.merchant !== undefined) return parsed.merchant;
  if (parsed.counterparty !== undefined) {
    return `Bizum de ${parsed.counterparty}${parsed.concept === undefined ? "" : ` · ${parsed.concept}`}`;
  }
  if (parsed.concept !== undefined) return parsed.concept;
  if (parsed.card !== undefined) return `Pago con tarjeta ••${parsed.card.last4}`;
  return `Pago en ${appName(parsed.packageName)}`;
}

/** Otro evento de otra app con la misma compra (requisito 6), el más cercano en el tiempo. */
function findSamePurchase(
  db: Db,
  self: EventRow,
  accountId: string,
  amountCents: number,
): { entryId: string; status: string } | undefined {
  const rows = db
    .prepare(
      `SELECT se.id, se.posted_at, se.matched_entry_id AS entry_id, e.status
       FROM staging_events se JOIN journal_entries e ON e.id = se.matched_entry_id
       WHERE se.source = 'ANDROID' AND se.status IN ('POSTED', 'MATCHED') AND se.id <> ?
         AND se.account_id = ? AND se.amount_cents = ? AND se.package_name <> ?
         AND NOT EXISTS (SELECT 1 FROM entry_staging_events l
           JOIN staging_events o ON o.id = l.staging_event_id
           WHERE l.entry_id = se.matched_entry_id AND o.source = 'ANDROID' AND o.package_name = ?)`,
    )
    .all(
      self.id,
      accountId,
      amountCents,
      self.package_name,
      self.package_name,
    ) as unknown as Array<{
    id: string;
    posted_at: string;
    entry_id: string;
    status: string;
  }>;
  const at = Date.parse(self.posted_at);
  const best = rows
    .map((r) => ({ ...r, gap: Math.abs(Date.parse(r.posted_at) - at) }))
    .filter((r) => r.gap <= SAME_PURCHASE_MS)
    .sort((a, b) => a.gap - b.gap || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
  return best && { entryId: best.entry_id, status: best.status };
}

function setOutcome(
  db: Db,
  id: string,
  status: string,
  reason: IngestReason | null,
  entryId: string | null = null,
): void {
  db.prepare(
    "UPDATE staging_events SET status = ?, reason = ?, matched_entry_id = ? WHERE id = ?",
  ).run(status, reason, entryId, id);
}

/**
 * Interpreta un evento ya guardado y decide qué es: descartado, en espera, unido a la misma compra
 * de otra app o borrador nuevo. Lo usan la ingesta y `reprocess`.
 */
function settle(db: Db, row: EventRow, deps: IngestDeps, touched: Set<string>): Outcome {
  const notification = RecorderNotification.parse(JSON.parse(row.notification_json));
  const result = parseNotification(notification, deps.templates);
  if (!result.ok) {
    if (result.reason === "UNKNOWN_FORMAT") {
      setOutcome(db, row.id, "PENDING_REVIEW", "UNKNOWN_FORMAT");
      return { status: "PENDING_REVIEW", reason: "UNKNOWN_FORMAT" };
    }
    setOutcome(db, row.id, "IGNORED", result.reason);
    return { status: "IGNORED", reason: result.reason };
  }
  const { parsed } = result;
  const description = describe(parsed);
  db.prepare(
    `UPDATE staging_events SET template_id = ?, card_last4 = ?, card_alias = ?, amount_cents = ?,
       description = ? WHERE id = ?`,
  ).run(
    parsed.templateId,
    parsed.card?.last4 ?? null,
    parsed.card?.alias ?? null,
    parsed.amountCents,
    description,
    row.id,
  );

  const def = deps.manifest
    ? accountForNotification(deps.manifest, parsed.packageName, parsed.card?.last4)
    : undefined;
  if (!def) {
    setOutcome(db, row.id, "PENDING_REVIEW", "NO_ACCOUNT");
    return { status: "PENDING_REVIEW", reason: "NO_ACCOUNT" };
  }
  ensureUncategorized(db);
  const account = ensureAccount(db, def);
  db.prepare("UPDATE staging_events SET account_id = ? WHERE id = ?").run(account.id, row.id);

  const same = findSamePurchase(db, row, account.id, parsed.amountCents);
  if (same) {
    db.prepare("INSERT INTO entry_staging_events (entry_id, staging_event_id) VALUES (?, ?)").run(
      same.entryId,
      row.id,
    );
    setOutcome(db, row.id, same.status === "RECONCILED" ? "MATCHED" : "POSTED", null, same.entryId);
    if (same.status !== "RECONCILED") touched.add(same.entryId);
    return { status: "MERGED", entryId: same.entryId };
  }

  const event = StagingEvent.parse({
    id: row.id,
    source: "ANDROID",
    accountId: account.id,
    externalId: row.external_id,
    fingerprint: row.fingerprint,
    rawText: row.raw_text,
    capturedAt: row.captured_at,
    occurredAt: parsed.occurredAt,
    description,
    amountCents: parsed.amountCents,
    status: "NEW",
  });
  const counterpart = parsed.amountCents < 0 ? UNCATEGORIZED_EXPENSE_ID : UNCATEGORIZED_REVENUE_ID;
  const posted = postStagingEvent(event, account.id, counterpart, {
    explanation: draftExplanation(parsed.packageName, parsed.occurredAt, row.raw_text),
  });
  const draft = withChanges(posted, { status: "DRAFT" });
  saveEntry(db, draft);
  setOutcome(db, row.id, "POSTED", null, draft.id);
  touched.add(draft.id);
  return { status: "CREATED", entryId: draft.id };
}

function getEvent(db: Db, id: string): EventRow {
  return db.prepare("SELECT * FROM staging_events WHERE id = ?").get(id) as unknown as EventRow;
}

/** Concilia los borradores tocados y marca huérfanos; devuelve borrador → asiento del banco. */
function afterwards(db: Db, now: string, touched: Set<string>): Map<string, string> {
  if (touched.size === 0) return new Map();
  const accounts = new Set(
    (
      db
        .prepare(
          `SELECT DISTINCT account_id AS a FROM staging_events
           WHERE source = 'ANDROID' AND matched_entry_id IN (${[...touched].map(() => "?").join(", ")})`,
        )
        .all(...touched) as unknown as Array<{ a: string | null }>
    ).flatMap((r) => (r.a === null ? [] : [r.a])),
  );
  const { merged } = reconcile(db, now, { draftIds: touched });
  flagOrphans(db, accounts);
  return merged;
}

function storeEvent(db: Db, device: string, ev: NotificationIngestEvent): EventRow {
  const n = ev.notification;
  const stored = n.otpDetected ? withoutText(n) : n;
  const postedAt = new Date(n.postedAt).toISOString();
  const id = `se_a_${ev.localEventId}`;
  db.prepare(
    `INSERT INTO staging_events (id, source, external_id, fingerprint, raw_text, captured_at,
       occurred_at, status, device, package_name, android_key, content_hash, posted_at,
       notification_json)
     VALUES (?, 'ANDROID', ?, ?, ?, ?, ?, 'NEW', ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    ev.localEventId,
    `android:${ev.localEventId}`,
    n.otpDetected ? "" : rawTextOf(n),
    ev.capturedAt,
    postedAt,
    device,
    n.package,
    n.extras.key ?? null,
    n.otpDetected ? null : contentHash(n),
    postedAt,
    JSON.stringify(stored),
  );
  return getEvent(db, id);
}

/** Orden de proceso: la notificación por `postedAt`; el efectivo, por cuándo se apuntó. */
function eventTime(ev: IngestEvent): number {
  return ev.type === "NOTIFICATION" ? ev.notification.postedAt : Date.parse(ev.capturedAt);
}

/** `POST /api/ingest/events`. Un resultado por evento, en el orden de la petición. */
export function ingestEvents(
  db: Db,
  request: IngestRequest,
  deps: IngestDeps,
): IngestEventResult[] {
  db.prepare(
    `INSERT INTO ingest_devices (device, last_received_at) VALUES (?, ?)
     ON CONFLICT (device) DO UPDATE SET last_received_at = excluded.last_received_at`,
  ).run(request.device, deps.now);

  const order = request.events
    .map((ev, index) => ({ ev, index }))
    .sort((a, b) => eventTime(a.ev) - eventTime(b.ev) || a.index - b.index);
  const results: IngestEventResult[] = new Array(request.events.length);
  const touched = new Set<string>();
  for (const { ev, index } of order) {
    results[index] = {
      localEventId: ev.localEventId,
      ...ingestOne(db, request.device, ev, deps, touched),
    };
  }
  const merged = afterwards(db, deps.now, touched);
  return results.map((r) => {
    const bankId = r.entryId === undefined ? undefined : merged.get(r.entryId);
    if (bankId === undefined) return r;
    return { ...r, entryId: bankId, ...(r.status === "CREATED" ? { status: "MERGED" } : {}) };
  });
}

function ingestOne(
  db: Db,
  device: string,
  ev: NotificationIngestEvent,
  deps: IngestDeps,
  touched: Set<string>,
): Outcome {
  const seen = db
    .prepare(
      "SELECT matched_entry_id AS entry FROM staging_events WHERE source = 'ANDROID' AND external_id = ?",
    )
    .get(ev.localEventId) as { entry: string | null } | undefined;
  if (seen) return { status: "DUPLICATE", ...(seen.entry === null ? {} : { entryId: seen.entry }) };

  const n = ev.notification;
  if (n.otpDetected) {
    const row = storeEvent(db, device, ev);
    setOutcome(db, row.id, "IGNORED", "OTP");
    return { status: "IGNORED", reason: "OTP" };
  }
  const key = n.extras.key;
  if (key !== undefined && key !== null) {
    // Android vuelve a publicar la misma notificación con otro id local.
    const again = db
      .prepare(
        `SELECT matched_entry_id AS entry FROM staging_events
         WHERE source = 'ANDROID' AND package_name = ? AND android_key = ? AND content_hash = ?
         ORDER BY id LIMIT 1`,
      )
      .get(n.package, key, contentHash(n)) as { entry: string | null } | undefined;
    if (again) {
      return { status: "DUPLICATE", ...(again.entry === null ? {} : { entryId: again.entry }) };
    }
  }
  return settle(db, storeEvent(db, device, ev), deps, touched);
}

/**
 * `POST /api/ingest/reprocess` (y al arrancar): vuelve a interpretar las notificaciones que
 * esperan (`UNKNOWN_FORMAT`, `NO_ACCOUNT`) con las plantillas y el manifiesto de ahora.
 */
export function reprocessWaiting(db: Db, deps: IngestDeps): ReprocessResponse {
  const rows = db
    .prepare(
      `SELECT * FROM staging_events
       WHERE source = 'ANDROID' AND status = 'PENDING_REVIEW' AND reason IN ('UNKNOWN_FORMAT', 'NO_ACCOUNT')
       ORDER BY posted_at, id`,
    )
    .all() as unknown as EventRow[];
  const touched = new Set<string>();
  let resolved = 0;
  for (const row of rows) {
    if (settle(db, row, deps, touched).status !== "PENDING_REVIEW") resolved++;
  }
  afterwards(db, deps.now, touched);
  return { processed: rows.length, resolved };
}

/** Notificaciones en espera para la cola (`GET /api/review`). */
export function waitingNotifications(db: Db): ReviewNotification[] {
  const rows = db
    .prepare(
      `SELECT * FROM staging_events
       WHERE source = 'ANDROID' AND status = 'PENDING_REVIEW' AND reason IN ('UNKNOWN_FORMAT', 'NO_ACCOUNT')
       ORDER BY posted_at DESC, id`,
    )
    .all() as unknown as EventRow[];
  return rows.map((r) => {
    const reason = r.reason as "UNKNOWN_FORMAT" | "NO_ACCOUNT";
    const card =
      r.card_last4 === null
        ? undefined
        : { last4: r.card_last4, ...(r.card_alias === null ? {} : { alias: r.card_alias }) };
    const app = appName(r.package_name);
    let explanation: string;
    if (reason === "UNKNOWN_FORMAT") {
      explanation = `No reconozco esta notificación de ${app}: "${r.raw_text}". Si es un pago, hace falta una plantilla nueva; si no, ignórala.`;
    } else if (card) {
      explanation = `No sé de qué cuenta es la tarjeta ••${card.last4}${card.alias === undefined ? "" : `, "${card.alias}"`}. Añádela a su cuenta en el manifiesto (cards) y reprocesa.`;
    } else {
      explanation = `No sé de qué cuenta son las notificaciones de ${app}. Añade la app a su cuenta en el manifiesto (notificationPackages) y reprocesa.`;
    }
    return {
      eventId: r.id,
      reason,
      packageName: r.package_name,
      postedAt: r.posted_at,
      rawText: r.raw_text,
      ...(card === undefined ? {} : { card }),
      explanation,
    };
  });
}

/** `POST /api/review/notifications/:eventId/ignore`. */
export function ignoreNotification(db: Db, eventId: string): void {
  const row = db
    .prepare("SELECT status, reason FROM staging_events WHERE id = ? AND source = 'ANDROID'")
    .get(eventId) as { status: string; reason: string | null } | undefined;
  if (!row) throw notFound(`No existe la notificación ${eventId}.`);
  if (row.status !== "PENDING_REVIEW" || !WAITING.includes(row.reason as IngestReason)) {
    throw conflict("Esta notificación no está esperando en la cola.");
  }
  db.prepare("UPDATE staging_events SET status = 'IGNORED' WHERE id = ?").run(eventId);
}

/** `GET /api/ingest/status`. */
export function ingestStatus(db: Db, now: string): IngestStatusResponse {
  const devices = db
    .prepare(
      `SELECT d.device, d.last_received_at,
         (SELECT MAX(se.posted_at) FROM staging_events se
          WHERE se.source = 'ANDROID' AND se.device = d.device) AS last_posted_at
       FROM ingest_devices d ORDER BY d.device`,
    )
    .all() as unknown as Array<{
    device: string;
    last_received_at: string;
    last_posted_at: string | null;
  }>;
  const since = new Date(Date.parse(now) - 30 * DAY_MS).toISOString();
  const hidden = db
    .prepare(
      `SELECT COUNT(*) AS n FROM staging_events
       WHERE source = 'ANDROID' AND reason = 'HIDDEN_CONTENT' AND posted_at >= ?`,
    )
    .get(since) as { n: number };
  return {
    devices: devices.map((d) => ({
      device: d.device,
      lastReceivedAt: d.last_received_at,
      lastPostedAt: d.last_posted_at,
    })),
    hiddenContentLast30Days: hidden.n,
  };
}
