import type { BankStatusResponse } from "@finanzas/schema/api";
import { bankNotices } from "../bank/logic";

// Desde el encargo 004 la app no tiene cola de pagos: los avisos de la cola (captura apagada, pagos
// sin enviar, apartados, contenido oculto de BBVA) están en `reserva/lector-notificaciones/`.

export type Notice = {
  id:
    | "NOT_CONFIGURED"
    | "UNAUTHORIZED"
    | "REVIEW"
    /** Avisos del banco: `BANK_<motivo>_<banco o cuenta>`. */
    | `BANK_${string}`;
  level: "info" | "warning" | "error";
  text: string;
};

export type NoticeInput = {
  configured: boolean;
  unauthorized: boolean;
  /** Movimientos por revisar según `GET /api/review`; ausente o `null` si no se ha podido consultar. */
  reviewCount?: number | null;
  /** Último estado conocido de `GET /api/bank/status` (de la copia local si no hay red). */
  bank?: BankStatusResponse | null;
  now: number;
};

const two = (n: number) => String(n).padStart(2, "0");

/** «09:05» si es de hoy; «3/11 09:05» si no. Hora local del móvil. */
export function formatSince(at: number, now: number): string {
  const date = new Date(at);
  const today = new Date(now);
  const time = `${two(date.getHours())}:${two(date.getMinutes())}`;
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  return sameDay ? time : `${date.getDate()}/${date.getMonth() + 1} ${time}`;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** Los avisos de la banda de arriba, del más importante al menos. */
export function computeNotices(input: NoticeInput): Notice[] {
  const notices: Notice[] = [];

  if (!input.configured) {
    notices.push({
      id: "NOT_CONFIGURED",
      level: "warning",
      text: "Falta la dirección del servidor o el token. Ajústalo en «Ajustes».",
    });
  } else if (input.unauthorized) {
    notices.push({
      id: "UNAUTHORIZED",
      level: "error",
      text: "El servidor no acepta el token. Escríbelo otra vez en «Ajustes».",
    });
  }

  if (input.reviewCount != null && input.reviewCount > 0) {
    notices.push({
      id: "REVIEW",
      level: "info",
      text: `${plural(input.reviewCount, "cosa por revisar", "cosas por revisar")}. Míralo en «Revisión».`,
    });
  }

  for (const notice of bankNotices(input.bank ?? null, input.now)) {
    notices.push({ id: notice.id as `BANK_${string}`, level: notice.level, text: notice.text });
  }

  return notices;
}
