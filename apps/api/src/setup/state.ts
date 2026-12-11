/**
 * El asistente de primera vez (encargo 018): en qué punto está, cómo se empieza y terminarlo. La
 * forma de empezar y la fecha de corte se guardan en los ajustes de la app (`start`).
 */
import { nextDay, type SetupPut, type SetupState, type StartSettings } from "@finanzas/schema";
import type { SetupResponse } from "@finanzas/schema/api";
import type { z } from "zod";
import { conflict, invalid } from "../books/errors";
import type { Db } from "../db/db";
import type { Manifest } from "../import/manifest";
import { getAppSettings, saveStart } from "../plan/settings";
import { accountSummaries } from "../server/accounts";
import { archivedAccounts, followFund, hasMovements, setupRows } from "./accounts";

type SetupPutInput = z.output<typeof SetupPut>;

/**
 * `NEEDED`: ni cuentas ni forma de empezar elegida. `IN_PROGRESS`: elegida y sin terminar. `DONE`:
 * terminado, o una instalación de antes con cuentas (del manifiesto o ya importadas).
 */
export function setupState(start: StartSettings | null, accountCount: number): SetupState {
  if (start === null) return accountCount === 0 ? "NEEDED" : "DONE";
  return start.finishedAt === null ? "IN_PROGRESS" : "DONE";
}

export function setupResponse(
  db: Db,
  manifest: Manifest | undefined,
  today: string,
): z.input<typeof SetupResponse> {
  const { start } = getAppSettings(db);
  const accounts = accountSummaries(db, manifest, today);
  return {
    state: setupState(start, accounts.length),
    start,
    accounts,
    archived: archivedAccounts(db),
  };
}

/**
 * `PUT /api/setup`: elegir (o cambiar, mientras se empieza) cómo se empieza. Si cambia la fecha de
 * corte, las cuentas que se abrían con la anterior y aún no tienen movimientos pasan a la nueva.
 */
export function putSetup(db: Db, put: SetupPutInput, ctx: { now: string; today: string }): void {
  const { start } = getAppSettings(db);
  if (start?.finishedAt != null) {
    throw conflict("Ya empezaste: la forma de empezar no se cambia después.");
  }
  if (put.cutoffDate !== null && put.cutoffDate >= ctx.today) {
    throw invalid("La fecha de los saldos no puede ser de un día que aún no ha terminado.");
  }
  const cutoffDate = put.mode === "FROM_ZERO" ? put.cutoffDate : null;
  const old = start?.cutoffDate ?? null;
  if (old !== null && cutoffDate !== null && old !== cutoffDate) {
    for (const row of setupRows(db)) {
      if (row.openingKind !== "CUTOFF" || hasMovements(db, row.accountId)) continue;
      db.prepare("UPDATE accounts SET opening_date = ? WHERE id = ? AND opening_date = ?").run(
        nextDay(cutoffDate),
        row.accountId,
        nextDay(old),
      );
      followFund(db, row.accountId);
    }
  }
  saveStart(db, { mode: put.mode, cutoffDate, finishedAt: null }, ctx.now);
}

/** `POST /api/setup/finish`: hace falta haber elegido cómo empezar y tener al menos una cuenta. */
export function finishSetup(db: Db, manifest: Manifest | undefined, now: string): void {
  const { start } = getAppSettings(db);
  if (start === null) throw conflict("Primero elige cómo quieres empezar.");
  if (start.finishedAt !== null) return;
  if (accountSummaries(db, manifest).length === 0) {
    throw conflict("Añade al menos una cuenta antes de terminar.");
  }
  saveStart(db, { ...start, finishedAt: now }, now);
}
