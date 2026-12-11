// Lo que une la lógica pura con el móvil: almacén seguro, widgets, estado del banco y permiso de avisos.
// Nada de aquí se prueba con Vitest (necesita el móvil); la lógica que decide está en `src/bank`,
// `src/sync` y `src/widgets.ts`. Desde el encargo 004 no hay cola de pagos (está en `reserva/`).
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import FinanceWidgets from "../modules/finance-widgets";
import { checkAlertNotifications } from "./alerts/notify";
import { refreshBank } from "./bank/refresh";
import { privacyStore } from "./privacyStore";
import { cambiarConexionCaja } from "./sinServidor/caja";
import { syncWidgets } from "./widgets";

/** Lo que guarda la app entre arranques (en `expo-secure-store`, el token también). */
export type Settings = { serverUrl: string; token: string };

const KEYS = {
  serverUrl: "finanzas.serverUrl",
  token: "finanzas.token",
} as const;

export const settingsStore = {
  async load(): Promise<Settings> {
    return {
      serverUrl: (await SecureStore.getItemAsync(KEYS.serverUrl)) ?? "",
      token: (await SecureStore.getItemAsync(KEYS.token)) ?? "",
    };
  },
  /**
   * Guarda y deja los widgets con la conexión nueva. Con otro servidor u otro token (o sin ellos),
   * lo guardado para verlo sin servidor se borra en el acto (019).
   */
  async save(values: Settings): Promise<void> {
    await SecureStore.setItemAsync(KEYS.serverUrl, values.serverUrl);
    await SecureStore.setItemAsync(KEYS.token, values.token);
    await cambiarConexionCaja(values.serverUrl, values.token).catch(() => null);
    syncWidgets(
      Platform.OS === "android" ? FinanceWidgets : null,
      values,
      await privacyStore.load(),
    );
  },
};

const CHANNEL = "avisos";

async function ensureChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: "Avisos de la app",
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

export async function notificationsAllowed(): Promise<boolean> {
  return (await Notifications.getPermissionsAsync()).granted;
}

/** El permiso tal como está: si ya no se puede preguntar, solo queda abrir los ajustes de Android. */
export async function notificationPermission(): Promise<{
  granted: boolean;
  canAskAgain: boolean;
}> {
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  return { granted, canAskAgain };
}

export async function requestNotificationPermission(): Promise<boolean> {
  await ensureChannel();
  return (await Notifications.requestPermissionsAsync()).granted;
}

/**
 * Widgets + estado del banco y avisos de caducidad. Lo hacen la apertura de la app, la vuelta al
 * primer plano y la tarea en segundo plano. Nunca lanza.
 */
export async function refreshNow(): Promise<void> {
  try {
    const settings = await settingsStore.load();
    syncWidgets(
      Platform.OS === "android" ? FinanceWidgets : null,
      settings,
      await privacyStore.load(),
    );
    await refreshBank(settings);
  } catch {
    // Leer los ajustes puede fallar; sin ellos se queda lo de la vez anterior.
  }
  try {
    // Aparte: un fallo de los widgets o del banco no debe saltarse los avisos.
    await checkAlertNotifications(await settingsStore.load());
  } catch {
    // Igual: se vuelve a intentar en la próxima apertura.
  }
}
