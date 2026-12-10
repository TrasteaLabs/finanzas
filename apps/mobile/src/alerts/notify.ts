// Avisos del encargo 008 (P4): la apertura de la app y la tarea en segundo plano preguntan al
// servidor qué notificar, lo enseñan y lo confirman. El servidor decide (ventana horaria, máximo al
// día, agrupado); el móvil solo lo enseña y no guarda nada de avisos (R2).
import {
  amountsHidden,
  notificationText,
  setAmountsHidden,
  weekNotificationText,
} from "@finanzas/panel";
import { createPanelClient } from "../home/client";
import { normalizeBaseUrl } from "../sync/connection";

export interface LocalNotification {
  title: string;
  body: string;
  data: { to: "home"; focus: "alerts" };
}

/** Lo que toca el móvil, para probar el resto sin él. */
export interface NotifyDeps {
  fetch: typeof fetch;
  /** Mira el permiso; nunca lo pide aquí. */
  permissionGranted: () => Promise<boolean>;
  ensureChannel: () => Promise<void>;
  schedule: (notification: LocalNotification) => Promise<void>;
  /** El modo privado guardado (010, P1); sin esta función, apagado. */
  privacyOn?: () => Promise<boolean>;
}

async function deviceDeps(): Promise<NotifyDeps> {
  const Notifications = await import("expo-notifications");
  const { Platform } = await import("react-native");
  const { privacyStore } = await import("../privacyStore");
  return {
    fetch,
    privacyOn: () => privacyStore.load(),
    permissionGranted: async () => (await Notifications.getPermissionsAsync()).granted,
    ensureChannel: async () => {
      if (Platform.OS !== "android") return;
      await Notifications.setNotificationChannelAsync("avisos", {
        name: "Avisos de la app",
        importance: Notifications.AndroidImportance.DEFAULT,
      });
    },
    schedule: async (n) => {
      await Notifications.scheduleNotificationAsync({
        content: { title: n.title, body: n.body, data: n.data },
        trigger: null,
      });
    },
  };
}

/**
 * Pide `GET /api/alerts/notification`, enseña una notificación con los importantes agrupados (y
 * otra con el resumen del lunes) y confirma con `POST /api/alerts/notified` solo lo que salió.
 * Sin permiso no confirma: el servidor lo volverá a ofrecer. Nunca lanza.
 */
export async function checkAlertNotifications(
  settings: { serverUrl: string; token: string },
  deps?: NotifyDeps,
): Promise<void> {
  try {
    const baseUrl = normalizeBaseUrl(settings.serverUrl);
    if (!baseUrl || !settings.token) return;
    const d = deps ?? (await deviceDeps());
    const api = createPanelClient({ baseUrl, token: settings.token, fetch: d.fetch });
    const result = await api.getNotification();
    if (!result.ok) return;
    const { alerts, week } = result.data;
    const hasAlerts = alerts !== null && alerts.length > 0;
    if (!hasAlerts && week === null) return;
    if (!(await d.permissionGranted())) return;
    await d.ensureChannel();
    // Corre también en segundo plano, sin pantalla: el modo se lee aquí antes de componer el texto.
    // Se compone con el modo guardado y se deja el interruptor como estaba: con la app abierta es el
    // de la pantalla, y no puede quedar desfasado por una lectura.
    const previous = amountsHidden();
    let texts: {
      alerts: ReturnType<typeof notificationText> | null;
      week: ReturnType<typeof weekNotificationText> | null;
    };
    try {
      setAmountsHidden(d.privacyOn ? await d.privacyOn() : false);
      texts = {
        alerts: hasAlerts ? notificationText(alerts) : null,
        week: week !== null ? weekNotificationText(week.facts) : null,
      };
    } finally {
      setAmountsHidden(previous);
    }

    const data = { to: "home", focus: "alerts" } as const;
    let alertIds: number[] = [];
    let weekStart: string | undefined;
    if (hasAlerts) {
      try {
        await d.schedule({ ...(texts.alerts as NonNullable<typeof texts.alerts>), data });
        alertIds = alerts.map((a) => a.id);
      } catch {
        // No salió: no se confirma y el servidor la ofrecerá otra vez.
      }
    }
    if (week !== null) {
      try {
        await d.schedule({ ...(texts.week as NonNullable<typeof texts.week>), data });
        weekStart = week.weekStart;
      } catch {
        // Igual que arriba.
      }
    }
    if (alertIds.length === 0 && weekStart === undefined) return;
    await api.postNotified({ alertIds, ...(weekStart !== undefined ? { weekStart } : {}) });
  } catch {
    // Sin red o sin permiso de lectura de ajustes: se queda como estaba.
  }
}

/** ¿Es una notificación de avisos? Tocarla abre Inicio con la tarjeta (`data` que pone `checkAlertNotifications`). */
export function opensAlertsCard(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { to?: unknown }).to === "home" &&
    (data as { focus?: unknown }).focus === "alerts"
  );
}
