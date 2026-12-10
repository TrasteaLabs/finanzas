import * as SecureStore from "expo-secure-store";

const KEY = "finanzas.saldoVisto";

/**
 * El último saldo total que se vio en Inicio, para que la cifra viaje desde él (diseno.md,
 * «Movimiento»). En SecureStore, como el resto de lo que guarda la app. Si falla, no viaja.
 */
export const lastSeen = {
  async load(): Promise<number | undefined> {
    try {
      const raw = await SecureStore.getItemAsync(KEY);
      const n = raw === null ? Number.NaN : Number(raw);
      return Number.isSafeInteger(n) ? n : undefined;
    } catch {
      return undefined;
    }
  },
  async save(cents: number): Promise<void> {
    try {
      await SecureStore.setItemAsync(KEY, String(cents));
    } catch {
      // Sin almacenamiento, la cifra no viaja la próxima vez: no pasa nada.
    }
  },
};
