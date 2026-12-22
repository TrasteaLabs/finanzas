import type { BankStatusResponse } from "@finanzas/schema/api";
import { bankNotices } from "../bank/logic";

// Desde el encargo 004 la app no tiene cola de pagos: los avisos de la cola (captura apagada, pagos
// sin enviar, apartados, contenido oculto de BBVA) están en `reserva/lector-notificaciones/`.

export type Notice = {
  id:
    | "NOT_CONFIGURED"
    | "UNAUTHORIZED"
    /** Avisos del banco: `BANK_<motivo>_<banco o cuenta>`. */
    | `BANK_${string}`;
  level: "info" | "warning" | "error";
  text: string;
};

/** La página de Ajustes donde se arregla lo que dice una banda (023). */
export const noticePage = (id: Notice["id"]): "bancos" | "servidor" =>
  id === "NOT_CONFIGURED" || id === "UNAUTHORIZED" ? "servidor" : "bancos";

export type NoticeInput = {
  configured: boolean;
  unauthorized: boolean;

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

/**
 * Los avisos de la banda de arriba, del más importante al menos. Lo que hay por decidir no está:
 * tiene su número en la pestaña Movimientos y su fila en la hoja de avisos.
 */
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

  for (const notice of bankNotices(input.bank ?? null, input.now)) {
    notices.push({ id: notice.id as `BANK_${string}`, level: notice.level, text: notice.text });
  }

  return notices;
}
