// Une la lógica de `cash.ts` con el móvil: cola nativa y copias locales. No se prueba con Vitest.

import type { CashIngestEvent } from "@finanzas/schema/api";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import NotificationListener from "../../modules/notification-listener";
import { loadChunked, saveChunked } from "../chunked";
import { settingsStore, syncNow } from "../device";
import { normalizeBaseUrl } from "../sync/connection";
import { type PendingCash, pendingCashCents, toQueuedRow } from "./cash";
import { type CashCategory, fetchCashBalance, fetchCategories } from "./server";

export const cashAvailable = Platform.OS === "android" && NotificationListener !== null;

/** Encola el pago; idempotente por `localEventId`. Lanza si no hay cola nativa. */
export function enqueueCash(event: CashIngestEvent): void {
  if (!cashAvailable || !NotificationListener) throw new Error("Este móvil no tiene cola nativa.");
  const row = toQueuedRow(event);
  NotificationListener.enqueueCash(row.localEventId, row.notification, row.capturedAt);
}

export function pendingCash(): PendingCash {
  if (!cashAvailable || !NotificationListener) return { cents: 0, count: 0 };
  const { pending } = NotificationListener.getQueueStats();
  return pendingCashCents(NotificationListener.getPendingEvents(Math.max(pending, 1) + 200));
}

/** Filas que el servidor rechazó y están apartadas (de efectivo o de notificaciones). */
export function failedCount(): number {
  if (!cashAvailable || !NotificationListener) return 0;
  return NotificationListener.getQueueStats().failed;
}

/** Envía lo pendiente. Nunca lanza: sin red, la fila sigue en la cola. */
export async function sendNow(): Promise<"DONE" | "PENDING"> {
  try {
    const { report } = await syncNow();
    return report.outcome === "DONE" ? "DONE" : "PENDING";
  } catch {
    return "PENDING";
  }
}

// --- Copias locales (SecureStore, troceadas por su límite de ~2 KB) ---------------------------

const CATEGORIES_KEY = "finanzas.cash.categories";
const BALANCE_KEY = "finanzas.cash.balance";

async function serverDeps() {
  const settings = await settingsStore.load();
  const baseUrl = normalizeBaseUrl(settings.serverUrl);
  if (!baseUrl || !settings.token) return null;
  return { baseUrl, token: settings.token, fetch };
}

/** Categorías frescas si hay red; si no, la última copia. */
export async function loadCategories(): Promise<CashCategory[]> {
  const deps = await serverDeps();
  const fresh = deps ? await fetchCategories(deps) : null;
  if (fresh) {
    await saveChunked(CATEGORIES_KEY, JSON.stringify(fresh)).catch(() => {});
    return fresh;
  }
  try {
    const cached = await loadChunked(CATEGORIES_KEY);
    return cached ? (JSON.parse(cached) as CashCategory[]) : [];
  } catch {
    return [];
  }
}

export type ServerBalance = { cents: number | null; noAccount: boolean; stale: boolean };

/** Saldo del servidor; sin red, la última copia (`stale`). */
export async function loadServerBalance(): Promise<ServerBalance> {
  const deps = await serverDeps();
  const fresh = deps ? await fetchCashBalance(deps) : null;
  if (typeof fresh === "number") {
    await SecureStore.setItemAsync(BALANCE_KEY, String(fresh)).catch(() => {});
    return { cents: fresh, noAccount: false, stale: false };
  }
  if (fresh === "NO_ACCOUNT") return { cents: null, noAccount: true, stale: false };
  const cached = await SecureStore.getItemAsync(BALANCE_KEY).catch(() => null);
  const cents = cached === null ? Number.NaN : Number(cached);
  return Number.isInteger(cents)
    ? { cents, noAccount: false, stale: true }
    : { cents: null, noAccount: false, stale: true };
}
