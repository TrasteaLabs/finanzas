/**
 * `EnableBankingConnector`: cliente de la API de Enable Banking (`https://api.enablebanking.com`,
 * la misma para sandbox y producción). `fetch` y reloj inyectados para los tests.
 *
 * R22: no escribe nada en logs. Los errores (`BankConnectorError`) llevan un mensaje en lenguaje
 * llano, sin URL, sin `session_id`, sin `code` ni el texto que devuelva la API.
 */
import type { KeyObject } from "node:crypto";
import type { Cents } from "@finanzas/schema";
import {
  type Aspsp,
  type BankAccountRef,
  type BankBalance,
  type BankConnector,
  BankConnectorError,
  type BankSession,
  type BankSessionStatus,
  type PsuContext,
  type StartAuthInput,
  type StartAuthResult,
} from "./connector";
import { jwtProvider } from "./jwt";

export const ENABLE_BANKING_API = "https://api.enablebanking.com";
/** Tope de páginas por consulta de movimientos (protege de un `continuation_key` que no acaba). */
export const MAX_PAGES = 500;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export interface EnableBankingDeps {
  appId: string;
  privateKey: KeyObject;
  fetch?: FetchLike | undefined;
  /** Instante actual en ms. Por defecto, `Date.now`. */
  nowMs?: (() => number) | undefined;
  baseUrl?: string | undefined;
}

type Json = Record<string, unknown>;

const SECONDS_PER_DAY = 86_400;

/** Error de la API → mensaje en lenguaje llano y tipo. Nunca se copia el texto de la API. */
function translateError(status: number, code: string | undefined): BankConnectorError {
  switch (code) {
    case "EXPIRED_SESSION":
      return new BankConnectorError(
        "El permiso del banco ha caducado: hay que renovarlo.",
        "SESSION_EXPIRED",
      );
    case "REVOKED_SESSION":
    case "CLOSED_SESSION":
    case "SESSION_DOES_NOT_EXIST":
      return new BankConnectorError(
        "El banco ya no reconoce el permiso (se retiró o se cerró): hay que conectar otra vez.",
        "SESSION_REVOKED",
      );
    case "ASPSP_RATE_LIMIT_EXCEEDED":
      return new BankConnectorError(
        "El banco no deja más consultas por hoy (límite de 4 al día sin ti delante).",
        "RATE_LIMITED",
      );
    case "EXPIRED_AUTHORIZATION_CODE":
    case "WRONG_AUTHORIZATION_CODE":
    case "ALREADY_AUTHORIZED":
      return new BankConnectorError(
        "La autorización del banco ya no vale (tardó demasiado o ya se usó): empieza otra vez.",
        "BANK",
      );
    case "REDIRECT_URI_NOT_ALLOWED":
      return new BankConnectorError(
        "Enable Banking no admite la dirección de vuelta: hay que añadirla en el panel de la aplicación.",
        "BANK",
      );
    case "ASPSP_TIMEOUT":
    case "ASPSP_ERROR":
      return new BankConnectorError(
        "El banco no responde bien ahora mismo: prueba más tarde.",
        "BANK",
      );
  }
  if (status === 401 || status === 403) {
    return new BankConnectorError(
      "Enable Banking rechaza la clave de la aplicación: revisa el id y el fichero .pem.",
      "BANK",
    );
  }
  if (status === 429) {
    return new BankConnectorError(
      "Demasiadas consultas a Enable Banking: prueba más tarde.",
      "RATE_LIMITED",
    );
  }
  const detail = code ? ` (${code})` : "";
  return new BankConnectorError(`Enable Banking devolvió un error ${status}${detail}.`, "BANK");
}

/** Importe en texto ("12.30", "-0.01") → céntimos, sin pasar por `float`. */
export function amountToCents(text: string): Cents | null {
  const match = /^([+-]?)(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const [, sign, units, decimals = ""] = match;
  const cents = Number(units) * 100 + Number(decimals.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return (sign === "-" && cents !== 0 ? -cents : cents) as Cents;
}

/** Orden de preferencia de los tipos de saldo (contable al cierre primero). */
const BALANCE_PREFERENCE = ["CLBD", "ITBD", "XPCD", "CLAV", "ITAV", "OPBD", "OPAV"];

const asString = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const asObject = (value: unknown): Json | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;

function normalizeIban(value: unknown): string | null {
  const iban = asString(value);
  return iban ? iban.replace(/\s+/g, "").toUpperCase() : null;
}

function toAccountRef(raw: unknown): BankAccountRef | null {
  const account = asObject(raw);
  const uid = asString(account?.uid);
  if (!account || !uid) return null;
  return {
    uid,
    iban: normalizeIban(asObject(account.account_id)?.iban),
    name: asString(account.name) ?? asString(account.details) ?? asString(account.product),
    currency: asString(account.currency) ?? "EUR",
    identificationHash: asString(account.identification_hash),
  };
}

function toSessionStatus(value: unknown): BankSessionStatus {
  if (value === "AUTHORIZED" || value === "EXPIRED" || value === "REVOKED") return value;
  // Cerrada por la aplicación (al desconectar o renovar): ya no vale, como revocada.
  if (value === "CLOSED") return "REVOKED";
  return "INVALID";
}

export class EnableBankingConnector implements BankConnector {
  private readonly fetch: FetchLike;
  private readonly baseUrl: string;
  private readonly jwt: () => string;
  private readonly nowMs: () => number;

  constructor(deps: EnableBankingDeps) {
    this.fetch = deps.fetch ?? ((url, init) => globalThis.fetch(url, init));
    this.baseUrl = deps.baseUrl ?? ENABLE_BANKING_API;
    this.nowMs = deps.nowMs ?? Date.now;
    this.jwt = jwtProvider(deps.appId, deps.privateKey, this.nowMs);
  }

  private async request(
    method: string,
    path: string,
    options: { query?: Record<string, string>; body?: unknown; psu?: PsuContext | undefined } = {},
  ): Promise<Json> {
    const url = new URL(path, this.baseUrl);
    for (const [key, value] of Object.entries(options.query ?? {}))
      url.searchParams.set(key, value);
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.jwt()}`,
      accept: "application/json",
    };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (options.psu) {
      headers["Psu-Ip-Address"] = options.psu.ipAddress;
      headers["Psu-User-Agent"] = options.psu.userAgent;
    }
    let response: Response;
    try {
      response = await this.fetch(url.toString(), {
        method,
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    } catch {
      throw new BankConnectorError(
        "No se pudo contactar con Enable Banking (sin red o caído).",
        "NETWORK",
      );
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      throw translateError(response.status, asString(asObject(body)?.error) ?? undefined);
    }
    const json = asObject(body);
    if (!json) {
      throw new BankConnectorError(
        "Enable Banking devolvió una respuesta que no se entiende.",
        "BANK",
      );
    }
    return json;
  }

  async listAspsps(country: string): Promise<Aspsp[]> {
    const body = await this.request("GET", "/aspsps", { query: { country } });
    const list = Array.isArray(body.aspsps) ? body.aspsps : [];
    const result: Aspsp[] = [];
    for (const raw of list) {
      const aspsp = asObject(raw);
      const name = asString(aspsp?.name);
      const aspspCountry = asString(aspsp?.country);
      if (!aspsp || !name || !aspspCountry) continue;
      const seconds = aspsp.maximum_consent_validity;
      const logo = asString(aspsp.logo);
      const days =
        typeof seconds === "number" && seconds > 0 ? Math.floor(seconds / SECONDS_PER_DAY) : 0;
      result.push({
        name,
        country: aspspCountry,
        maxConsentDays: days > 0 ? days : null,
        logo: logo?.startsWith("https://") ? logo : null,
        beta: aspsp.beta === true,
      });
    }
    return result;
  }

  async startAuth(input: StartAuthInput): Promise<StartAuthResult> {
    const body = await this.request("POST", "/auth", {
      body: {
        access: { valid_until: input.validUntil },
        aspsp: { name: input.aspsp.name, country: input.aspsp.country },
        state: input.state,
        redirect_url: input.redirectUrl,
        psu_type: "personal",
      },
    });
    const url = asString(body.url);
    if (!url?.startsWith("https://")) {
      throw new BankConnectorError("Enable Banking no devolvió la dirección del banco.", "BANK");
    }
    return { url };
  }

  async completeAuth(code: string): Promise<BankSession> {
    const body = await this.request("POST", "/sessions", { body: { code } });
    const sessionId = asString(body.session_id);
    const validUntil = asString(asObject(body.access)?.valid_until);
    if (!sessionId || !validUntil || Number.isNaN(Date.parse(validUntil))) {
      throw new BankConnectorError("Enable Banking no devolvió la sesión del banco.", "BANK");
    }
    const accounts = (Array.isArray(body.accounts) ? body.accounts : [])
      .map(toAccountRef)
      .filter((a): a is BankAccountRef => a !== null);
    return {
      sessionId,
      status: "AUTHORIZED",
      validUntil: new Date(validUntil).toISOString(),
      accounts,
    };
  }

  async getSession(sessionId: string): Promise<BankSession> {
    const body = await this.request("GET", `/sessions/${encodeURIComponent(sessionId)}`);
    const validUntil = asString(asObject(body.access)?.valid_until);
    const uids = (Array.isArray(body.accounts) ? body.accounts : []).filter(
      (uid): uid is string => typeof uid === "string" && uid !== "",
    );
    const status = toSessionStatus(body.status);
    const accounts: BankAccountRef[] = [];
    // Solo una sesión autorizada deja leer las cuentas (una cerrada da 401 CLOSED_SESSION).
    for (const uid of status === "AUTHORIZED" ? uids : []) {
      const details = toAccountRef({
        ...(await this.request("GET", `/accounts/${encodeURIComponent(uid)}/details`)),
        uid,
      });
      if (details) accounts.push(details);
    }
    return {
      sessionId,
      status,
      validUntil: validUntil ? new Date(validUntil).toISOString() : new Date(0).toISOString(),
      accounts,
    };
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.request("DELETE", `/sessions/${encodeURIComponent(sessionId)}`);
  }

  async fetchTransactions(
    accountUid: string,
    dateFrom: string,
    psu?: PsuContext,
  ): Promise<unknown> {
    const path = `/accounts/${encodeURIComponent(accountUid)}/transactions`;
    const transactions: unknown[] = [];
    const seenKeys = new Set<string>();
    let continuationKey: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query: Record<string, string> = { date_from: dateFrom };
      if (continuationKey) query.continuation_key = continuationKey;
      const body = await this.request("GET", path, { query, psu });
      if (Array.isArray(body.transactions)) transactions.push(...body.transactions);
      continuationKey = asString(body.continuation_key);
      if (!continuationKey) return { transactions };
      if (seenKeys.has(continuationKey)) {
        throw new BankConnectorError("El banco repite la misma página de movimientos.", "BANK");
      }
      seenKeys.add(continuationKey);
    }
    throw new BankConnectorError(
      `El banco devolvió más de ${MAX_PAGES} páginas de movimientos.`,
      "BANK",
    );
  }

  async fetchBalance(accountUid: string, psu?: PsuContext): Promise<BankBalance | null> {
    const body = await this.request("GET", `/accounts/${encodeURIComponent(accountUid)}/balances`, {
      psu,
    });
    const candidates: BankBalance[] = [];
    for (const raw of Array.isArray(body.balances) ? body.balances : []) {
      const balance = asObject(raw);
      const amount = asObject(balance?.balance_amount);
      const type = asString(balance?.balance_type);
      if (!balance || !amount || !type) continue;
      if ((asString(amount.currency) ?? "EUR") !== "EUR") continue;
      const cents = amountToCents(asString(amount.amount) ?? "");
      // Sin fecha (la sandbox no la da), el saldo es el de hoy.
      const date =
        asString(balance.reference_date) ??
        asString(balance.last_change_date_time)?.slice(0, 10) ??
        new Date(this.nowMs()).toISOString().slice(0, 10);
      if (cents === null || date === null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      candidates.push({ amountCents: cents, date, type });
    }
    const rank = (type: string) => {
      const index = BALANCE_PREFERENCE.indexOf(type);
      return index === -1 ? BALANCE_PREFERENCE.length : index;
    };
    candidates.sort((a, b) => rank(a.type) - rank(b.type));
    return candidates[0] ?? null;
  }
}
