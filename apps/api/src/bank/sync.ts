/**
 * Sincronización con el banco (fase 4d): trae los movimientos de Enable Banking y los asienta por
 * la misma tubería que un fichero (`import/bank-movements.ts`), sin duplicados con los ficheros
 * ni entre sincronizaciones. Tras cada cuenta, cuadre de saldo con `/balances`.
 *
 * - Desde cuándo: la primera vez, 30 días antes del último movimiento de la cuenta en el libro (o
 *   90 días atrás si aún no hay ninguno); después, 7 días antes del último `booking_date` recibido
 *   (lo que el banco liquida tarde). El solape lo absorbe el emparejamiento. Nunca antes de la
 *   apertura.
 * - Cada ejecución deja una fila en `bank_sync_runs` (el registro de los 14 días). Cada cuenta va
 *   en su propia transacción: un fallo de una no para la otra (`PARTIAL`).
 * - Va por el candado del banco (`withBankLock`): espera a una autorización que se esté
 *   completando y usa la sesión que haya al entrar.
 * - «Sincronizar ahora» (`MANUAL`) manda las cabeceras de usuario presente y no se deja repetir
 *   en 10 min (429).
 * - Modo ensayo (`dryRun`): trae del banco y cuenta, sin escribir nada.
 *
 * R22: ni la sesión ni respuestas del banco en los logs; solo frases en lenguaje llano.
 */
import { randomBytes } from "node:crypto";
import { normalizeTransactions } from "@finanzas/parsers/psd2";
import { Account, type ParsedMovement } from "@finanzas/schema";
import type { BankSyncAccountReport, BankSyncRun, BankSyncTrigger } from "@finanzas/schema/api";
import { kickClassifier } from "../ai/classifier";
import { kickAlerts } from "../alerts/job";
import { NOTIFICATION_ORIGIN_SQL } from "../books/entries";
import { invalid, tooMany } from "../books/errors";
import { type Db, inTransaction } from "../db/db";
import { kickFundPrices } from "../fund/prices";
import {
  applyBankMovements,
  finishBankMovements,
  planBankMovements,
} from "../import/bank-movements";
import { ensureAccount, ensureUncategorized, ImportError } from "../import/importer";
import { computeBalances, getAccount } from "../import/ledger";
import type { Manifest, ManifestAccount } from "../import/manifest";
import { isPending, setupRow, withDbAccounts } from "../setup/defs";
import { BankConnectorError, type PsuContext } from "./connector";
import { previousDailyRun } from "./schedule";
import type { BankService, StoredBankAccount } from "./service";

/** Entre dos «Sincronizar ahora». */
export const MANUAL_COOLDOWN_MS = 10 * 60 * 1000;
/** Primera vez: días antes del último movimiento del libro. */
export const FIRST_SYNC_DAYS = 30;
/** Después: días antes del último `booking_date` recibido. */
export const OVERLAP_DAYS = 7;
/** Sin nada en el libro, y por defecto en el modo ensayo. */
export const DEFAULT_LOOKBACK_DAYS = 90;

const DAY_MS = 86_400_000;

export interface BankSyncDeps {
  db: Db;
  bank: BankService;
  manifest: Manifest | undefined;
  /** Instante actual (ISO). */
  now: () => string;
  log?: ((line: string) => void) | undefined;
  newRunId?: (() => string) | undefined;
}

/** Ensayo de una cuenta: qué haría la sincronización, sin escribir. */
export interface DryRunAccount {
  accountId: string;
  /** Desde qué día se pidió al banco. */
  dateFrom: string;
  /** Movimientos `BOOK` que trajo el banco. */
  fetched: number;
  newCount: number;
  /** Ya estaban: por un fichero o por una sincronización anterior. */
  matchedCount: number;
  ignoredCount: number;
  /** Nuevos dentro de las fechas que ya cubren los ficheros: serían duplicados o huecos. */
  unmatchedInFileRange: number;
  /**
   * Nuevos del último día de un fichero (sin que otro lo cubra entero). No cuentan como fallo:
   * el fichero pudo descargarse antes de que el banco apuntara todo lo de ese día.
   */
  unmatchedOnFileLastDay: number;
  /** Asientos de fichero desde `dateFrom` hasta hoy que no encuentran movimiento del banco. */
  fileEntriesWithoutBank: number;
  /** Movimientos del banco que no se pudieron leer (formato, estado o divisa): no entrarían. */
  unreadable: number;
  error: string | null;
}

export interface DryRunReport {
  accounts: DryRunAccount[];
}

interface ConnectionRow {
  aspsp: string;
  name: string;
  valid_until: string;
  status: "ACTIVE" | "REVOKED" | "ERROR";
}

/**
 * Avisos del normalizador que significan «este movimiento no entra» (formato, estado, divisa,
 * fecha o importe). Los pendientes, el saldo en otra divisa o la falta de referencia no pierden
 * nada.
 */
const LOST_MOVEMENT = /^Movimiento \d+: (?!saldo posterior|sin identificador)/;

const unreadableMessage = (n: number) =>
  `${n} movimiento(s) del banco no se pudieron leer (formato, estado o divisa) y no han entrado: revisa el cuadre.`;

/** Fallo de una cuenta que no viene del agregador (normalizador, manifiesto). */
class AccountSyncError extends Error {}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const madridTime = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  hour: "2-digit",
  minute: "2-digit",
});

/** Movimientos que trae la respuesta (con pendientes y de otra divisa), para contar ignorados. */
const rawCount = (json: unknown): number => {
  const list = (json as { transactions?: unknown } | null)?.transactions;
  return Array.isArray(list) ? list.length : 0;
};

export class BankSync {
  private readonly log: (line: string) => void;
  private readonly newRunId: () => string;

  constructor(private readonly deps: BankSyncDeps) {
    this.log = deps.log ?? (() => {});
    this.newRunId =
      deps.newRunId ?? (() => `bsr_${Date.parse(deps.now())}_${randomBytes(4).toString("hex")}`);
  }

  private connections(): ConnectionRow[] {
    return this.deps.db
      .prepare("SELECT aspsp, name, valid_until, status FROM bank_connections ORDER BY aspsp")
      .all() as unknown as ConnectionRow[];
  }

  /** Hay algo que sincronizar: Enable Banking configurado y alguna conexión. */
  get ready(): boolean {
    return this.deps.bank.configured && this.connections().length > 0;
  }

  /** Fin de la última ejecución buena (`OK`), o `null` si nunca. */
  lastGoodSyncAt(): string | null {
    const row = this.deps.db
      .prepare(
        "SELECT MAX(finished_at) AS at FROM bank_sync_runs WHERE result = 'OK' AND finished_at IS NOT NULL",
      )
      .get() as { at: string | null };
    return row.at;
  }

  /**
   * Al arrancar: toca si no hubo ninguna buena o si la última es anterior a las últimas 07:00
   * de Madrid que ya pasaron (el PC o Docker estaban apagados a esa hora). Con «más de 24 h»,
   * un arranque a mediodía tras una buena de la tarde anterior dejaba el día sin sincronizar.
   */
  dueAtStartup(): boolean {
    if (!this.ready) return false;
    const last = this.lastGoodSyncAt();
    return last === null || Date.parse(last) < previousDailyRun(Date.parse(this.deps.now()));
  }

  /** La cuenta, del manifiesto o dada de alta desde la app (encargo 018). */
  private manifestAccount(accountId: string): ManifestAccount | undefined {
    return withDbAccounts(this.deps.db, this.deps.manifest)?.accounts.find(
      (a) => a.id === accountId,
    );
  }

  /** Desde qué día pedir los movimientos de una cuenta (ver la cabecera). */
  dateFrom(def: ManifestAccount, today: string): string {
    const { db } = this.deps;
    const lastPsd2 = (
      db
        .prepare(
          "SELECT MAX(booking_date) AS d FROM staging_events WHERE source = 'PSD2' AND account_id = ?",
        )
        .get(def.id) as { d: string | null }
    ).d;
    let from: string;
    if (lastPsd2 !== null) from = addDays(lastPsd2, -OVERLAP_DAYS);
    else {
      const lastLedger = (
        db
          .prepare(
            `SELECT MAX(e.settled_date) AS d FROM journal_entries e
             JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
             WHERE s0.account_id = ? AND e.status <> 'DRAFT' AND NOT ${NOTIFICATION_ORIGIN_SQL}`,
          )
          .get(def.id) as { d: string | null }
      ).d;
      from =
        lastLedger !== null
          ? addDays(lastLedger, -FIRST_SYNC_DAYS)
          : addDays(today, -DEFAULT_LOOKBACK_DAYS);
    }
    if (from > today) from = today;
    return from < def.openingDate ? def.openingDate : from;
  }

  /**
   * Cuentas que se pueden sincronizar: asociadas por IBAN y presentes en el manifiesto o dadas de
   * alta desde la app. Una que espera a su primer extracto para saber su saldo de inicio, no: sin
   * él, lo que trajera el banco quedaría sobre un saldo de 0.
   */
  private linked(stored: StoredBankAccount[]): Array<{ uid: string; def: ManifestAccount }> {
    return stored.flatMap((a) => {
      const def = a.accountId === null ? undefined : this.manifestAccount(a.accountId);
      if (def === undefined || isPending(setupRow(this.deps.db, def.id))) return [];
      return [{ uid: a.uid, def }];
    });
  }

  /** Por qué no se puede usar la conexión ahora mismo (caducada o retirada), o `null`. */
  private unusable(row: ConnectionRow, nowIso: string): string | null {
    if (row.status === "REVOKED") {
      return `El permiso con ${row.name} se retiró desde el banco: vuelve a conectar.`;
    }
    if (Date.parse(row.valid_until) <= Date.parse(nowIso)) {
      return `El permiso con ${row.name} caducó el ${dmy(new Date(row.valid_until).toISOString())}: renuévalo.`;
    }
    return null;
  }

  /**
   * Una ejecución completa (todas las conexiones). `MANUAL` da 429 si la anterior manual fue hace
   * menos de 10 min; sin configurar o sin conexión, 400 sin dejar fila.
   */
  async run(trigger: BankSyncTrigger, psu?: PsuContext): Promise<BankSyncRun> {
    const { db, bank } = this.deps;
    bank.connector();
    const connections = this.connections();
    if (connections.length === 0) {
      throw invalid("No hay ninguna conexión con el banco: conecta primero.");
    }
    const startedAt = this.deps.now();
    // Comprobar y apuntar sin `await` entre medias: dos «Sincronizar ahora» a la vez dan 429.
    if (trigger === "MANUAL") {
      const last = db
        .prepare("SELECT MAX(started_at) AS at FROM bank_sync_runs WHERE triggered_by = 'MANUAL'")
        .get() as { at: string | null };
      if (last.at !== null && Date.parse(startedAt) - Date.parse(last.at) < MANUAL_COOLDOWN_MS) {
        const at = new Date(Date.parse(last.at) + MANUAL_COOLDOWN_MS);
        throw tooMany(
          `Ya se sincronizó hace menos de 10 minutos. Podrás otra vez a las ${madridTime.format(at)}.`,
        );
      }
    }
    const id = this.newRunId();
    db.prepare(
      "INSERT INTO bank_sync_runs (id, triggered_by, started_at, result) VALUES (?, ?, ?, 'RUNNING')",
    ).run(id, trigger, startedAt);

    try {
      const reports: BankSyncAccountReport[] = [];
      const generalErrors: string[] = [];
      try {
        for (const row of connections) {
          await bank.withBankLock(row.aspsp, async () => {
            const { general, accounts } = await this.syncBank(row, psu);
            if (general) generalErrors.push(general);
            reports.push(...accounts);
          });
        }
      } catch (error) {
        // No debería pasar (cada cuenta captura lo suyo), pero la fila no se queda en RUNNING.
        this.log(`la sincronización falló: ${(error as Error).message}`);
        generalErrors.push("Error inesperado al sincronizar.");
      }

      const failed = reports.filter((r) => r.error !== null).length;
      const ok = reports.length - failed;
      const result: BankSyncRun["result"] =
        ok === 0 ? "ERROR" : failed > 0 || generalErrors.length > 0 ? "PARTIAL" : "OK";
      const error =
        generalErrors[0] ?? (ok === 0 ? (reports.find((r) => r.error)?.error ?? null) : null);
      const finalError =
        result === "ERROR" && error === null
          ? "Ninguna cuenta del banco está en el manifiesto."
          : error;
      const finishedAt = this.deps.now();
      const sum = (key: "newCount" | "matchedCount" | "ignoredCount") =>
        reports.reduce((n, r) => n + r[key], 0);
      db.prepare(
        `UPDATE bank_sync_runs SET finished_at = ?, result = ?, new_count = ?, matched_count = ?,
           ignored_count = ?, accounts_json = ?, error = ? WHERE id = ?`,
      ).run(
        finishedAt,
        result,
        sum("newCount"),
        sum("matchedCount"),
        sum("ignoredCount"),
        JSON.stringify(reports),
        finalError,
        id,
      );
      this.log(
        `sincronización ${trigger}: ${result}, ${sum("newCount")} nuevos, ${sum("matchedCount")} ya estaban`,
      );
      // Lo que ninguna regla reconoció lo intenta la IA, fuera de la transacción (encargo 001).
      kickClassifier(db);
      // Y los avisos (encargo 008): lo recién importado puede cambiar el ritmo o un recibo.
      kickAlerts(db);
      return {
        id,
        trigger,
        startedAt,
        finishedAt,
        result,
        accounts: reports,
        error: finalError,
      };
    } finally {
      // El precio del fondo (encargo 003): una vez al día tras la sincronización, también si falla.
      kickFundPrices(db);
    }
  }

  /** Las cuentas de un banco, ya con su candado. */
  private async syncBank(
    row: ConnectionRow,
    psu: PsuContext | undefined,
  ): Promise<{ general: string | null; accounts: BankSyncAccountReport[] }> {
    const { bank } = this.deps;
    const session = bank.sessionFor(row.aspsp);
    // Se vuelve a leer dentro del candado: una renovación recién completada ya cuenta.
    const fresh = this.connections().find((c) => c.aspsp === row.aspsp);
    if (!session || !fresh) return { general: null, accounts: [] };
    const linked = this.linked(session.accounts);
    const blocked = this.unusable(fresh, this.deps.now());
    if (blocked !== null) {
      return {
        general: blocked,
        accounts: linked.map(({ def }) => failedReport(def.id, blocked)),
      };
    }
    const reports: BankSyncAccountReport[] = [];
    let connectorError: BankConnectorError | null = null;
    for (const { uid, def } of linked) {
      try {
        reports.push(await this.syncAccount(uid, def, psu));
      } catch (error) {
        let message: string;
        if (error instanceof BankConnectorError) {
          message = error.message;
          // La de sesión manda: dice si hay que renovar o volver a conectar.
          if (connectorError === null || error.kind.startsWith("SESSION_")) connectorError = error;
        } else if (error instanceof AccountSyncError || error instanceof ImportError) {
          message = error.message;
        } else {
          this.log(`fallo al guardar los movimientos de ${def.id}: ${(error as Error).message}`);
          message = "Error inesperado al guardar los movimientos.";
        }
        reports.push(failedReport(def.id, message));
      }
    }
    if (connectorError) bank.recordConnectorError(row.aspsp, connectorError);
    // Solo vuelve a ACTIVE si todas las cuentas fueron bien.
    else if (linked.length > 0 && reports.every((r) => r.error === null)) {
      bank.markSyncOk(row.aspsp);
    }
    return { general: null, accounts: reports };
  }

  private async fetchMovements(
    uid: string,
    dateFrom: string,
    psu: PsuContext | undefined,
  ): Promise<{ movements: ParsedMovement[]; raw: number; unreadable: number }> {
    const json = await this.deps.bank.connector().fetchTransactions(uid, dateFrom, psu);
    const normalized = normalizeTransactions(json);
    if (!normalized.ok) throw new AccountSyncError(normalized.error);
    return {
      movements: normalized.movements,
      raw: rawCount(json),
      unreadable: normalized.warnings.filter((w) => LOST_MOVEMENT.test(w)).length,
    };
  }

  private async syncAccount(
    uid: string,
    def: ManifestAccount,
    psu: PsuContext | undefined,
  ): Promise<BankSyncAccountReport> {
    const { db } = this.deps;
    const now = this.deps.now();
    const from = this.dateFrom(def, now.slice(0, 10));
    const { movements, raw, unreadable } = await this.fetchMovements(uid, from, psu);
    const balance = await this.deps.bank.connector().fetchBalance(uid, psu);
    const counts = inTransaction(db, () => {
      ensureUncategorized(db);
      const account = ensureAccount(db, def);
      const plan = planBankMovements(db, account, "PSD2", movements);
      const newEntryIds = applyBankMovements(db, plan, { now });
      finishBankMovements(db, {
        accountIds: new Set([def.id]),
        newEntryIds: new Set(newEntryIds),
        now,
      });
      return {
        newCount: newEntryIds.length,
        matchedCount: plan.duplicateCount + plan.matched.length,
        ignoredCount: plan.beforeOpeningCount + (raw - movements.length),
      };
    });
    // Cuadre: el saldo del banco frente al del libro ese día (R10: solo lo asentado).
    const balanceCheck =
      balance === null
        ? null
        : {
            date: balance.date,
            bankBalanceCents: balance.amountCents,
            ledgerBalanceCents:
              computeBalances(db, balance.date).get(def.id) ?? def.openingBalanceCents,
          };
    // Lo legible entra; lo que no, se dice (no se pierde en silencio entre los ignorados).
    return {
      accountId: def.id,
      ...counts,
      error: unreadable > 0 ? unreadableMessage(unreadable) : null,
      balanceCheck,
    };
  }

  /**
   * Modo ensayo: trae del banco los últimos `days` días de cada cuenta y dice qué haría, sin
   * escribir nada (ni en el libro ni en el estado de la conexión).
   */
  async dryRun(days = DEFAULT_LOOKBACK_DAYS): Promise<DryRunReport> {
    const { bank } = this.deps;
    bank.connector();
    const today = this.deps.now().slice(0, 10);
    const accounts: DryRunAccount[] = [];
    for (const row of this.connections()) {
      const session = bank.sessionFor(row.aspsp);
      for (const { uid, def } of this.linked(session?.accounts ?? [])) {
        let from = addDays(today, -days);
        if (from < def.openingDate) from = def.openingDate;
        const base: DryRunAccount = {
          accountId: def.id,
          dateFrom: from,
          fetched: 0,
          newCount: 0,
          matchedCount: 0,
          ignoredCount: 0,
          unmatchedInFileRange: 0,
          unmatchedOnFileLastDay: 0,
          fileEntriesWithoutBank: 0,
          unreadable: 0,
          error: null,
        };
        try {
          const { movements, raw, unreadable } = await this.fetchMovements(uid, from, undefined);
          accounts.push({
            ...base,
            ...this.rehearse(def, from, today, movements, raw),
            unreadable,
            error: unreadable > 0 ? unreadableMessage(unreadable) : null,
          });
        } catch (error) {
          const message =
            error instanceof BankConnectorError || error instanceof AccountSyncError
              ? error.message
              : "Error inesperado al leer los movimientos.";
          accounts.push({ ...base, error: message });
        }
      }
    }
    return { accounts };
  }

  private rehearse(
    def: ManifestAccount,
    from: string,
    today: string,
    movements: ParsedMovement[],
    raw: number,
  ): Omit<DryRunAccount, "accountId" | "dateFrom" | "error" | "unreadable"> {
    const { db } = this.deps;
    // Sin crear la cuenta: si aún no existe, se arma desde el manifiesto en memoria.
    const account =
      getAccount(db, def.id) ??
      Account.parse({
        id: def.id,
        name: def.name,
        type: def.type,
        openingBalanceCents: def.openingBalanceCents,
        openingDate: def.openingDate,
      });
    const plan = planBankMovements(db, account, "PSD2", movements);
    const ranges = db
      .prepare(
        "SELECT first_date AS a, last_date AS b FROM import_batches WHERE account_id = ? AND first_date IS NOT NULL AND last_date IS NOT NULL",
      )
      .all(def.id) as unknown as Array<{ a: string; b: string }>;
    const inFiles = (date: string) => ranges.some((r) => r.a <= date && date <= r.b);
    // El último día de un fichero puede estar a medias (se bajó antes de que el banco apuntara
    // todo): lo nuevo de ese día va aparte, salvo que otro fichero cubra el día entero.
    const wholeDayInFiles = (date: string) => ranges.some((r) => r.a <= date && date < r.b);
    const newInFiles = plan.toInsert.filter((p) => inFiles(p.movement.date));
    const newOnLastDay = newInFiles.filter((p) => !wholeDayInFiles(p.movement.date)).length;
    const matchedIds = new Set(plan.matched.map((m) => m.entryId));
    const fileEntries = db
      .prepare(
        `SELECT e.id AS id, e.settled_date AS d FROM journal_entries e
         JOIN splits s0 ON s0.entry_id = e.id AND s0.position = 0
         WHERE s0.account_id = ? AND e.status <> 'DRAFT' AND e.settled_date BETWEEN ? AND ?
           AND EXISTS (SELECT 1 FROM entry_staging_events l JOIN staging_events f
             ON f.id = l.staging_event_id WHERE l.entry_id = e.id AND f.source = 'FILE')
           AND NOT EXISTS (SELECT 1 FROM entry_staging_events l JOIN staging_events p
             ON p.id = l.staging_event_id WHERE l.entry_id = e.id AND p.source = 'PSD2')`,
      )
      // Hasta hoy, no hasta lo último que trajo el banco: si el banco no trae los últimos días
      // (o nada), lo del fichero de esos días cuenta como sin pareja.
      .all(def.id, from, today) as unknown as Array<{ id: string; d: string }>;
    return {
      fetched: movements.length,
      newCount: plan.toInsert.length,
      matchedCount: plan.duplicateCount + plan.matched.length,
      ignoredCount: plan.beforeOpeningCount + (raw - movements.length),
      unmatchedInFileRange: newInFiles.length - newOnLastDay,
      unmatchedOnFileLastDay: newOnLastDay,
      fileEntriesWithoutBank: fileEntries.filter((e) => !matchedIds.has(e.id) && inFiles(e.d))
        .length,
    };
  }
}

function failedReport(accountId: string, error: string): BankSyncAccountReport {
  return {
    accountId,
    newCount: 0,
    matchedCount: 0,
    ignoredCount: 0,
    error,
    balanceCheck: null,
  };
}
