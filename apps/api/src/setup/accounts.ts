/**
 * Cuentas dadas de alta desde la app (encargo 018). Viven en la base de datos (`accounts` más su
 * fila de `account_setup`), no en el manifiesto. El manifiesto, si lo hay, se sigue leyendo igual:
 * `withDbAccounts` junta las dos fuentes para importar y sincronizar.
 *
 * - Alta: con una plantilla por entidad (`ACCOUNT_TEMPLATES`), que da el identificador que el resto
 *   del código espera (`myinvestor-cuenta`, `bbva-pias`) y los formatos de extracto que admite.
 * - Inicio a una fecha de corte (`CUTOFF`): el saldo al terminar ese día; la cuenta se abre el día
 *   siguiente, así que un movimiento del día de corte ya está dentro del saldo y no se cuenta.
 * - Inicio con el primer extracto (`FROM_EXTRACT`): hasta que llega, la cuenta espera
 *   (`pending`) y la sincronización con el banco no la toca.
 *
 * Ninguna función abre transacción: las rutas las envuelven en una.
 */
import {
  Account,
  type AccountCreate,
  type AccountOpening,
  type AccountPatch,
  type AccountTemplate,
  type AccountTemplateId,
  accountTemplate,
  nextDay,
  type ParsedMovement,
} from "@finanzas/schema";
import type { z } from "zod";
import { linkBankAccountByIban } from "../bank/service";
import { conflict, invalid, notFound } from "../books/errors";
import { type Db, foldText } from "../db/db";
import { FUND } from "../fund/config";
import { ensureFundAccount } from "../fund/setup";
import { computeBalances, getAccount, saveAccount } from "../import/ledger";
import type { Manifest, ManifestAccount } from "../import/manifest";
import {
  hasMovements,
  isPending,
  openingEditable,
  type SetupRow,
  setupFinished,
  setupRow,
  setupRows,
} from "./defs";

export {
  hasMovements,
  isPending,
  setupFinished,
  setupRow,
  setupRows,
  withDbAccounts,
} from "./defs";

type CreateInput = z.output<typeof AccountCreate>;
type PatchInput = z.output<typeof AccountPatch>;

/** Identificadores que nunca se dan a una cuenta genérica (los fijos de las plantillas y del código). */
const RESERVED_IDS = new Set([
  FUND.accountId,
  "loan-equity",
  "transferencias-internas",
  "bbva-pias",
  "myinvestor-cuenta",
  "efectivo",
]);

function slug(text: string): string {
  return foldText(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

/**
 * El identificador de una cuenta nueva. No puede coincidir con una de la base ni con una del
 * manifiesto aún sin importar (019): si no, al importar se mezclarían las dos.
 */
function newAccountId(
  db: Db,
  template: AccountTemplate,
  name: string,
  manifest: Manifest | undefined,
): string {
  const inManifest = new Set(manifest?.accounts.map((a) => a.id) ?? []);
  if (template.fixedId !== null) {
    if (getAccount(db, template.fixedId) !== undefined || inManifest.has(template.fixedId)) {
      throw conflict(`Ya tienes una cuenta de ${template.label}: solo puede haber una.`);
    }
    return template.fixedId;
  }
  const words = slug(name)
    .split("-")
    .filter((w) => w !== template.idPrefix && w !== "");
  const base = [template.idPrefix, ...words].join("-") || template.idPrefix;
  let id = base;
  for (
    let n = 2;
    RESERVED_IDS.has(id) || inManifest.has(id) || getAccount(db, id) !== undefined;
    n++
  )
    id = `${base}-${n}`;
  return id;
}

interface Opening {
  openingDate: string;
  openingBalanceCents: number;
}

function openingOf(opening: AccountOpening, today: string): Opening {
  if (opening.kind === "FROM_EXTRACT") return { openingDate: today, openingBalanceCents: 0 };
  if (opening.balanceAsOf >= today) {
    throw invalid("La fecha del saldo no puede ser de un día que aún no ha terminado.");
  }
  return { openingDate: nextDay(opening.balanceAsOf), openingBalanceCents: opening.balanceCents };
}

/** El fondo empieza el mismo día que su cuenta de efectivo, si aún no tiene nada. */
export function followFund(db: Db, cashId: string): void {
  if (cashId !== FUND.cashAccountId) return;
  ensureFundAccount(db);
  const cash = getAccount(db, cashId);
  if (cash === undefined || hasMovements(db, FUND.accountId)) return;
  db.prepare("UPDATE accounts SET opening_date = ? WHERE id = ?").run(
    cash.openingDate,
    FUND.accountId,
  );
}

/** Los traspasos de BBVA a los PIAS se reconocen solos en cuanto existe la cuenta. */
function followPias(db: Db, accountId: string, exists: boolean): void {
  if (accountId !== "bbva-pias") return;
  db.prepare("UPDATE transfer_rules SET active = ? WHERE id = 'tr_pias'").run(exists ? 1 : 0);
}

/** `POST /api/accounts`. Devuelve la cuenta creada. */
export function createAccount(
  db: Db,
  input: CreateInput,
  ctx: { now: string; today: string; manifest?: Manifest | undefined },
) {
  const template = accountTemplate(input.template);
  if (template === undefined) throw invalid("Esa entidad no existe.");
  if (input.opening.kind === "FROM_EXTRACT" && !template.fromExtract) {
    throw invalid(
      `Los extractos de ${template.label} no traen el saldo. Pon el saldo de la cuenta a una fecha.`,
    );
  }
  const id = newAccountId(db, template, input.name, ctx.manifest);
  const opening = openingOf(input.opening, ctx.today);
  const account = Account.parse({
    id,
    name: input.name,
    type: input.type,
    ...opening,
    ...(input.iban === undefined ? {} : { iban: input.iban }),
    ...(template.institution === null ? {} : { institution: template.institution }),
  });
  saveAccount(db, account);
  db.prepare(
    `INSERT INTO account_setup (account_id, template, parsers_json, opening_kind,
       opening_resolved_at, created_at, digits)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    template.id,
    template.parsers === null ? null : JSON.stringify(template.parsers),
    input.opening.kind,
    input.opening.kind === "CUTOFF" ? ctx.now : null,
    ctx.now,
    input.digits ?? null,
  );
  followFund(db, id);
  followPias(db, id, true);
  if (input.iban !== undefined) linkBankAccountByIban(db, id, input.iban);
  return account;
}

/** `PATCH /api/accounts/:id`. El nombre, de cualquier cuenta propia; lo demás, solo de las de la app. */
export function patchAccount(
  db: Db,
  id: string,
  patch: PatchInput,
  ctx: { now: string; today: string },
): void {
  const account = getAccount(db, id);
  if (account === undefined || !["ASSET", "LIABILITY"].includes(account.type)) {
    throw notFound("No existe esa cuenta.");
  }
  const row = setupRow(db, id);
  if (
    row === undefined &&
    (patch.iban !== undefined || patch.digits !== undefined || patch.opening !== undefined)
  ) {
    throw conflict(
      "Esta cuenta viene del manifiesto del servidor: su IBAN y su inicio se cambian allí.",
    );
  }
  if (patch.archived !== undefined) setArchived(db, id, patch.archived);
  if (patch.name !== undefined) {
    db.prepare("UPDATE accounts SET name = ? WHERE id = ?").run(patch.name, id);
  }
  if (patch.iban !== undefined) {
    db.prepare("UPDATE accounts SET iban = ? WHERE id = ?").run(patch.iban, id);
    if (patch.iban !== null) linkBankAccountByIban(db, id, patch.iban);
  }
  if (patch.digits !== undefined) {
    db.prepare("UPDATE account_setup SET digits = ? WHERE account_id = ?").run(patch.digits, id);
  }
  if (patch.opening !== undefined && row !== undefined) {
    if (!openingEditable(db, id)) {
      throw conflict(
        "Esta cuenta ya tiene movimientos: su fecha y su saldo de inicio ya no se cambian.",
      );
    }
    if (
      patch.opening.kind === "FROM_EXTRACT" &&
      accountTemplate(row.template)?.fromExtract !== true
    ) {
      throw invalid("Los extractos de esta cuenta no traen el saldo. Pon su saldo a una fecha.");
    }
    if (patch.opening.kind === "FROM_EXTRACT" && hasMovements(db, id)) {
      throw conflict(
        "Esta cuenta ya tiene movimientos: su saldo de inicio ya no sale del extracto.",
      );
    }
    const opening = openingOf(patch.opening, ctx.today);
    db.prepare("UPDATE accounts SET opening_date = ?, opening_balance_cents = ? WHERE id = ?").run(
      opening.openingDate,
      opening.openingBalanceCents,
      id,
    );
    db.prepare(
      "UPDATE account_setup SET opening_kind = ?, opening_resolved_at = ? WHERE account_id = ?",
    ).run(patch.opening.kind, patch.opening.kind === "CUTOFF" ? ctx.now : null, id);
    followFund(db, id);
  }
}

/**
 * Archivar (019): la cuenta deja de salir y de contar en el saldo, así que solo se archiva sin
 * dinero dentro o sin movimientos (una dada de alta por error). Se recupera desde Ajustes.
 */
function setArchived(db: Db, id: string, archived: boolean): void {
  if (archived && hasMovements(db, id)) {
    const balance = computeBalances(db).get(id) ?? 0;
    if (balance !== 0) {
      throw conflict(
        "Esta cuenta aún tiene dinero: archivada dejaría de contar. Pasa antes su saldo a otra cuenta.",
      );
    }
  }
  if (archived && id === FUND.cashAccountId && hasMovements(db, FUND.accountId)) {
    throw conflict("El fondo de MyInvestor cuelga de esta cuenta: no se archiva.");
  }
  db.prepare("UPDATE accounts SET archived = ? WHERE id = ?").run(archived ? 1 : 0, id);
}

/** Las cuentas propias archivadas, para recuperarlas desde Ajustes. */
export function archivedAccounts(db: Db): Array<{ id: string; name: string }> {
  return db
    .prepare(
      "SELECT id, name FROM accounts WHERE archived = 1 AND type IN ('ASSET', 'LIABILITY') ORDER BY name",
    )
    .all() as unknown as Array<{ id: string; name: string }>;
}

/** `DELETE /api/accounts/:id`: solo una cuenta de la app, mientras se empieza y sin movimientos. */
export function deleteAccount(db: Db, id: string): void {
  if (setupRow(db, id) === undefined) throw notFound("No existe esa cuenta, o no se puede quitar.");
  if (setupFinished(db)) throw conflict("Las cuentas solo se quitan mientras se empieza.");
  if (hasMovements(db, id) || (id === FUND.cashAccountId && hasMovements(db, FUND.accountId))) {
    throw conflict("Esta cuenta ya tiene movimientos: no se puede quitar.");
  }
  try {
    if (id === FUND.cashAccountId) {
      // El fondo cuelga de esta cuenta: se va con ella (sus precios se vuelven a bajar solos).
      db.prepare(
        `DELETE FROM fund_planned_buys WHERE rule_id IN
           (SELECT id FROM fund_contribution_rules WHERE fund_id = ?)`,
      ).run(FUND.id);
      db.prepare("DELETE FROM fund_contribution_rules WHERE fund_id = ?").run(FUND.id);
      db.prepare("DELETE FROM fund_prices WHERE fund_id = ?").run(FUND.id);
      db.prepare("DELETE FROM funds WHERE id = ?").run(FUND.id);
      db.prepare("DELETE FROM accounts WHERE id = ?").run(FUND.accountId);
    }
    db.prepare("DELETE FROM account_setup WHERE account_id = ?").run(id);
    db.prepare("DELETE FROM accounts WHERE id = ?").run(id);
  } catch {
    // Algo más la usa (un préstamo, un objetivo…): no se quita.
    throw conflict("Esta cuenta ya se usa en otra parte de la app: no se puede quitar.");
  }
  followPias(db, id, false);
}

/**
 * Con historial: el primer extracto pone el saldo de inicio de una cuenta que lo espera (saldo tras
 * el primer movimiento menos su importe, el mismo cálculo que `extract-first-balance`) y su fecha
 * (la del primer movimiento). Si el extracto no trae saldos, empieza en 0 y lo dice. Devuelve el
 * aviso para el informe, o `undefined` si no había nada que poner.
 */
export function resolvePendingOpening(
  db: Db,
  accountId: string,
  movements: readonly ParsedMovement[],
  now: string,
): string | undefined {
  const row = setupRow(db, accountId);
  const [first] = movements;
  if (!isPending(row) || first === undefined) return undefined;
  const balance =
    first.balanceAfterCents === undefined ? 0 : first.balanceAfterCents - first.amountCents;
  db.prepare("UPDATE accounts SET opening_date = ?, opening_balance_cents = ? WHERE id = ?").run(
    first.date,
    balance,
    accountId,
  );
  db.prepare("UPDATE account_setup SET opening_resolved_at = ? WHERE account_id = ?").run(
    now,
    accountId,
  );
  followFund(db, accountId);
  return first.balanceAfterCents === undefined
    ? `${accountId}: el extracto no trae saldos, así que la cuenta empieza en 0 el ${first.date}. Corrige su saldo de inicio si no es así.`
    : undefined;
}
