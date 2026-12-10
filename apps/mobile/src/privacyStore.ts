import * as SecureStore from "expo-secure-store";

/** Dónde se recuerda el modo privado en este dispositivo (nunca en el servidor). */
export const PRIVACY_KEY = "finanzas.privado";

/**
 * El modo privado guardado (010, P1), en SecureStore como el resto de lo que guarda la app. Lo leen
 * la pantalla, la tarea de avisos en segundo plano y la conexión de los widgets. Si falla, apagado.
 */
export const privacyStore = {
  async load(): Promise<boolean> {
    try {
      return (await SecureStore.getItemAsync(PRIVACY_KEY)) === "1";
    } catch {
      return false;
    }
  },
  async save(on: boolean): Promise<void> {
    try {
      if (on) await SecureStore.setItemAsync(PRIVACY_KEY, "1");
      else await SecureStore.deleteItemAsync(PRIVACY_KEY);
    } catch {
      // Sin almacenamiento, el modo vale hasta que se cierre la app.
    }
  },
};
