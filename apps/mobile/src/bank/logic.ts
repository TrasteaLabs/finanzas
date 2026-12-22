// Lógica pura de la sección «Banco» (fase 4e): qué avisar, cuándo notificar y cómo leer la vuelta
// de la autorización. Sin red ni reloj propios: todo llega por parámetro.
import { formatCents, nombreConexion } from "@finanzas/panel";
import { BankAppReturn, type BankConnection, type BankStatusResponse } from "@finanzas/schema/api";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Desde cuántos días antes de caducar se avisa en la banda. */
export const WARN_DAYS = 15;
/** Sin sincronizar bien durante más de esto, se avisa. */
export const STALE_SYNC_MS = 48 * 60 * 60 * 1000;

export type BankNotice = {
  id: string;
  level: "warning" | "error";
  text: string;
};

/** Días enteros hasta `validUntil` (0 el último día, negativo si caducó); `null` si nunca se conectó. */
export function daysLeftAt(connection: BankConnection, now: number): number | null {
  if (connection.validUntil === null) return connection.daysLeft;
  return Math.floor((Date.parse(connection.validUntil) - now) / DAY_MS);
}

/** Cuándo terminó la última sincronización buena (ms), o `null` si no se sabe. */
export function lastGoodSyncAt(
  status: BankStatusResponse,
  connection: BankConnection,
): number | null {
  const times: number[] = [];
  for (const run of status.recentRuns) {
    if (run.result === "OK" && run.finishedAt !== null) times.push(Date.parse(run.finishedAt));
  }
  if (connection.lastSyncOk === true && connection.lastSyncAt !== null) {
    times.push(Date.parse(connection.lastSyncAt));
  }
  return times.length > 0 ? Math.max(...times) : null;
}

/** Nunca conectada: el servidor no tiene sesión ni la tuvo. */
export function neverConnected(connection: BankConnection): boolean {
  return connection.status === "NOT_CONFIGURED" && connection.validUntil === null;
}

const daysText = (n: number) => (n <= 0 ? "hoy" : n === 1 ? "en 1 día" : `en ${n} días`);

/** Los avisos de la banda para el banco, del más grave al más leve. */
export function bankNotices(status: BankStatusResponse | null, now: number): BankNotice[] {
  if (!status) return [];
  const notices: BankNotice[] = [];
  for (const connection of status.connections) {
    if (neverConnected(connection)) continue;
    const { aspsp } = connection;
    const name = nombreConexion(connection);
    const days = daysLeftAt(connection, now);

    if (connection.status === "REVOKED") {
      notices.push({
        id: `BANK_REVOKED_${aspsp}`,
        level: "error",
        text: `${name} sin conexión: el permiso se retiró. Vuelve a conectarlo en «Ajustes» → Bancos.`,
      });
    } else if (connection.status === "EXPIRED" || (days !== null && days < 0)) {
      notices.push({
        id: `BANK_EXPIRED_${aspsp}`,
        level: "error",
        text: `${name} sin conexión: el permiso caducó. Renuévalo en «Ajustes» → Bancos.`,
      });
    } else {
      if (days !== null && days <= WARN_DAYS) {
        notices.push({
          id: `BANK_EXPIRING_${aspsp}`,
          level: "warning",
          text: `Renovar ${name} ${daysText(days)}. Hazlo en «Ajustes» → Bancos.`,
        });
      }
      const good = lastGoodSyncAt(status, connection);
      const stale = good === null ? connection.status === "ERROR" : now - good > STALE_SYNC_MS;
      if (stale) {
        notices.push({
          id: `BANK_STALE_${aspsp}`,
          level: "warning",
          text: `${name} lleva más de 48 h sin sincronizar bien${connection.lastError ? `: ${connection.lastError}` : "."}`,
        });
      }
    }
  }
  for (const m of status.mismatches) {
    notices.push({
      id: `BANK_MISMATCH_${m.accountId}`,
      level: "error",
      text: `${m.accountName}: el banco dice ${formatCents(m.bankBalanceCents)}, la app ${formatCents(m.ledgerBalanceCents)}.`,
    });
  }
  return notices;
}

/** Lo que lleva la notificación de caducidad para que tocarla abra Ajustes > Bancos (023). */
export const BANK_NOTIFICATION_DATA = { to: "settings", open: "bancos" } as const;

/** ¿Es la notificación de caducidad del banco? */
export function opensBanks(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { to?: unknown }).to === BANK_NOTIFICATION_DATA.to &&
    (data as { open?: unknown }).open === BANK_NOTIFICATION_DATA.open
  );
}

export type ExpiryAlert = {
  /** Clave de «ya avisado»: banco + caducidad + umbral, así una renovación vuelve a avisar. */
  key: string;
  threshold: 7 | 1;
  title: string;
  body: string;
};

/**
 * Notificaciones de Android por caducidad: una a los 7 días y otra a 1 día, cada una una vez.
 * `markSent` incluye las claves que no hay que volver a mirar (si se salta directo al día 1, el aviso
 * de 7 días ya no tiene sentido). El que llama guarda `markSent` cuando la notificación salió.
 */
export function expiryAlerts(
  status: BankStatusResponse | null,
  now: number,
  sent: ReadonlySet<string>,
): { alerts: ExpiryAlert[]; markSent: string[] } {
  const alerts: ExpiryAlert[] = [];
  const markSent: string[] = [];
  if (!status) return { alerts, markSent };
  for (const connection of status.connections) {
    if (neverConnected(connection) || connection.validUntil === null) continue;
    if (connection.status === "REVOKED" || connection.status === "EXPIRED") continue;
    const days = daysLeftAt(connection, now);
    if (days === null || days < 0 || days > 7) continue;
    const base = `${connection.aspsp}|${connection.validUntil}`;
    const key7 = `${base}|7`;
    const key1 = `${base}|1`;
    if (days <= 1) {
      if (!sent.has(key1)) {
        alerts.push({
          key: key1,
          threshold: 1,
          title: `Renueva ${connection.name} ya`,
          body: `El permiso de ${nombreConexion(connection)} caduca ${days <= 0 ? "hoy" : "mañana"}. Renuévalo desde Ajustes → Bancos.`,
        });
        if (!sent.has(key7)) markSent.push(key7);
      }
    } else if (!sent.has(key7)) {
      alerts.push({
        key: key7,
        threshold: 7,
        title: `Renueva ${connection.name}`,
        body: `El permiso de ${nombreConexion(connection)} caduca en ${days} días. Renuévalo desde Ajustes → Bancos.`,
      });
    }
  }
  return { alerts, markSent };
}

const FAILURE_TEXT = {
  CANCELLED: "Cancelaste la conexión con el banco. No se ha cambiado nada.",
  STATE_INVALID: "El enlace de autorización no es válido. Vuelve a pulsar el botón.",
  STATE_EXPIRED: "Pasaron más de 15 minutos desde que empezaste. Vuelve a pulsar el botón.",
  BANK_ERROR: "El banco no completó la autorización. Inténtalo de nuevo más tarde.",
  NOT_CONFIGURED: "El servidor todavía no tiene configurado Enable Banking.",
} as const;

export type AppReturn = { ok: true } | { ok: false; message: string };

/** Lee `finanzas://banco?ok=1` o `?ok=0&motivo=…` (sin `URL`: en Hermes `searchParams` no está completo). */
export function parseAppReturn(url: string): AppReturn {
  const query = url.split("#")[0]?.split("?")[1] ?? "";
  const params: Record<string, string> = {};
  for (const pair of query.split("&")) {
    if (!pair) continue;
    const [rawKey = "", rawValue = ""] = pair.split("=");
    try {
      params[decodeURIComponent(rawKey)] = decodeURIComponent(rawValue.replace(/\+/g, " "));
    } catch {
      // Un par mal codificado se ignora.
    }
  }
  const parsed = BankAppReturn.safeParse(params);
  if (!parsed.success)
    return { ok: false, message: "No entendí la respuesta del banco. Actualiza el estado." };
  if (parsed.data.ok === "1") return { ok: true };
  return { ok: false, message: FAILURE_TEXT[parsed.data.motivo] };
}

export const BUSY_TEXT = "Ya hay una autorización en marcha";
