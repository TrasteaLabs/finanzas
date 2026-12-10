import * as WebBrowser from "expo-web-browser";
import { settingsStore } from "../device";
import { createBankClient } from "./client";
import { type AuthSession, createBankController } from "./controller";
import { loadBankCache, saveBankCache } from "./storage";

/** Custom Tabs (`expo-web-browser`), nunca WebView. */
async function openAuth(url: string, returnUrl: string): Promise<AuthSession> {
  const result = await WebBrowser.openAuthSessionAsync(url, returnUrl);
  return result.type === "success" ? { type: "success", url: result.url } : { type: "dismiss" };
}

/** Controlador del banco ligado a los ajustes del servidor. */
export async function createDeviceBankController() {
  const settings = await settingsStore.load();
  return createBankController({
    api: createBankClient({ baseUrl: settings.serverUrl, token: settings.token, fetch }),
    openAuth,
    now: Date.now,
    cache: { load: loadBankCache, save: saveBankCache },
  });
}
