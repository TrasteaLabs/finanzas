/**
 * Interfaz de un agregador bancario PSD2 (fase 4). La implementa `EnableBankingConnector` (4c);
 * los tests usan una falsa. Aquí no hay E/S: solo los tipos.
 *
 * Reglas para quien la implemente:
 * - Nunca escribe en logs el JWT, el `sessionId`, el `code` de la redirección ni la URL completa
 *   del callback (R22).
 * - Los errores se lanzan como `BankConnectorError`, con el mensaje en lenguaje llano.
 * - Importes en céntimos enteros, sin pasar por `number` con decimales (el banco los da en texto).
 */
import type { Cents } from "@finanzas/schema";

/** Un banco que ofrece el agregador. */
export interface Aspsp {
  /** Nombre exacto en el agregador, p. ej. "BBVA". */
  name: string;
  /** País ISO 3166-1, p. ej. "ES". */
  country: string;
  /** Duración máxima del permiso que admite el banco, en días (BBVA: 180). */
  maxConsentDays: number | null;
  /** Logotipo (https), si lo da. */
  logo?: string | null;
  /** Enable Banking lo marca como beta. */
  beta?: boolean;
}

export interface StartAuthInput {
  aspsp: Pick<Aspsp, "name" | "country">;
  /** `state` aleatorio de un solo uso que vuelve en el callback. */
  state: string;
  /** URL de `GET /enable-banking/callback` registrada en el panel. */
  redirectUrl: string;
  /** Hasta cuándo se pide el permiso (ISO 8601). */
  validUntil: string;
}

export interface StartAuthResult {
  /** URL del banco que abre el usuario (Custom Tabs o pestaña nueva). */
  url: string;
}

/** Cuenta que el banco deja leer en una sesión. */
export interface BankAccountRef {
  /** Identificador de la cuenta en el agregador (para movimientos y saldo). */
  uid: string;
  /** IBAN sin espacios y en mayúsculas, si el banco lo da. */
  iban: string | null;
  name: string | null;
  currency: string;
  /**
   * Huella de la cuenta que da Enable Banking (`identification_hash`): la misma en sesiones
   * distintas, para conservar una asociación hecha a mano al renovar (021).
   */
  identificationHash?: string | null;
}

/** Estado de la sesión según el agregador. */
export type BankSessionStatus = "AUTHORIZED" | "EXPIRED" | "REVOKED" | "INVALID";

export interface BankSession {
  sessionId: string;
  status: BankSessionStatus;
  /** Hasta cuándo vale el permiso (ISO 8601). */
  validUntil: string;
  accounts: BankAccountRef[];
}

/** Datos del usuario presente («Sincronizar ahora»): cabeceras `Psu-Ip-Address` y `Psu-User-Agent`. */
export interface PsuContext {
  ipAddress: string;
  userAgent: string;
}

/** Saldo de una cuenta según el banco. */
export interface BankBalance {
  amountCents: Cents;
  /** Día al que se refiere (YYYY-MM-DD). */
  date: string;
  /** Tipo de saldo del banco (p. ej. `CLBD`, `ITAV`). */
  type: string;
}

export interface BankConnector {
  /** Bancos disponibles en un país. */
  listAspsps(country: string): Promise<Aspsp[]>;
  /** Empieza la autorización y devuelve la URL del banco. */
  startAuth(input: StartAuthInput): Promise<StartAuthResult>;
  /** Cambia el `code` de la redirección por una sesión. */
  completeAuth(code: string): Promise<BankSession>;
  getSession(sessionId: string): Promise<BankSession>;
  /** Borra la sesión en el agregador (al desconectar o al renovar, la vieja). */
  deleteSession(sessionId: string): Promise<void>;
  /**
   * Movimientos desde `dateFrom` (YYYY-MM-DD) con todas las páginas (`continuation_key`) ya
   * unidas: un JSON con la forma de `/accounts/{uid}/transactions` y la lista completa en
   * `transactions`. Lo valida y normaliza `normalizeTransactions` (4b), por eso es `unknown`.
   */
  fetchTransactions(accountUid: string, dateFrom: string, psu?: PsuContext): Promise<unknown>;
  /** Saldo actual, o `null` si el banco no da ninguno utilizable. */
  fetchBalance(accountUid: string, psu?: PsuContext): Promise<BankBalance | null>;
}

/** Error del agregador traducido a lenguaje llano. `kind` decide el estado de la conexión. */
export class BankConnectorError extends Error {
  constructor(
    message: string,
    readonly kind: "SESSION_EXPIRED" | "SESSION_REVOKED" | "RATE_LIMITED" | "NETWORK" | "BANK",
  ) {
    super(message);
    this.name = "BankConnectorError";
  }
}
