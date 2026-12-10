import { type NativeModule, requireOptionalNativeModule } from "expo";

export type CapturedNotification = {
  id: number;
  /** UUID puesto al capturar: es la clave con la que el servidor evita duplicados. */
  localEventId: string;
  package: string;
  /** Milisegundos desde 1970 (`StatusBarNotification.postTime`). */
  postedAt: number;
  /** Cuándo la guardó la app (ms desde 1970). */
  capturedAt: number;
  /** Cuándo la confirmó el servidor, o `null` si sigue sin enviar. */
  sentAt: number | null;
  /** Por qué el servidor rechazó su lote, si lo apartó. */
  sendError: string | null;
  otpDetected: boolean;
  title: string | null;
  text: string | null;
  bigText: string | null;
};

/** Una fila por enviar; `notification` es el JSON de la notificación (formato de `RecorderNotification`). */
export type PendingEvent = {
  localEventId: string;
  capturedAt: number;
  notification: string;
};

export type NativeQueueStats = {
  pending: number;
  oldestPendingCapturedAt: number | null;
  failed: number;
};

declare class NotificationListenerModule extends NativeModule {
  isAccessGranted(): boolean;
  openAccessSettings(): void;
  getAllowedPackages(): string[];
  getDefaultPackages(): string[];
  /** Guarda la lista blanca; la mensajería y lo que no es un paquete vuelve en `rejected`. */
  setAllowedPackages(packages: string[]): { allowed: string[]; rejected: string[] };
  count(): number;
  getRecent(limit: number): CapturedNotification[];
  getPendingEvents(limit: number): PendingEvent[];
  getQueueStats(): NativeQueueStats;
  /** Encola un pago en efectivo (`CashIngestEvent` en JSON). Idempotente: `false` si ya estaba. */
  enqueueCash(localEventId: string, eventJson: string, capturedAt: number): boolean;
  markSent(localEventIds: string[]): number;
  markFailed(localEventIds: string[], error: string): number;
  retryFailed(): number;
  getFailed(limit: number): CapturedNotification[];
  /** Devuelve la URI `file://` del JSON exportado. */
  exportJson(): Promise<string>;
}

/** `null` fuera de Android: iOS no deja leer notificaciones de otras apps. */
export default requireOptionalNativeModule<NotificationListenerModule>("NotificationListener");
