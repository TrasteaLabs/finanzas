/**
 * Configuración del servidor por variables de entorno (`.env.example`). Los secretos solo viven
 * aquí (regla 22): ni el token ni nada que lo contenga se escribe en los logs.
 */
import { existsSync } from "node:fs";
import { AI_PROVIDER_IDS, type AiProviderId } from "@finanzas/ai";

export const DEFAULT_DB_PATH = "data/finanzas.sqlite";
/** Manifiesto de los fixtures: se usa en desarrollo si no hay `FINANZAS_MANIFEST`. */
export const DEV_MANIFEST_PATH = "fixtures/inventados/manifest.json";
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 8787;
export const MIN_TOKEN_LENGTH = 32;

export interface ServerConfig {
  dbPath: string;
  /** `127.0.0.1` salvo en el contenedor (`0.0.0.0`), que solo se publica en local (regla 24). */
  host: string;
  port: number;
  token: string;
  /** Token del asistente MCP (solo leer y proponer, R16); `undefined` si no se ha configurado. */
  mcpToken: string | undefined;
  /** Manifiesto de cuentas; `undefined` si no hay ninguno. */
  manifestPath: string | undefined;
  /** IA que categoriza (encargo 001): `claude` por defecto, `none` para apagarla. */
  aiProvider: AiProviderId;
  /** Tope de gasto de la IA al mes, en euros (H5); `null` (sin la variable): sin tope. */
  aiBudgetEur: number | null;
  /**
   * Reloj fijo para los e2e (`FINANZAS_TEST_NOW`, ISO), ya en UTC. Nunca con
   * `NODE_ENV=production`: allí se ignora.
   */
  testNow: string | undefined;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

type Env = Record<string, string | undefined>;

/** Lee y valida la configuración. Lanza `ConfigError` (sin arrancar nada) si falta algo. */
export function loadConfig(
  env: Env,
  fileExists: (path: string) => boolean = existsSync,
): ServerConfig {
  const token = env.FINANZAS_TOKEN;
  if (token === undefined || token === "") {
    throw new ConfigError(
      "Falta FINANZAS_TOKEN: el servidor no arranca sin token. Genera uno largo y aleatorio (≥ 32 caracteres) y ponlo en .env.",
    );
  }
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new ConfigError(
      `FINANZAS_TOKEN es demasiado corto (${token.length} caracteres): hacen falta al menos ${MIN_TOKEN_LENGTH}.`,
    );
  }
  if (/\s/.test(token)) {
    throw new ConfigError("FINANZAS_TOKEN no puede tener espacios.");
  }

  const mcpToken = env.FINANZAS_MCP_TOKEN?.trim() || undefined;
  if (mcpToken !== undefined) {
    if (mcpToken.length < MIN_TOKEN_LENGTH) {
      throw new ConfigError(
        `FINANZAS_MCP_TOKEN es demasiado corto (${mcpToken.length} caracteres): hacen falta al menos ${MIN_TOKEN_LENGTH}.`,
      );
    }
    if (/\s/.test(mcpToken)) throw new ConfigError("FINANZAS_MCP_TOKEN no puede tener espacios.");
    if (mcpToken === token) {
      throw new ConfigError(
        "FINANZAS_MCP_TOKEN tiene que ser distinto de FINANZAS_TOKEN: el del asistente solo puede leer y proponer.",
      );
    }
  }

  const rawPort = env.FINANZAS_PORT ?? String(DEFAULT_PORT);
  const port = Number(rawPort);
  if (!/^\d+$/.test(rawPort) || port < 1 || port > 65535) {
    throw new ConfigError(`FINANZAS_PORT no es un puerto válido: "${rawPort}"`);
  }

  // `none`: sin manifiesto aunque exista el de desarrollo (encargo 018): las cuentas, de la base.
  const manifestPath =
    env.FINANZAS_MANIFEST === "none"
      ? undefined
      : env.FINANZAS_MANIFEST || (fileExists(DEV_MANIFEST_PATH) ? DEV_MANIFEST_PATH : undefined);

  const aiProvider = env.AI_PROVIDER?.trim() || "claude";
  if (!AI_PROVIDER_IDS.includes(aiProvider as AiProviderId)) {
    throw new ConfigError(
      `AI_PROVIDER no es válido: "${aiProvider}". Valores posibles: ${AI_PROVIDER_IDS.join(", ")}.`,
    );
  }
  // Sin la variable no hay tope. Si está, es un tope de configuración, no un importe del libro: se
  // pasa a millonésimas al comparar.
  const rawBudget = env.AI_MONTHLY_BUDGET_EUR?.trim() || null;
  const aiBudgetEur = rawBudget === null ? null : Number(rawBudget.replace(",", "."));
  if (rawBudget !== null && !/^\d+([.,]\d+)?$/.test(rawBudget)) {
    throw new ConfigError(
      `AI_MONTHLY_BUDGET_EUR no es un importe en euros válido: "${rawBudget}" (por ejemplo, 5 o 2.50).`,
    );
  }

  // Solo para los e2e del panel (encargo 002): en producción no se puede fijar la hora.
  const rawNow = env.NODE_ENV === "production" ? undefined : env.FINANZAS_TEST_NOW?.trim();
  let testNow: string | undefined;
  if (rawNow) {
    const ms = Date.parse(rawNow);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(rawNow) || Number.isNaN(ms)) {
      throw new ConfigError(
        `FINANZAS_TEST_NOW no es una fecha y hora ISO válida: "${rawNow}" (por ejemplo, 2026-11-07T07:02:00+01:00).`,
      );
    }
    testNow = new Date(ms).toISOString();
  }

  return {
    dbPath: env.FINANZAS_DB_PATH || DEFAULT_DB_PATH,
    host: env.FINANZAS_HOST || DEFAULT_HOST,
    port,
    token,
    mcpToken,
    manifestPath,
    aiProvider: aiProvider as AiProviderId,
    aiBudgetEur,
    testNow,
  };
}
