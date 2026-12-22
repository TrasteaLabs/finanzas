// Consulta el estado del banco, lo deja en la copia local y manda las notificaciones de caducidad.
// La llaman la apertura de la app y la tarea en segundo plano (`syncNow`). No se prueba con Vitest;
// lo que decide está en `logic.ts`.
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { normalizeBaseUrl } from "../sync/connection";
import { createBankClient } from "./client";
import { BANK_NOTIFICATION_DATA, expiryAlerts } from "./logic";
import { loadSentAlerts, saveBankCache, saveSentAlerts } from "./storage";

const CHANNEL = "avisos";

async function notify(title: string, body: string): Promise<boolean> {
  if (!(await Notifications.getPermissionsAsync()).granted) return false;
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: "Avisos de la app",
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  await Notifications.scheduleNotificationAsync({
    content: { title, body, data: BANK_NOTIFICATION_DATA },
    trigger: null,
  });
  return true;
}

/** Nunca lanza: un fallo del banco no tumba el envío de pagos. */
export async function refreshBank(settings: { serverUrl: string; token: string }): Promise<void> {
  try {
    const baseUrl = normalizeBaseUrl(settings.serverUrl);
    if (!baseUrl || !settings.token) return;
    const result = await createBankClient({ baseUrl, token: settings.token, fetch }).status();
    if (!result.ok) return;
    const now = Date.now();
    await saveBankCache({ status: result.data, fetchedAt: now });

    const sent = await loadSentAlerts();
    const { alerts, markSent } = expiryAlerts(result.data, now, sent);
    for (const key of markSent) sent.add(key);
    for (const alert of alerts) {
      // Solo se da por avisado si la notificación salió (si falta el permiso, se reintenta).
      if (await notify(alert.title, alert.body).catch(() => false)) sent.add(alert.key);
    }
    if (alerts.length > 0 || markSent.length > 0) await saveSentAlerts(sent);
  } catch {
    // Sin estado nuevo, se queda el anterior.
  }
}
