// Copia local del estado del banco y de los avisos ya enviados (no se prueba con Vitest: es `expo-secure-store`).
import { BankStatusResponse } from "@finanzas/schema/api";
import * as SecureStore from "expo-secure-store";
import { loadChunked, saveChunked } from "../chunked";

const STATUS_KEY = "finanzas.bank.status";
const SENT_KEY = "finanzas.bank.alertsSent";

export type CachedBank = { status: BankStatusResponse; fetchedAt: number };

export async function loadBankCache(): Promise<CachedBank | null> {
  try {
    const text = await loadChunked(STATUS_KEY);
    if (!text) return null;
    const raw = JSON.parse(text) as { status?: unknown; fetchedAt?: unknown };
    const status = BankStatusResponse.safeParse(raw.status);
    if (!status.success || typeof raw.fetchedAt !== "number") return null;
    return { status: status.data, fetchedAt: raw.fetchedAt };
  } catch {
    return null;
  }
}

export async function saveBankCache(value: CachedBank): Promise<void> {
  await saveChunked(STATUS_KEY, JSON.stringify(value));
}

export async function loadSentAlerts(): Promise<Set<string>> {
  try {
    const text = await SecureStore.getItemAsync(SENT_KEY);
    const list: unknown = text ? JSON.parse(text) : [];
    return new Set(
      Array.isArray(list) ? list.filter((k): k is string => typeof k === "string") : [],
    );
  } catch {
    return new Set();
  }
}

export async function saveSentAlerts(keys: Set<string>): Promise<void> {
  // Solo las últimas: una clave nueva por renovación, no crece sin fin.
  await SecureStore.setItemAsync(SENT_KEY, JSON.stringify([...keys].slice(-20)));
}
