/**
 * Notificaciones → movimientos (fase 3a). Puro: sin E/S ni reloj. Las plantillas son datos
 * (`templates/*.json`), no `if`s (regla 15).
 */
import {
  type NotificationRejectReason,
  ParsedNotification,
  type ParseNotificationResult,
} from "@finanzas/schema";
import { z } from "zod";
import { parseAmountEs } from "../common";
import type { RecorderNotification } from "./recorder";
import bbvaBizumRecibido from "./templates/bbva-bizum-recibido.json";
import bbvaPagoAceptado from "./templates/bbva-pago-aceptado.json";
import walletPago from "./templates/wallet-pago.json";

export {
  parseRecorderExport,
  RECORDER_FORMAT,
  RECORDER_VERSION,
  RecorderNotification,
} from "./recorder";

const Source = z.string().regex(/^(title|text)\.\w+$/);

export const NotificationTemplate = z.object({
  id: z.string().min(1),
  packageName: z.string().min(1),
  /** Filtro opcional por canal: el `channelId` debe ser exactamente este. */
  channelId: z.string().optional(),
  /** Filtro opcional por título (expresión regular); sus grupos con nombre alimentan `fields`. */
  titlePattern: z.string().optional(),
  /** Expresión del texto, con grupos con nombre. */
  textPattern: z.string(),
  kind: z.enum(["EXPENSE", "INCOME"]),
  /** De dónde sale cada campo: `"text.<grupo>"` o `"title.<grupo>"`. */
  fields: z.object({
    amount: Source,
    merchant: Source.optional(),
    counterparty: Source.optional(),
    concept: Source.optional(),
    cardAlias: Source.optional(),
    cardLast4: Source.optional(),
  }),
});
export type NotificationTemplate = z.infer<typeof NotificationTemplate>;

export const defaultTemplates: readonly NotificationTemplate[] = [
  walletPago,
  bbvaPagoAceptado,
  bbvaBizumRecibido,
].map((t) => NotificationTemplate.parse(t));

/** Lo que Android pone cuando oculta el texto en la pantalla de bloqueo. */
const HIDDEN_RE = /^contenido sensible de la notificaci[oó]n oculto/i;

const reject = (reason: NotificationRejectReason): ParseNotificationResult => ({
  ok: false,
  reason,
});

/** Importe válido en formato español (`1.234,56`, `12`, `12,3`); `null` si no lo es o es 0. */
function toCents(raw: string): number | null {
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(raw)) return null;
  const cents = parseAmountEs(raw);
  return cents > 0 ? cents : null;
}

type Groups = Record<string, string | undefined>;

function pick(
  source: string | undefined,
  groups: { title: Groups; text: Groups },
): string | undefined {
  if (source === undefined) return undefined;
  const [from, name] = source.split(".") as ["title" | "text", string];
  const value = groups[from][name]?.trim();
  return value ? value : undefined;
}

function applyTemplate(
  template: NotificationTemplate,
  raw: RecorderNotification,
  title: string,
  text: string,
): ParseNotificationResult | null {
  if (template.packageName !== raw.package) return null;
  if (template.channelId !== undefined && template.channelId !== raw.extras.channelId) return null;
  let titleGroups: Groups = {};
  if (template.titlePattern !== undefined) {
    const m = new RegExp(template.titlePattern, "u").exec(title);
    if (!m) return null;
    titleGroups = { ...m.groups };
  }
  const textMatch = new RegExp(template.textPattern, "u").exec(text);
  if (!textMatch) return null;
  const groups = { title: titleGroups, text: { ...textMatch.groups } as Groups };

  const amount = toCents(pick(template.fields.amount, groups) ?? "");
  if (amount === null) return reject("UNKNOWN_FORMAT");
  const last4 = pick(template.fields.cardLast4, groups);
  const alias = pick(template.fields.cardAlias, groups);
  const merchant = pick(template.fields.merchant, groups);
  const counterparty = pick(template.fields.counterparty, groups);
  const concept = pick(template.fields.concept, groups);

  const parsed = ParsedNotification.safeParse({
    packageName: raw.package,
    templateId: template.id,
    kind: template.kind,
    amountCents: template.kind === "EXPENSE" ? -amount : amount,
    ...(merchant !== undefined ? { merchant } : {}),
    ...(counterparty !== undefined ? { counterparty } : {}),
    ...(concept !== undefined ? { concept } : {}),
    ...(last4 !== undefined ? { card: { ...(alias !== undefined ? { alias } : {}), last4 } } : {}),
    occurredAt: new Date(raw.postedAt).toISOString(),
    rawText: text,
  });
  return parsed.success ? { ok: true, parsed: parsed.data } : reject("UNKNOWN_FORMAT");
}

/**
 * Convierte una notificación de la grabadora en un movimiento, o dice por qué no. Nunca lanza por
 * un texto raro: lo que ninguna plantilla reconoce es `UNKNOWN_FORMAT` (va a revisión, regla 3).
 * Un OTP se descarta sin mirar el texto (regla 21).
 */
export function parseNotification(
  raw: RecorderNotification,
  templates: readonly NotificationTemplate[] = defaultTemplates,
): ParseNotificationResult {
  if (raw.otpDetected) return reject("OTP");
  const title = (raw.title ?? "").trim();
  const text = (raw.text ?? raw.bigText ?? "").trim();
  const channel = raw.extras.channelId ?? "";
  if (
    raw.extras.groupSummary === true ||
    channel.split(".").pop() === "marketing" ||
    (title === "" && text === "")
  ) {
    return reject("NOT_A_TRANSACTION");
  }
  if (HIDDEN_RE.test(text)) return reject("HIDDEN_CONTENT");
  for (const template of templates) {
    const result = applyTemplate(template, raw, title, text);
    if (result) return result;
  }
  return reject("UNKNOWN_FORMAT");
}
