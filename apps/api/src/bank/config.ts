/**
 * Configuración de Enable Banking (R22: solo en el `.env` del servidor):
 * - `ENABLE_BANKING_APP_ID`: id de la aplicación (es el `kid` del JWT).
 * - `ENABLE_BANKING_PRIVATE_KEY_PATH`: fichero `.pem` de la clave, fuera del repo (en Docker,
 *   `/config/enable-banking/<id>.pem`).
 * - `ENABLE_BANKING_REDIRECT_URL` (opcional): la dirección de vuelta registrada en el panel. Por
 *   defecto, `http://localhost:8787/enable-banking/callback` (pruebas en el PC); en el servidor de
 *   casa, `https://<máquina>.ts.net/enable-banking/callback`.
 *
 * Si falta algo o la clave no se puede leer, el servidor arranca igual sin banco
 * (`NOT_CONFIGURED`). El motivo no lleva la clave, solo qué falta.
 */
import { createPrivateKey, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";

export const DEFAULT_REDIRECT_URL = "http://localhost:8787/enable-banking/callback";

export interface BankConfig {
  appId: string;
  privateKey: KeyObject;
  redirectUrl: string;
}

export type BankConfigResult = { ok: true; config: BankConfig } | { ok: false; reason: string };

type Env = Record<string, string | undefined>;

export function loadBankConfig(
  env: Env,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): BankConfigResult {
  const appId = env.ENABLE_BANKING_APP_ID?.trim();
  const keyPath = env.ENABLE_BANKING_PRIVATE_KEY_PATH?.trim();
  if (!appId && !keyPath) {
    return { ok: false, reason: "faltan ENABLE_BANKING_APP_ID y ENABLE_BANKING_PRIVATE_KEY_PATH" };
  }
  if (!appId) return { ok: false, reason: "falta ENABLE_BANKING_APP_ID" };
  if (!keyPath) return { ok: false, reason: "falta ENABLE_BANKING_PRIVATE_KEY_PATH" };
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(readFile(keyPath));
  } catch {
    return {
      ok: false,
      reason: "no se puede leer la clave privada de ENABLE_BANKING_PRIVATE_KEY_PATH",
    };
  }
  if (privateKey.asymmetricKeyType !== "rsa") {
    return { ok: false, reason: "la clave de ENABLE_BANKING_PRIVATE_KEY_PATH no es RSA" };
  }
  const redirectUrl = env.ENABLE_BANKING_REDIRECT_URL?.trim() || DEFAULT_REDIRECT_URL;
  if (!/^https?:\/\/[^/]+\/enable-banking\/callback$/.test(redirectUrl)) {
    return {
      ok: false,
      reason: "ENABLE_BANKING_REDIRECT_URL tiene que acabar en /enable-banking/callback",
    };
  }
  return { ok: true, config: { appId, privateKey, redirectUrl } };
}
