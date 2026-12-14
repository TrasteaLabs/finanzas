/**
 * Consentimiento con el banco (4c): autorizar, completar en el callback, renovar, desconectar y
 * estado. La sincronización (4d) usa `withBankLock`, `sessionFor`, `recordConnectorError` y
 * `markSyncOk`.
 *
 * Una autorización por banco a la vez (Redsys: una sesión nueva invalida la anterior):
 * - Una autorización está «en marcha» desde `authorize` hasta que vuelve su callback, como mucho
 *   15 min (fila sin usar en `bank_auth_requests`). Otra `authorize` con ese banco da 409. La
 *   comprobación y el alta de la fila son síncronas (`node:sqlite`), así que dos peticiones a la
 *   vez nunca pasan las dos.
 * - Las llamadas al agregador de autorizar, completar, desconectar y sincronizar van por un
 *   candado en memoria por banco (`KeyedMutex`): una sincronización lanzada mientras se completa
 *   la autorización espera a que acabe.
 *
 * Encargo 021: se puede conectar cualquier banco de la lista de Enable Banking (`listBanks`, guardada
 * un día) y dos conexiones del mismo banco (dos personas de la casa). `aspsp` es ya el identificador
 * de la conexión (`bbva`, `bbva-2`), y el banco va en `name` y `country`. Las cuentas que llegan sin
 * pareja se asocian a mano (`linkAccount`); una cuenta del libro solo puede estar asociada a una del
 * banco, para que no entren dos veces los mismos movimientos.
 *
 * R22: los logs no llevan la sesión, el `code`, el JWT ni la URL del callback; solo mensajes en
 * lenguaje llano.
 */
import { createHash, randomBytes } from "node:crypto";
import {
  type BankAspspsResponse,
  type BankAuthClient,
  type BankAuthFailure,
  type BankBalanceMismatch,
  BankCallbackQuery,
  type BankConnection,
  type BankConnectionStatus,
  type BankLinkedAccount,
  type BankStatusResponse,
  BankSyncAccountReport,
  type BankSyncRun,
  type BankUnlinkedAccount,
} from "@finanzas/schema/api";
import { z } from "zod";
import { conflict, invalid, notFound } from "../books/errors";
import { type Db, foldText, inTransaction } from "../db/db";
import type { Manifest } from "../import/manifest";
import { withDbAccounts } from "../setup/defs";
import { type Aspsp, type BankConnector, BankConnectorError, type BankSession } from "./connector";
import { KeyedMutex } from "./mutex";

/** Vida de una autorización en marcha (y de su `state`). */
export const AUTH_TTL_MS = 15 * 60 * 1000;
/** Duración del permiso si el banco no dice su máximo. */
export const DEFAULT_CONSENT_DAYS = 90;
/** Desde cuántos días antes de caducar la conexión pasa a `EXPIRING`. */
export const EXPIRING_DAYS = 15;
const DAY_MS = 86_400_000;
/** Errores de vuelta del banco que significan «el usuario no quiso». */
const CANCELLED_ERRORS = new Set(["access_denied", "cancelled", "canceled"]);
/** Margen bajo el máximo del banco al pedir el permiso. */
export const CONSENT_MARGIN_MS = 60 * 60 * 1000;
/** Cuánto se guarda la lista de bancos de un país antes de volver a pedirla. */
export const ASPSP_CACHE_MS = DAY_MS;

/** Banco que se puede conectar: id de la ruta → nombre y país en Enable Banking. */
export interface KnownAspsp {
  name: string;
  country: string;
}

/**
 * Bancos que se pueden autorizar por su identificador aunque aún no tengan conexión (la ruta de
 * antes del 021, `POST /api/bank/bbva/authorize`). El script de sandbox añade «Mock ASPSP». Desde
 * el 021 lo normal es `connect`, con cualquier banco de la lista.
 */
export const DEFAULT_ASPSPS: Readonly<Record<string, KnownAspsp>> = {
  bbva: { name: "BBVA", country: "ES" },
};

export interface BankServiceDeps {
  db: Db;
  /** `undefined` = sin configurar (falta el app id o la clave). */
  connector: BankConnector | undefined;
  redirectUrl: string;
  manifest?: Manifest | undefined;
  /** Instante actual (ISO). */
  now: () => string;
  aspsps?: Readonly<Record<string, KnownAspsp>> | undefined;
  /** `state` aleatorio. Por defecto, 32 bytes en base64url. */
  newState?: (() => string) | undefined;
  log?: ((line: string) => void) | undefined;
}

export type CallbackOutcome =
  | { ok: true; client: BankAuthClient; bankName: string }
  | { ok: false; client: BankAuthClient | null; reason: BankAuthFailure };

/** Cuenta del banco guardada en `bank_connections.accounts_json`. */
export const StoredBankAccount = z.object({
  uid: z.string().min(1),
  accountId: z.string().min(1).nullable(),
  ibanLast4: z.string().nullable(),
  name: z.string().nullable(),
  /** `identification_hash` de Enable Banking (021); no lo tienen las guardadas antes. */
  hash: z.string().min(1).nullable().optional(),
  /** Asociada a mano (021): se conserva al renovar aunque no haya IBAN. */
  manual: z.boolean().optional(),
  /** Desasociada a mano (021): no se vuelve a asociar sola por IBAN, ni al renovar. */
  unlinked: z.boolean().optional(),
});
export type StoredBankAccount = z.infer<typeof StoredBankAccount>;

interface ConnectionRow {
  aspsp: string;
  name: string;
  country: string;
  session_id: string;
  valid_until: string;
  status: "ACTIVE" | "REVOKED" | "ERROR";
  accounts_json: string;
  last_error: string | null;
  label: string | null;
}

interface AuthRequestRow {
  state: string;
  aspsp: string;
  client: BankAuthClient;
  created_at: string;
  used_at: string | null;
  bank_name: string | null;
  bank_country: string | null;
  label: string | null;
}

interface RunRow {
  id: string;
  triggered_by: BankSyncRun["trigger"];
  started_at: string;
  finished_at: string | null;
  result: BankSyncRun["result"];
  accounts_json: string;
  error: string | null;
}

const madridTime = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  hour: "2-digit",
  minute: "2-digit",
});

const parseStoredAccounts = (json: string): StoredBankAccount[] => {
  const result = z.array(StoredBankAccount).safeParse(JSON.parse(json));
  return result.success ? result.data : [];
};

/**
 * Referencia de una cuenta del banco para los clientes: no es el `uid` de Enable Banking, que se
 * queda en el servidor, sino una huella corta de él.
 */
export const accountRef = (uid: string): string =>
  createHash("sha256").update(uid).digest("hex").slice(0, 16);

/** Cuentas del libro ya asociadas a una del banco, con la conexión y la referencia de cada una. */
function linkedAccountIds(db: Db): Map<string, { aspsp: string; uid: string; bankName: string }> {
  const rows = db
    .prepare("SELECT aspsp, name, accounts_json FROM bank_connections")
    .all() as unknown as Array<{ aspsp: string; name: string; accounts_json: string }>;
  const linked = new Map<string, { aspsp: string; uid: string; bankName: string }>();
  for (const r of rows)
    for (const a of parseStoredAccounts(r.accounts_json))
      if (a.accountId !== null)
        linked.set(a.accountId, { aspsp: r.aspsp, uid: a.uid, bankName: r.name });
  return linked;
}

/** Identificador corto de una conexión a partir del nombre del banco: «Caja Rural» → `caja-rural`. */
function bankSlug(name: string): string {
  const slug = foldText(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 26)
    .replace(/-+$/, "");
  return slug === "" ? "banco" : slug;
}

/**
 * Una cuenta dada de alta (o corregida) con su IBAN después de conectar el banco (encargo 018): la
 * cuenta del banco sin asociar con esos últimos 4 dígitos pasa a ser suya. Solo si hay una: con dos
 * iguales no se adivina. Devuelve si se asoció alguna.
 */
export function linkBankAccountByIban(db: Db, accountId: string, iban: string): boolean {
  if (linkedAccountIds(db).has(accountId)) return false;
  const last4 = iban.slice(-4);
  const rows = db
    .prepare("SELECT aspsp, accounts_json FROM bank_connections")
    .all() as unknown as Array<{ aspsp: string; accounts_json: string }>;
  const candidates = rows.flatMap((r) =>
    parseStoredAccounts(r.accounts_json)
      .filter((a) => a.accountId === null && a.unlinked !== true && a.ibanLast4 === last4)
      .map((a) => ({ aspsp: r.aspsp, uid: a.uid, all: parseStoredAccounts(r.accounts_json) })),
  );
  const [only] = candidates;
  if (candidates.length !== 1 || only === undefined) return false;
  const next = only.all.map((a) => (a.uid === only.uid ? { ...a, accountId } : a));
  db.prepare("UPDATE bank_connections SET accounts_json = ? WHERE aspsp = ?").run(
    JSON.stringify(next),
    only.aspsp,
  );
  return true;
}

const parseReports = (json: string): BankSyncAccountReport[] => {
  const result = z.array(BankSyncAccountReport).safeParse(JSON.parse(json));
  return result.success ? result.data : [];
};

function toResponse(
  country: string,
  entry: { list: Aspsp[]; fetchedAt: string },
  stale: boolean,
): BankAspspsResponse {
  return {
    country,
    aspsps: entry.list.map((a) => ({
      name: a.name,
      country: a.country,
      logo: a.logo ?? null,
      maxConsentDays: a.maxConsentDays,
      beta: a.beta ?? false,
    })),
    fetchedAt: entry.fetchedAt,
    stale,
  };
}

const errorMessage = (error: unknown) =>
  error instanceof BankConnectorError ? error.message : "error inesperado";

export class BankService {
  private readonly mutex = new KeyedMutex();
  private readonly aspsps: Readonly<Record<string, KnownAspsp>>;
  private readonly newState: () => string;
  private readonly log: (line: string) => void;
  /** Lista de bancos por país, con cuándo se pidió. */
  private readonly aspspCache = new Map<string, { list: Aspsp[]; fetchedAt: string }>();

  constructor(private readonly deps: BankServiceDeps) {
    this.aspsps = deps.aspsps ?? DEFAULT_ASPSPS;
    this.newState = deps.newState ?? (() => randomBytes(32).toString("base64url"));
    this.log = deps.log ?? (() => {});
  }

  get configured(): boolean {
    return this.deps.connector !== undefined;
  }

  /** Ejecuta `task` con el candado del banco (la sincronización de 4d pasa por aquí). */
  withBankLock<T>(aspsp: string, task: () => Promise<T>): Promise<T> {
    return this.mutex.run(aspsp, task);
  }

  private connectionRow(aspsp: string): ConnectionRow | undefined {
    return this.deps.db.prepare("SELECT * FROM bank_connections WHERE aspsp = ?").get(aspsp) as
      | ConnectionRow
      | undefined;
  }

  /** El banco de una conexión: el de su fila o, si aún no la tiene, uno de los conocidos. */
  private bank(aspsp: string): KnownAspsp {
    const row = this.connectionRow(aspsp);
    if (row) return { name: row.name, country: row.country };
    const bank = Object.hasOwn(this.aspsps, aspsp) ? this.aspsps[aspsp] : undefined;
    if (!bank) throw notFound(`No hay ninguna conexión «${aspsp}».`);
    return bank;
  }

  /** El conector, o 400 «sin configurar» si falta el app id o la clave (lo usa también 4d). */
  connector(): BankConnector {
    const { connector } = this.deps;
    if (!connector) {
      throw invalid(
        "El servidor no tiene configurado Enable Banking (ENABLE_BANKING_APP_ID y la clave).",
      );
    }
    return connector;
  }

  /**
   * `GET /api/bank/aspsps`: los bancos de un país, ordenados por nombre. Se piden a Enable Banking
   * como mucho una vez al día; si no contesta, vale la lista guardada (`stale`). Sin ninguna, el
   * error del conector.
   */
  async listBanks(country: string): Promise<BankAspspsResponse> {
    const connector = this.connector();
    const nowIso = this.deps.now();
    const cached = this.aspspCache.get(country);
    if (cached && Date.parse(nowIso) - Date.parse(cached.fetchedAt) < ASPSP_CACHE_MS) {
      return toResponse(country, cached, false);
    }
    let list: Aspsp[];
    try {
      list = await connector.listAspsps(country);
    } catch (error) {
      if (cached) {
        this.log(`lista de bancos de ${country}: se usa la guardada (${errorMessage(error)})`);
        return toResponse(country, cached, true);
      }
      throw error;
    }
    const fresh = {
      list: list
        .filter((a) => a.country === country)
        .sort((a, b) => a.name.localeCompare(b.name, "es")),
      fetchedAt: nowIso,
    };
    this.aspspCache.set(country, fresh);
    return toResponse(country, fresh, false);
  }

  /**
   * Autorización en marcha con esa conexión, o con su banco si se pasa (creada hace menos de
   * 15 min y sin usar).
   */
  private pendingSince(aspsp: string, nowIso: string, bank?: KnownAspsp): string | null {
    const since = new Date(Date.parse(nowIso) - AUTH_TTL_MS).toISOString();
    const row = this.deps.db
      .prepare(
        `SELECT created_at FROM bank_auth_requests
         WHERE (aspsp = ? OR (bank_name = ? AND bank_country = ?))
           AND used_at IS NULL AND created_at > ?
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(aspsp, bank?.name ?? null, bank?.country ?? null, since) as
      | { created_at: string }
      | undefined;
    return row?.created_at ?? null;
  }

  /** `POST /api/bank/:aspsp/authorize`: renovar (o conectar un banco conocido); 409 si ya hay una. */
  async authorize(aspsp: string, client: BankAuthClient): Promise<{ url: string }> {
    const bank = this.bank(aspsp);
    this.connector();
    return this.startAuthorization(aspsp, bank, this.connectionRow(aspsp)?.label ?? null, client);
  }

  /**
   * `POST /api/bank/connect` (021): una conexión nueva con un banco de la lista, aunque ya haya
   * otra del mismo banco (la de otra persona). Nunca toca las conexiones que ya hay.
   */
  async connect(input: {
    name: string;
    country: string;
    label?: string | undefined;
    client: BankAuthClient;
  }): Promise<{ url: string }> {
    const { aspsps } = await this.listBanks(input.country);
    const found = aspsps.find((a) => a.name === input.name);
    if (!found) {
      throw notFound(`«${input.name}» no está en la lista de bancos de Enable Banking.`);
    }
    const bank = { name: found.name, country: found.country };
    // Sin `await` desde aquí hasta apuntar la autorización: dos peticiones a la vez no pueden
    // llevarse el mismo identificador.
    return this.startAuthorization(
      this.newConnectionId(bank.name),
      bank,
      input.label ?? null,
      input.client,
    );
  }

  /** `bbva`, o `bbva-2`, `bbva-3`… si ya hay una conexión o una autorización en marcha con ese. */
  private newConnectionId(bankName: string): string {
    const base = bankSlug(bankName);
    const nowMs = Date.parse(this.deps.now());
    const since = new Date(nowMs - AUTH_TTL_MS).toISOString();
    const justUsed = new Date(nowMs - 2 * 60 * 1000).toISOString();
    // También las usadas hace poco: entre usar la vuelta del banco y guardar la conexión hay una
    // espera a Enable Banking, y otra alta del mismo banco no puede llevarse ese identificador.
    const taken = new Set([
      ...(
        this.deps.db.prepare("SELECT aspsp FROM bank_connections").all() as Array<{
          aspsp: string;
        }>
      ).map((r) => r.aspsp),
      ...(
        this.deps.db
          .prepare(
            `SELECT aspsp FROM bank_auth_requests
             WHERE created_at > ? AND (used_at IS NULL OR used_at > ?)`,
          )
          .all(since, justUsed) as Array<{ aspsp: string }>
      ).map((r) => r.aspsp),
    ]);
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }

  private async startAuthorization(
    aspsp: string,
    bank: KnownAspsp,
    label: string | null,
    client: BankAuthClient,
  ): Promise<{ url: string }> {
    const connector = this.connector();
    const { db } = this.deps;
    const nowIso = this.deps.now();
    // Comprobar y apuntar sin `await` entre medias: es lo que hace de candado entre peticiones.
    // Una a la vez por banco, también entre conexiones distintas del mismo banco.
    const pending = this.pendingSince(aspsp, nowIso, bank);
    if (pending !== null) {
      throw conflict(
        `Ya hay una autorización en marcha con ${bank.name} desde las ${madridTime.format(new Date(pending))}. Termínala o espera 15 minutos.`,
      );
    }
    const state = this.newState();
    db.prepare(
      `INSERT INTO bank_auth_requests
         (state, aspsp, client, created_at, bank_name, bank_country, label)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(state, aspsp, client, nowIso, bank.name, bank.country, label);
    try {
      return await this.mutex.run(aspsp, async () => {
        const offered = await this.listBanks(bank.country);
        const found = offered.aspsps.find((a) => a.name === bank.name);
        if (!found) {
          throw new BankConnectorError(
            `${bank.name} no está disponible en Enable Banking.`,
            "BANK",
          );
        }
        const days = found.maxConsentDays ?? DEFAULT_CONSENT_DAYS;
        // El banco cuenta el máximo desde que recibe la petición: pedirlo justo da 422.
        const validUntil = new Date(
          Date.parse(nowIso) + days * DAY_MS - CONSENT_MARGIN_MS,
        ).toISOString();
        return connector.startAuth({
          aspsp: { name: bank.name, country: bank.country },
          state,
          redirectUrl: this.deps.redirectUrl,
          validUntil,
        });
      });
    } catch (error) {
      db.prepare("DELETE FROM bank_auth_requests WHERE state = ?").run(state);
      throw error;
    }
  }

  /** `GET /enable-banking/callback`: completa la sesión y la guarda (sustituye a la vieja). */
  async handleCallback(rawQuery: Record<string, string>): Promise<CallbackOutcome> {
    const { db } = this.deps;
    const parsed = BankCallbackQuery.safeParse(rawQuery);
    const state = typeof rawQuery.state === "string" ? rawQuery.state : "";
    const row = db.prepare("SELECT * FROM bank_auth_requests WHERE state = ?").get(state) as
      | AuthRequestRow
      | undefined;
    if (!row || row.used_at !== null) {
      return { ok: false, client: row?.client ?? null, reason: "STATE_INVALID" };
    }
    const nowIso = this.deps.now();
    if (Date.parse(nowIso) - Date.parse(row.created_at) >= AUTH_TTL_MS) {
      return { ok: false, client: row.client, reason: "STATE_EXPIRED" };
    }
    const claimed = db
      .prepare("UPDATE bank_auth_requests SET used_at = ? WHERE state = ? AND used_at IS NULL")
      .run(nowIso, state);
    // Una vuelta mal formada con un `state` vivo también lo gasta: no se puede reintentar.
    if (claimed.changes !== 1 || !parsed.success) {
      return { ok: false, client: row.client, reason: "STATE_INVALID" };
    }

    const { code, error } = parsed.data;
    if (code === undefined) {
      // OAuth: `access_denied` = el usuario dijo que no; lo demás (`server_error`…) es un fallo
      // del banco o de Enable Banking. Solo se anota el código, saneado.
      const errorCode = (error ?? "").replace(/[^a-z_]/gi, "").slice(0, 40);
      this.log(`el banco no autorizó con ${row.aspsp}: ${errorCode || "sin código"}`);
      return {
        ok: false,
        client: row.client,
        reason: CANCELLED_ERRORS.has(errorCode) ? "CANCELLED" : "BANK_ERROR",
      };
    }
    const connector = this.deps.connector;
    const existing = this.connectionRow(row.aspsp);
    const bank: KnownAspsp | undefined = existing
      ? { name: existing.name, country: existing.country }
      : row.bank_name !== null && row.bank_country !== null
        ? { name: row.bank_name, country: row.bank_country }
        : Object.hasOwn(this.aspsps, row.aspsp)
          ? this.aspsps[row.aspsp]
          : undefined;
    if (!connector || !bank) return { ok: false, client: row.client, reason: "NOT_CONFIGURED" };

    try {
      await this.mutex.run(row.aspsp, async () => {
        const session = await connector.completeAuth(code);
        let old: string | null;
        try {
          old = this.saveSession(row.aspsp, bank, session, row.label);
        } catch (error) {
          // Sin guardar, la sesión nueva no la usaría nadie: se borra en Enable Banking.
          await connector.deleteSession(session.sessionId).catch(() => undefined);
          throw error;
        }
        if (old !== null && old !== session.sessionId) {
          try {
            await connector.deleteSession(old);
          } catch (error) {
            this.log(
              `no se pudo borrar la sesión anterior con ${bank.name}: ${errorMessage(error)}`,
            );
          }
        }
      });
    } catch (error) {
      this.log(`no se pudo completar la autorización con ${bank.name}: ${errorMessage(error)}`);
      return { ok: false, client: row.client, reason: "BANK_ERROR" };
    }
    return { ok: true, client: row.client, bankName: bank.name };
  }

  /**
   * Guarda la sesión nueva en una transacción y devuelve la anterior (o `null`). Cada cuenta del
   * banco conserva la asociación que tenía en esta misma conexión (por `uid` o por su huella); si
   * no, se asocia por IBAN, salvo que esa cuenta del libro ya esté asociada en otra conexión (la
   * cuenta compartida que también trae el banco de la otra persona).
   */
  private saveSession(
    aspsp: string,
    bank: KnownAspsp,
    session: BankSession,
    label: string | null,
  ): string | null {
    const { db } = this.deps;
    const nowIso = this.deps.now();
    const byIban = new Map(
      (withDbAccounts(db, this.deps.manifest)?.accounts ?? [])
        .filter((a) => a.iban !== undefined)
        .map((a) => [a.iban as string, a.id]),
    );
    return inTransaction(db, () => {
      const previous = this.connectionRow(aspsp);
      const before = previous ? parseStoredAccounts(previous.accounts_json) : [];
      const elsewhere = new Set(
        [...linkedAccountIds(db)].filter(([, l]) => l.aspsp !== aspsp).map(([id]) => id),
      );
      const used = new Set<string>();
      const accounts: StoredBankAccount[] = session.accounts.map((a) => {
        const hash = a.identificationHash ?? null;
        const kept = before.find(
          (b) => b.accountId !== null && (b.uid === a.uid || (hash !== null && b.hash === hash)),
        );
        const unlinked = before.some(
          (b) => b.unlinked === true && (b.uid === a.uid || (hash !== null && b.hash === hash)),
        );
        let accountId: string | null = null;
        let manual = false;
        if (unlinked) {
          // Desasociada a mano: se queda así aunque su IBAN coincida con una cuenta del libro.
        } else if (kept?.accountId && !elsewhere.has(kept.accountId) && !used.has(kept.accountId)) {
          accountId = kept.accountId;
          manual = kept.manual === true;
        } else if (a.iban) {
          const byThisIban = byIban.get(a.iban) ?? null;
          if (byThisIban !== null && !elsewhere.has(byThisIban) && !used.has(byThisIban))
            accountId = byThisIban;
        }
        if (accountId !== null) used.add(accountId);
        return {
          uid: a.uid,
          accountId,
          ibanLast4: a.iban && /^[A-Z0-9]{4}$/.test(a.iban.slice(-4)) ? a.iban.slice(-4) : null,
          name: a.name,
          hash,
          ...(manual ? { manual: true } : {}),
          ...(unlinked ? { unlinked: true } : {}),
        };
      });
      db.prepare(
        `INSERT INTO bank_connections
           (aspsp, name, country, session_id, valid_until, status, accounts_json, last_error,
            created_at, updated_at, label)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?, NULL, ?, ?, ?)
         ON CONFLICT(aspsp) DO UPDATE SET
           name = excluded.name, country = excluded.country, session_id = excluded.session_id,
           valid_until = excluded.valid_until, status = 'ACTIVE',
           accounts_json = excluded.accounts_json, last_error = NULL,
           updated_at = excluded.updated_at,
           label = COALESCE(excluded.label, bank_connections.label)`,
      ).run(
        aspsp,
        bank.name,
        bank.country,
        session.sessionId,
        new Date(session.validUntil).toISOString(),
        JSON.stringify(accounts),
        nowIso,
        nowIso,
        label,
      );
      return previous?.session_id ?? null;
    });
  }

  /**
   * `POST /api/bank/:aspsp/accounts/:ref/link` (021): asocia una cuenta del banco a una del libro
   * (del manifiesto o dada de alta desde la app), o la desasocia con `null`. Una cuenta del libro
   * solo puede estar asociada a una del banco: si no, sus movimientos entrarían dos veces.
   */
  linkAccount(aspsp: string, ref: string, accountId: string | null): void {
    const { db } = this.deps;
    inTransaction(db, () => {
      const row = this.connectionRow(aspsp);
      if (!row) throw notFound(`No hay ninguna conexión «${aspsp}».`);
      const stored = parseStoredAccounts(row.accounts_json);
      const target = stored.find((a) => accountRef(a.uid) === ref);
      if (!target) throw notFound(`${row.name} no tiene esa cuenta.`);
      if (accountId !== null) {
        const def = withDbAccounts(db, this.deps.manifest)?.accounts.find(
          (a) => a.id === accountId,
        );
        if (!def) throw notFound("Esa cuenta no existe o está archivada.");
        const other = linkedAccountIds(db).get(accountId);
        if (other && !(other.aspsp === aspsp && other.uid === target.uid)) {
          throw conflict(
            `«${def.name}» ya está asociada a otra cuenta de ${other.bankName}. Desasóciala primero.`,
          );
        }
      }
      const next = stored.map((a) =>
        a.uid === target.uid
          ? accountId === null
            ? { ...a, accountId, manual: false, unlinked: true }
            : { ...a, accountId, manual: true, unlinked: false }
          : a,
      );
      db.prepare(
        "UPDATE bank_connections SET accounts_json = ?, updated_at = ? WHERE aspsp = ?",
      ).run(JSON.stringify(next), this.deps.now(), aspsp);
    });
  }

  /** `DELETE /api/bank/:aspsp`: borra la sesión en Enable Banking y en la base. */
  async disconnect(aspsp: string): Promise<void> {
    const bank = this.bank(aspsp);
    const { db } = this.deps;
    await this.mutex.run(aspsp, async () => {
      const row = db
        .prepare("SELECT session_id FROM bank_connections WHERE aspsp = ?")
        .get(aspsp) as { session_id: string } | undefined;
      if (!row) throw notFound(`No hay conexión con ${bank.name}.`);
      // Sin configurar no se puede llamar a Enable Banking: se borra solo aquí (la sesión caduca
      // sola allí). Si el banco ya no la reconoce, no hay nada que borrar allí. Cualquier otro
      // fallo (red, banco) se devuelve y la conexión se queda, para no creer que se ha revocado.
      if (this.deps.connector) {
        try {
          await this.deps.connector.deleteSession(row.session_id);
        } catch (error) {
          if (!(error instanceof BankConnectorError && error.kind.startsWith("SESSION_"))) {
            throw error;
          }
        }
      }
      inTransaction(db, () => {
        db.prepare("DELETE FROM bank_connections WHERE aspsp = ?").run(aspsp);
        // Una autorización en vuelo ya no debe volver a conectar.
        db.prepare(
          "UPDATE bank_auth_requests SET used_at = ? WHERE aspsp = ? AND used_at IS NULL",
        ).run(this.deps.now(), aspsp);
      });
    });
  }

  /** Sesión y cuentas de un banco para sincronizar (4d); `null` si no hay conexión. */
  sessionFor(aspsp: string): { sessionId: string; accounts: StoredBankAccount[] } | null {
    const row = this.deps.db
      .prepare("SELECT session_id, accounts_json FROM bank_connections WHERE aspsp = ?")
      .get(aspsp) as { session_id: string; accounts_json: string } | undefined;
    return row
      ? { sessionId: row.session_id, accounts: parseStoredAccounts(row.accounts_json) }
      : null;
  }

  /**
   * Error del agregador al usar la sesión: revocada → `REVOKED`; caducada → `valid_until` pasa a
   * ahora (se ve `EXPIRED`); otro → `ERROR`. Siempre con el mensaje en `last_error`.
   */
  recordConnectorError(aspsp: string, error: BankConnectorError): void {
    const nowIso = this.deps.now();
    const { db } = this.deps;
    if (error.kind === "SESSION_REVOKED") {
      db.prepare(
        "UPDATE bank_connections SET status = 'REVOKED', last_error = ?, updated_at = ? WHERE aspsp = ?",
      ).run(error.message, nowIso, aspsp);
    } else if (error.kind === "SESSION_EXPIRED") {
      db.prepare(
        `UPDATE bank_connections SET last_error = ?, updated_at = ?,
           valid_until = MIN(valid_until, ?) WHERE aspsp = ?`,
      ).run(error.message, nowIso, nowIso, aspsp);
    } else {
      db.prepare(
        "UPDATE bank_connections SET status = 'ERROR', last_error = ?, updated_at = ? WHERE aspsp = ?",
      ).run(error.message, nowIso, aspsp);
    }
  }

  /** Sincronización buena: la conexión vuelve a `ACTIVE` y se borra el error. */
  markSyncOk(aspsp: string): void {
    this.deps.db
      .prepare(
        "UPDATE bank_connections SET status = 'ACTIVE', last_error = NULL, updated_at = ? WHERE aspsp = ?",
      )
      .run(this.deps.now(), aspsp);
  }

  /** `GET /api/bank/status`. */
  status(): BankStatusResponse {
    const { db } = this.deps;
    const nowIso = this.deps.now();
    const nowMs = Date.parse(nowIso);
    const accountNames = this.accountNames();
    const rows = db
      .prepare("SELECT * FROM bank_connections ORDER BY aspsp")
      .all() as unknown as ConnectionRow[];
    const runs = (
      db
        .prepare("SELECT * FROM bank_sync_runs ORDER BY started_at DESC, id DESC LIMIT 200")
        .all() as unknown as RunRow[]
    ).map((r) => ({ row: r, accounts: parseReports(r.accounts_json) }));

    const connections: BankConnection[] = [];
    for (const row of rows) {
      const stored = parseStoredAccounts(row.accounts_json);
      const linkedIds = new Set(stored.flatMap((a) => (a.accountId ? [a.accountId] : [])));
      const lastRun = runs.find(
        (r) =>
          r.row.finished_at !== null &&
          (r.accounts.length === 0 || r.accounts.some((a) => linkedIds.has(a.accountId))),
      );
      const daysLeft = Math.floor((Date.parse(row.valid_until) - nowMs) / DAY_MS);
      let status: BankConnectionStatus;
      if (!this.configured) status = "NOT_CONFIGURED";
      // Lo más urgente primero: revocada, caducada, a punto de caducar, error.
      else if (row.status === "REVOKED") status = "REVOKED";
      else if (daysLeft < 0) status = "EXPIRED";
      else if (daysLeft <= EXPIRING_DAYS) status = "EXPIRING";
      else status = row.status;
      const accounts: BankLinkedAccount[] = [];
      const unlinkedAccounts: BankUnlinkedAccount[] = [];
      for (const a of stored) {
        const ref = accountRef(a.uid);
        if (a.accountId) {
          accounts.push({
            ref,
            accountId: a.accountId,
            name: accountNames.get(a.accountId) ?? a.accountId,
            ibanLast4: a.ibanLast4,
          });
        } else {
          unlinkedAccounts.push({ ref, name: a.name || null, ibanLast4: a.ibanLast4 });
        }
      }
      connections.push({
        aspsp: row.aspsp,
        name: row.name,
        country: row.country,
        label: row.label,
        status,
        validUntil: new Date(row.valid_until).toISOString(),
        daysLeft,
        lastSyncAt: lastRun?.row.finished_at ?? null,
        lastSyncOk: lastRun ? lastRun.row.result === "OK" : null,
        lastError: row.last_error,
        authorizingSince: this.pendingSince(row.aspsp, nowIso),
        accounts,
        unlinkedAccounts,
      });
    }
    // Autorizaciones en marcha de un banco que aún no tiene conexión (021).
    const since = new Date(nowMs - AUTH_TTL_MS).toISOString();
    const authorizing = (
      db
        .prepare(
          `SELECT r.aspsp, r.bank_name, r.bank_country, MAX(r.created_at) AS since
           FROM bank_auth_requests r
           WHERE r.used_at IS NULL AND r.created_at > ?
             AND NOT EXISTS (SELECT 1 FROM bank_connections c WHERE c.aspsp = r.aspsp)
           GROUP BY r.aspsp ORDER BY since`,
        )
        .all(since) as Array<{
        aspsp: string;
        bank_name: string | null;
        bank_country: string | null;
        since: string;
      }>
    ).map((r) => {
      const known = Object.hasOwn(this.aspsps, r.aspsp) ? this.aspsps[r.aspsp] : undefined;
      return {
        name: r.bank_name ?? known?.name ?? r.aspsp,
        country: r.bank_country ?? known?.country ?? "ES",
        since: r.since,
      };
    });

    // Último cuadre comprobado de cada cuenta (aunque una ejecución posterior fallara).
    const mismatches: BankBalanceMismatch[] = [];
    const checked = new Set<string>();
    for (const { row, accounts } of runs) {
      if (row.finished_at === null) continue;
      for (const report of accounts) {
        if (checked.has(report.accountId) || report.balanceCheck === null) continue;
        checked.add(report.accountId);
        const { date, bankBalanceCents, ledgerBalanceCents } = report.balanceCheck;
        if (bankBalanceCents !== ledgerBalanceCents) {
          mismatches.push({
            accountId: report.accountId,
            accountName: accountNames.get(report.accountId) ?? report.accountId,
            date,
            bankBalanceCents,
            ledgerBalanceCents,
            checkedAt: row.finished_at,
          });
        }
      }
    }

    return {
      configured: this.configured,
      connections,
      authorizing,
      mismatches,
      recentRuns: runs.slice(0, 14).map(({ row, accounts }) => ({
        id: row.id,
        trigger: row.triggered_by,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        result: row.result,
        accounts,
        error: row.error,
      })),
    };
  }

  private accountNames(): Map<string, string> {
    const names = new Map(
      (
        this.deps.db.prepare("SELECT id, name FROM accounts").all() as Array<{
          id: string;
          name: string;
        }>
      ).map((a) => [a.id, a.name]),
    );
    for (const a of withDbAccounts(this.deps.db, this.deps.manifest)?.accounts ?? [])
      if (!names.has(a.id)) names.set(a.id, a.name);
    return names;
  }
}
