/**
 * Las cuentas dadas de alta desde la app (encargo 018), en lectura: su fila de `account_setup` y
 * `withDbAccounts`, que las junta con las del manifiesto para importar y sincronizar. Aparte de
 * `accounts.ts` para que el banco las lea sin depender del alta.
 */
import {
  type Account,
  type AccountOpening,
  type AccountTemplateId,
  nextDay,
} from "@finanzas/schema";
import type { Db } from "../db/db";
import { getAccount } from "../import/ledger";
import type { Manifest, ManifestAccount } from "../import/manifest";
import { getAppSettings } from "../plan/settings";

export interface SetupRow {
  accountId: string;
  template: AccountTemplateId;
  parsers: string[] | null;
  openingKind: AccountOpening["kind"];
  /** `null` mientras una cuenta `FROM_EXTRACT` espera a su primer extracto. */
  openingResolvedAt: string | null;
  /** Los últimos dígitos de la cuenta, si se escribieron (019). */
  digits: string | null;
}

interface RawSetupRow {
  account_id: string;
  template: AccountTemplateId;
  parsers_json: string | null;
  opening_kind: AccountOpening["kind"];
  opening_resolved_at: string | null;
  /** Desde V22; ausente en una base anterior. */
  digits?: string | null;
}

const toSetupRow = (r: RawSetupRow): SetupRow => ({
  accountId: r.account_id,
  template: r.template,
  parsers: r.parsers_json === null ? null : (JSON.parse(r.parsers_json) as string[]),
  openingKind: r.opening_kind,
  openingResolvedAt: r.opening_resolved_at,
  digits: r.digits ?? null,
});

/** Versión de la base desde la que existe `account_setup` (V21). Antes no hay cuentas de la app. */
const SETUP_SCHEMA_VERSION = 21;

function setupReady(db: Db): boolean {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version >= SETUP_SCHEMA_VERSION;
}

export function setupRows(db: Db): SetupRow[] {
  if (!setupReady(db)) return [];
  return (
    db.prepare("SELECT * FROM account_setup ORDER BY account_id").all() as unknown as RawSetupRow[]
  ).map(toSetupRow);
}

export function setupRow(db: Db, accountId: string): SetupRow | undefined {
  if (!setupReady(db)) return undefined;
  const r = db.prepare("SELECT * FROM account_setup WHERE account_id = ?").get(accountId) as
    | RawSetupRow
    | undefined;
  return r ? toSetupRow(r) : undefined;
}

/** ¿Espera esta cuenta a su primer extracto para saber su saldo de inicio? */
export const isPending = (row: SetupRow | undefined): boolean =>
  row !== undefined && row.openingKind === "FROM_EXTRACT" && row.openingResolvedAt === null;

/** ¿Se terminó el asistente de arranque? */
export const setupFinished = (db: Db): boolean => getAppSettings(db).start?.finishedAt != null;

/** ¿Tiene la cuenta algún apunte en el libro o algo esperando a entrar? */
export function hasMovements(db: Db, accountId: string): boolean {
  return (
    db.prepare("SELECT 1 FROM splits WHERE account_id = ? LIMIT 1").get(accountId) !== undefined ||
    db.prepare("SELECT 1 FROM staging_events WHERE account_id = ? LIMIT 1").get(accountId) !==
      undefined
  );
}

/** El inicio de una cuenta se puede cambiar mientras se empieza, o si aún no tiene movimientos. */
export const openingEditable = (db: Db, accountId: string): boolean =>
  !setupFinished(db) || !hasMovements(db, accountId);

/** La cuenta de la app, vista como una entrada del manifiesto (para importar y sincronizar). */
function asManifestAccount(account: Account, row: SetupRow): ManifestAccount {
  return {
    id: account.id,
    name: account.name,
    type: account.type === "LIABILITY" ? "LIABILITY" : "ASSET",
    ...(account.institution === undefined ? {} : { institution: account.institution }),
    ...(account.iban === undefined ? {} : { iban: account.iban }),
    ...(row.digits === null ? {} : { digits: row.digits }),
    openingDate: account.openingDate,
    openingBalanceCents: account.openingBalanceCents,
    openingSource:
      row.openingKind === "CUTOFF"
        ? { kind: "independent", note: "Saldo puesto al empezar, a la fecha de corte." }
        : { kind: "extract-first-balance", note: "Saldo del primer extracto subido." },
    ...(row.parsers === null ? {} : { parsers: row.parsers }),
    files: [],
  };
}

/**
 * Las cuentas del manifiesto más las dadas de alta desde la app. `undefined` si no hay ninguna de
 * las dos. Una cuenta que está en las dos manda el manifiesto.
 */
export function withDbAccounts(db: Db, manifest: Manifest | undefined): Manifest | undefined {
  const inManifest = new Set(manifest?.accounts.map((a) => a.id) ?? []);
  const extra: ManifestAccount[] = [];
  for (const row of setupRows(db)) {
    if (inManifest.has(row.accountId)) continue;
    const account = getAccount(db, row.accountId);
    if (account === undefined || account.archived) continue;
    extra.push(asManifestAccount(account, row));
  }
  if (extra.length === 0) return manifest;
  return { version: 1, accounts: [...(manifest?.accounts ?? []), ...extra] };
}

/**
 * Las cuentas de la app cuyo saldo se escribió para otra fecha de corte que la de ahora (019): solo
 * empezando de cero y mientras no se termina.
 */
export function staleCutoffIds(db: Db): Set<string> {
  const { start } = getAppSettings(db);
  if (start === null || start.finishedAt !== null || start.cutoffDate === null) return new Set();
  const opening = nextDay(start.cutoffDate);
  const stale = new Set<string>();
  for (const row of setupRows(db)) {
    if (row.openingKind !== "CUTOFF") continue;
    const account = getAccount(db, row.accountId);
    if (account !== undefined && !account.archived && account.openingDate !== opening) {
      stale.add(row.accountId);
    }
  }
  return stale;
}
