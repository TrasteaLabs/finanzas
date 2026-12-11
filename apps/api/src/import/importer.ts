/**
 * Importación de un extracto a la base de datos (fase 1, requisitos 4 y 5).
 *
 *  1. `parsers` lee el fichero (`parseStatementDetailed`; descarta los de importe 0 con aviso).
 *  2. Se reparte por `accountRef` (Norma 43 multicuenta) entre las cuentas, o se busca la cuenta
 *     del fichero por su nombre (`match.ts`).
 *  3. Los anteriores a `openingDate` de su cuenta se ignoran con aviso.
 *  4. El resto entra por la tubería común con Enable Banking (`bank-movements.ts`, fase 4d): los
 *     que ya existen se saltan, los que ya llegaron por Enable Banking se emparejan con su asiento
 *     y los nuevos se asientan contra "Sin categoría"; después, conciliar, cajeros, reglas y
 *     transferencias.
 *
 * Todo el fichero se importa en una transacción: o entra entero o no entra nada. La CLI y
 * `POST /api/imports` usan esta misma función.
 */

import { createHash } from "node:crypto";
import { basename } from "node:path";
import { type ParseResult, parseStatementDetailed } from "@finanzas/parsers";
import { Account, ImportBatch, type ParsedMovement } from "@finanzas/schema";
import { kickClassifier } from "../ai/classifier";
import { kickAlerts } from "../alerts/job";
import { type Db, inTransaction } from "../db/db";
import { resolvePendingOpening } from "../setup/accounts";
import {
  applyBankMovements,
  finishBankMovements,
  planBankMovements,
  UNCATEGORIZED_EXPENSE_ID,
  UNCATEGORIZED_REVENUE_ID,
} from "./bank-movements";
import { getAccount, saveAccount, saveImportBatch } from "./ledger";
import { accountForFile, type Manifest, type ManifestAccount } from "./manifest";
import { accountForRef, accountForStatement } from "./match";

export { UNCATEGORIZED_EXPENSE_ID, UNCATEGORIZED_REVENUE_ID };

export interface ImportOptions {
  /** Contenido del fichero. */
  bytes: Uint8Array;
  /** Ruta o nombre del fichero (se usa el nombre para el manifiesto y el lote). */
  fileName: string;
  /** Cuenta destino (`--account`). Opcional si el manifiesto conoce el fichero. */
  accountId?: string | undefined;
  manifest: Manifest;
  /** Instante actual (ISO). Se inyecta: así las pruebas son deterministas. */
  now: string;
}

export interface AccountImportReport {
  accountId: string;
  /** Desde qué día cuenta la cuenta: lo anterior va en `ignoredCount`. */
  openingDate: string;
  /** Movimientos de esta cuenta que trae el fichero (sin los de importe 0). */
  movements: number;
  newCount: number;
  duplicateCount: number;
  ignoredCount: number;
}

export interface ImportReport {
  fileName: string;
  parserId: string;
  /** `false` si el fichero (mismo contenido y cuenta) ya se había importado antes. */
  firstTime: boolean;
  accounts: AccountImportReport[];
  warnings: string[];
  /** Movimientos nuevos que una regla ha categorizado. */
  categorizedCount: number;
  /** Propuestas de transferencia nuevas. */
  transfersProposed: number;
}

/** El fichero o la cuenta destino no encajan con el manifiesto. */
export class ImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportError";
  }
}

/** Ningún parser reconoce el fichero, o el que lo reconoce no puede leerlo. */
export class UnreadableStatementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnreadableStatementError";
  }
}

const REFERENCE_DATE = "2000-01-01";

export function ensureUncategorized(db: Db): void {
  for (const [id, type, name] of [
    [UNCATEGORIZED_EXPENSE_ID, "EXPENSE", "Sin categoría"],
    [UNCATEGORIZED_REVENUE_ID, "REVENUE", "Sin categoría"],
  ] as const) {
    if (!getAccount(db, id)) {
      saveAccount(db, Account.parse({ id, name, type, openingDate: REFERENCE_DATE }));
    }
  }
}

/** Crea la cuenta desde el manifiesto la primera vez; después comprueba que no ha cambiado. */
export function ensureAccount(db: Db, def: ManifestAccount): Account {
  const existing = getAccount(db, def.id);
  if (existing) {
    if (
      existing.openingDate !== def.openingDate ||
      existing.openingBalanceCents !== def.openingBalanceCents
    ) {
      throw new ImportError(
        `La cuenta ${def.id} ya existe con otra apertura (${existing.openingBalanceCents} céntimos el ${existing.openingDate}) ` +
          `distinta de la del manifiesto (${def.openingBalanceCents} el ${def.openingDate}). ` +
          "Borra la base de datos si has cambiado el manifiesto a propósito.",
      );
    }
    return existing;
  }
  const account = Account.parse({
    id: def.id,
    name: def.name,
    type: def.type,
    openingBalanceCents: def.openingBalanceCents,
    openingDate: def.openingDate,
    ...(def.iban === undefined ? {} : { iban: def.iban }),
    ...(def.institution === undefined ? {} : { institution: def.institution }),
  });
  saveAccount(db, account);
  return account;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function manifestAccountById(manifest: Manifest, id: string): ManifestAccount {
  const def = manifest.accounts.find((a) => a.id === id);
  if (!def) throw new ImportError(`La cuenta "${id}" no está en el manifiesto`);
  return def;
}

/**
 * Decide a qué cuenta va cada grupo de movimientos. Un fichero de una sola cuenta va a `--account`
 * o, sin ella, a la que lo reconozca (`accountForStatement`: lista del manifiesto, IBAN o dígitos
 * del nombre, o el único que admite su formato). Uno multicuenta se reparte por su referencia
 * (`accountForRef`: la del manifiesto, la del IBAN o los últimos dígitos).
 */
function route(
  groups: Map<string | undefined, ParsedMovement[]>,
  options: ImportOptions,
  parserId: string,
): Array<{ def: ManifestAccount; movements: ParsedMovement[] }> {
  const { manifest, accountId } = options;
  const fileName = basename(options.fileName);
  const byFile = accountForFile(manifest, fileName);
  if (accountId !== undefined && byFile !== undefined && byFile.id !== accountId) {
    throw new ImportError(
      `El manifiesto manda ${fileName} a la cuenta ${byFile.id}, no a ${accountId}`,
    );
  }

  if (groups.size <= 1) {
    const [ref, movements] = [...groups.entries()][0] ?? [undefined, []];
    const target =
      accountId ??
      (ref === undefined ? undefined : accountForRef(manifest, ref)?.id) ??
      accountForStatement(manifest, fileName, parserId)?.id;
    if (target === undefined) {
      throw new ImportError(
        `No sé a qué cuenta va ${fileName}: elige la cuenta. Si escribes su IBAN o sus últimos dígitos en la cuenta, la próxima vez se reconoce sola.`,
      );
    }
    const def = manifestAccountById(manifest, target);
    if (ref !== undefined && def.accountRef !== undefined && def.accountRef !== ref) {
      throw new ImportError(
        `${fileName} trae la cuenta ${ref}, pero ${def.id} es la ${def.accountRef}`,
      );
    }
    return [{ def, movements }];
  }

  if (accountId !== undefined) {
    throw new ImportError(
      `${fileName} trae ${groups.size} cuentas: no se elige una, se reparten solas por su número`,
    );
  }
  const routed: Array<{ def: ManifestAccount; movements: ParsedMovement[] }> = [];
  const unknown: string[] = [];
  for (const [ref, movements] of groups) {
    const def = ref === undefined ? undefined : accountForRef(manifest, ref);
    if (def) routed.push({ def, movements });
    else unknown.push(ref ?? "(sin referencia)");
  }
  if (unknown.length > 0) {
    throw new ImportError(
      `${fileName}: no sé de qué cuenta son ${unknown.join(", ")}. Escribe el IBAN o los últimos dígitos de cada una en sus cuentas y vuelve a subirlo.`,
    );
  }
  if (new Set(routed.map((r) => r.def.id)).size < routed.length) {
    throw new ImportError(`${fileName}: dos de sus cuentas encajan con la misma cuenta de la app.`);
  }
  return routed;
}

function parse(bytes: Uint8Array): ParseResult {
  try {
    return parseStatementDetailed(bytes);
  } catch (error) {
    throw new UnreadableStatementError((error as Error).message);
  }
}

/**
 * Importa un extracto. Lanza `UnreadableStatementError` si no se puede leer e `ImportError` si no
 * encaja con el manifiesto, sin escribir nada.
 */
export function importStatement(db: Db, options: ImportOptions): ImportReport {
  const fileName = basename(options.fileName);
  const result = parse(options.bytes);
  const warnings = [...result.warnings];

  const groups = new Map<string | undefined, ParsedMovement[]>();
  for (const m of result.movements) {
    const list = groups.get(m.accountRef) ?? [];
    list.push(m);
    groups.set(m.accountRef, list);
  }
  const routed = route(groups, options, result.parserId);
  for (const { def } of routed) {
    if (def.parsers !== undefined && !def.parsers.includes(result.parserId)) {
      throw new ImportError(
        `${fileName} tiene el formato "${result.parserId}", pero la cuenta ${def.id} solo admite: ${def.parsers.join(", ")}`,
      );
    }
  }
  const fileHash = sha256(options.bytes);

  const accounts: AccountImportReport[] = [];
  let firstTime = true;
  const newEntryIds = new Set<string>();
  let categorizedCount = 0;
  let transfersProposed = 0;
  inTransaction(db, () => {
    ensureUncategorized(db);
    for (const { def, movements } of routed) {
      ensureAccount(db, def);
      // Con historial (encargo 018): el primer extracto pone el saldo de inicio de la cuenta.
      const openingWarning = resolvePendingOpening(db, def.id, movements, options.now);
      if (openingWarning !== undefined) warnings.push(openingWarning);
      const account = getAccount(db, def.id) as Account;
      const report = importGroup(db, {
        account,
        movements,
        fileName,
        fileHash,
        parserId: result.parserId,
        now: options.now,
        warnings,
        // Los avisos del parser se guardan una vez, en el lote del primer grupo.
        batchWarnings: accounts.length === 0 ? [...result.warnings] : [],
      });
      if (!report.firstTime) firstTime = false;
      accounts.push(report.summary);
      for (const id of report.newEntryIds) newEntryIds.add(id);
    }
    const finished = finishBankMovements(db, {
      accountIds: new Set(routed.map(({ def }) => def.id)),
      newEntryIds,
      now: options.now,
    });
    categorizedCount = finished.categorizedCount;
    transfersProposed = finished.transfersProposed;
  });
  // Lo que ninguna regla reconoció lo intenta la IA, fuera de la transacción (encargo 001).
  kickClassifier(db);
  // Y los avisos (encargo 008).
  kickAlerts(db);
  return {
    fileName,
    parserId: result.parserId,
    firstTime,
    accounts,
    warnings,
    categorizedCount,
    transfersProposed,
  };
}

const longDate = new Intl.DateTimeFormat("es-ES", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** «Cuenta: 3 movimientos de antes del 1 de noviembre de 2026 no se han traído…», en llano. */
export function beforeOpeningNote(account: Account, count: number): string {
  const date = longDate.format(new Date(`${account.openingDate}T00:00:00Z`));
  const what = count === 1 ? "1 movimiento" : `${count} movimientos`;
  return `${account.name}: ${what} de antes del ${date} no se ${count === 1 ? "ha" : "han"} traído porque ya ${count === 1 ? "está" : "están"} dentro del saldo de inicio.`;
}

interface GroupInput {
  account: Account;
  movements: ParsedMovement[];
  fileName: string;
  fileHash: string;
  parserId: string;
  now: string;
  warnings: string[];
  batchWarnings: string[];
}

function importGroup(
  db: Db,
  g: GroupInput,
): { summary: AccountImportReport; firstTime: boolean; newEntryIds: string[] } {
  const { account } = g;
  const batchId = `ib_${g.fileHash.slice(0, 16)}_${account.id}`;
  const plan = planBankMovements(db, account, "FILE", g.movements);
  const batchWarnings = [...g.batchWarnings];
  // Lo anterior a la apertura no es un error (encargo 018): ya está dentro del saldo de inicio. Se
  // apunta en el lote y el informe lo cuenta en `ignoredCount` con su `openingDate`; la pantalla lo
  // dice en llano, sin aviso.
  if (plan.beforeOpeningCount > 0) {
    batchWarnings.push(beforeOpeningNote(account, plan.beforeOpeningCount));
  }

  // El lote se crea antes que los eventos (clave ajena); si ya existía, no se vuelve a tocar.
  // Lo que ya llegó por Enable Banking cuenta como repetido: no crea asiento.
  const firstDate = g.movements[0]?.date;
  const lastDate = g.movements.at(-1)?.date;
  const newCount = plan.toInsert.length;
  const duplicateCount = plan.duplicateCount + plan.matched.length;
  const ignoredCount = plan.beforeOpeningCount;
  const batch = ImportBatch.parse({
    id: batchId,
    accountId: account.id,
    fileName: g.fileName,
    fileSha256: g.fileHash,
    parserId: g.parserId,
    importedAt: g.now,
    ...(firstDate === undefined ? {} : { firstDate }),
    ...(lastDate === undefined ? {} : { lastDate }),
    movementCount: g.movements.length,
    newCount,
    duplicateCount,
    ignoredCount,
    warnings: batchWarnings,
  });
  const firstTime = saveImportBatch(db, batch);
  const newEntryIds = applyBankMovements(db, plan, { now: g.now, importBatchId: batchId });

  return {
    summary: {
      accountId: account.id,
      openingDate: account.openingDate,
      movements: g.movements.length,
      newCount,
      duplicateCount,
      ignoredCount,
    },
    firstTime,
    newEntryIds,
  };
}
