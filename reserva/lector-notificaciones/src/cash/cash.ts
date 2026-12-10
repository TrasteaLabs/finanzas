import { CashIngestEvent } from "@finanzas/schema/api";
import type { QueuedEvent } from "../sync/send";

/** Paquete falso con el que la cola nativa guarda los pagos en efectivo (no son notificaciones). */
export const CASH_PACKAGE = "es.finanzas.cash";
export const CASH_ACCOUNT_ID = "efectivo";

/** «12,50», «12.5» o «12» → céntimos. `null` si no es un importe positivo con hasta 2 decimales. */
export function parseAmountCents(text: string): number | null {
  const match = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return cents > 0 ? cents : null;
}

/** El día de hoy (o el de `ms`) en hora de Madrid, como `AAAA-MM-DD`. */
export function madridDate(ms: number): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid" }).format(new Date(ms));
}

/** El día natural anterior a `date` (`AAAA-MM-DD`), sin pasar por horas: vale en los cambios de hora. */
export function previousDay(date: string): string {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

export type CashFormInput = {
  /** Se genera al abrir el formulario, no al pulsar «Guardar». */
  localEventId: string;
  now: number;
  kind: "EXPENSE" | "INCOME";
  amount: string;
  description: string;
  date: string;
  categoryId?: string;
};

export type CashFormError = { field: "importe" | "concepto" | "fecha"; message: string };

export function buildCashEvent(
  input: CashFormInput,
): { event: CashIngestEvent } | { error: CashFormError } {
  const cents = parseAmountCents(input.amount);
  if (cents === null) {
    return {
      error: {
        field: "importe",
        message: "Escribe un importe mayor que 0, con hasta 2 decimales (por ejemplo 12,50).",
      },
    };
  }
  const description = input.description.trim().slice(0, 200).trim();
  if (!description) {
    return {
      error: { field: "concepto", message: "Escribe en qué ha sido (comercio o concepto)." },
    };
  }
  const parsed = CashIngestEvent.safeParse({
    type: "CASH",
    localEventId: input.localEventId,
    capturedAt: new Date(input.now).toISOString(),
    date: input.date,
    amountCents: input.kind === "EXPENSE" ? -cents : cents,
    description,
    ...(input.categoryId ? { categoryId: input.categoryId } : {}),
  });
  if (!parsed.success) {
    return { error: { field: "fecha", message: "La fecha debe ser AAAA-MM-DD y existir." } };
  }
  return { event: parsed.data };
}

/** La forma en que la cola nativa guarda el evento: la misma fila que una notificación. */
export function toQueuedRow(event: CashIngestEvent): QueuedEvent {
  return {
    localEventId: event.localEventId,
    capturedAt: Date.parse(event.capturedAt),
    notification: JSON.stringify(event),
  };
}

export type PendingCash = { cents: number; count: number };

/** Suma de los pagos en efectivo que aún no se han enviado. Ignora lo que no es efectivo. */
export function pendingCashCents(rows: QueuedEvent[]): PendingCash {
  let cents = 0;
  let count = 0;
  for (const row of rows) {
    let json: unknown;
    try {
      json = JSON.parse(row.notification);
    } catch {
      continue;
    }
    const parsed = CashIngestEvent.safeParse(json);
    if (!parsed.success) continue;
    cents += parsed.data.amountCents;
    count += 1;
  }
  return { cents, count };
}

export type DisplayedBalance =
  | { known: true; cents: number; pendingCount: number }
  | { known: false; pendingCents: number; pendingCount: number };

/** Saldo del servidor (si se conoce) más lo apuntado y aún sin enviar. */
export function displayedCashBalance(args: {
  serverCents: number | null;
  pending: PendingCash;
}): DisplayedBalance {
  const { serverCents, pending } = args;
  if (serverCents === null) {
    return { known: false, pendingCents: pending.cents, pendingCount: pending.count };
  }
  return { known: true, cents: serverCents + pending.cents, pendingCount: pending.count };
}

/** Trozos de ≤ 600 caracteres (≤ 1800 bytes en UTF-8): `expo-secure-store` avisa por encima de 2 KB. */
export function chunkText(text: string, size = 600): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += size) chunks.push(text.slice(i, i + size));
  return chunks;
}

export function joinChunks(chunks: string[]): string {
  return chunks.join("");
}

/** UUID v4 (lo exige `z.uuid()`). `Math.random` basta: solo sirve para no duplicar un pago propio. */
export function newUuid(random: () => number = Math.random): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const n = Math.floor(random() * 16);
    return (c === "x" ? n : (n & 0x3) | 0x8).toString(16);
  });
}
