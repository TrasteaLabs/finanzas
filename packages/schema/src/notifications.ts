/**
 * Notificaciones del móvil convertidas en movimientos (fase 3a). Las produce
 * `@finanzas/parsers/notifications`; la cuenta de destino y la fusión con el extracto son del 3b.
 */
import { z } from "zod";

/** Extras de Android que guarda la grabadora (`apps/mobile`). Admite campos de más. */
export const RecorderExtras = z.looseObject({
  key: z.string().nullish(),
  id: z.number().nullish(),
  tag: z.string().nullish(),
  channelId: z.string().nullish(),
  category: z.string().nullish(),
  template: z.string().nullish(),
  ongoing: z.boolean().nullish(),
  groupSummary: z.boolean().nullish(),
  summaryText: z.string().nullish(),
  infoText: z.string().nullish(),
  textLines: z.array(z.string()).nullish(),
});
export type RecorderExtras = z.infer<typeof RecorderExtras>;

/**
 * Una notificación tal como la captura el móvil (grabadora, versión 1). Es lo que manda la app en
 * `POST /api/ingest/events`: el servidor la interpreta (decisión 2 de 3b).
 */
export const RecorderNotification = z.looseObject({
  id: z.number(),
  package: z.string().min(1),
  /** Milisegundos desde 1970 (UTC), acotado al rango de `Date`. */
  postedAt: z.int().min(0).max(8_640_000_000_000_000),
  postedAtIso: z.string(),
  otpDetected: z.boolean(),
  title: z.string().nullable(),
  text: z.string().nullable(),
  bigText: z.string().nullable(),
  subText: z.string().nullable(),
  extras: RecorderExtras,
});
export type RecorderNotification = z.infer<typeof RecorderNotification>;

/** Motivos por los que una notificación no produce un movimiento. */
export const NotificationRejectReason = z.enum([
  "OTP",
  "HIDDEN_CONTENT",
  "NOT_A_TRANSACTION",
  "UNKNOWN_FORMAT",
]);
export type NotificationRejectReason = z.infer<typeof NotificationRejectReason>;

export const ParsedNotification = z.object({
  packageName: z.string().min(1),
  /** Plantilla que la reconoció. */
  templateId: z.string().min(1),
  kind: z.enum(["EXPENSE", "INCOME"]),
  /** Con signo: negativo para un gasto, positivo para un ingreso. Nunca 0. */
  amountCents: z.int(),
  merchant: z.string().min(1).optional(),
  /** Quien paga (un Bizum recibido). */
  counterparty: z.string().min(1).optional(),
  concept: z.string().min(1).optional(),
  card: z
    .object({
      alias: z.string().min(1).optional(),
      last4: z.string().regex(/^\d{4}$/),
    })
    .optional(),
  /** Instante en que Android publicó la notificación (UTC). */
  occurredAt: z.iso.datetime(),
  rawText: z.string(),
});
export type ParsedNotification = z.infer<typeof ParsedNotification>;

export type ParseNotificationResult =
  | { ok: true; parsed: ParsedNotification }
  | { ok: false; reason: NotificationRejectReason };
