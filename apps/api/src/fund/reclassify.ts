/**
 * H6 (encargo 003, P2): las compras del fondo que ya estaban importadas pasan a ser aportaciones
 * (`TRANSFER` a `myinvestor-fondo`). Es un paso de datos único, con código y no SQL suelto porque
 * cada asiento tiene que pasar por `assertBalanced` (R7, `updateEntry`).
 *
 *  1. Si no hay nada que cambiar, solo se apunta el paso.
 *  2. Antes de tocar nada, una copia de la base (`VACUUM INTO`). Si falla, se para sin cambiar nada
 *     y sin apuntar el paso: el siguiente arranque lo intenta otra vez.
 *  3. En una transacción: cada compra se reescribe; una con categoría puesta a mano no se pisa:
 *     queda como propuesta en `fund_reclass_proposals` y sale en la cola.
 *  4. Se apunta en `data_steps` con cuántas se cambiaron y cuántas se proponen.
 *
 * Idempotente: con el paso apuntado no hace nada.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Db, inTransaction } from "../db/db";
import { loadEntry, updateEntry } from "../import/ledger";
import { FUND } from "./config";
import { asFundContribution, isFundPurchase } from "./movements";
import { ensureFundAccount } from "./setup";

export const RECLASSIFY_STEP = "reclassify-fund-history";
export const BACKUP_FILE = "finanzas.antes-003.sqlite";

export interface ReclassifyResult {
  /** `true` si el paso ya estaba hecho (o no se puede hacer aún) y no se ha tocado nada. */
  skipped: boolean;
  changed: number;
  proposed: number;
  /** Por qué no se hizo, si la copia de la base falló (el arranque lo cuenta y sigue). */
  error?: string;
}

export function reclassifyFundHistory(
  db: Db,
  options: { backupDir: string; now: string },
): ReclassifyResult {
  const done = db.prepare("SELECT 1 FROM data_steps WHERE name = ?").get(RECLASSIFY_STEP);
  // Sin el fondo dado de alta (aún no hay cuenta de MyInvestor) no hay nada que reclasificar.
  if (done !== undefined || !ensureFundAccount(db))
    return { skipped: true, changed: 0, proposed: 0 };

  const ids = (
    db
      .prepare(
        "SELECT entry_id AS id FROM splits WHERE position = 0 AND account_id = ? AND amount_cents < 0 ORDER BY entry_id",
      )
      .all(FUND.cashAccountId) as unknown as Array<{ id: string }>
  ).map((r) => r.id);
  const purchases = ids.flatMap((id) => {
    const entry = loadEntry(db, id);
    return entry && isFundPurchase(entry) ? [entry] : [];
  });

  if (purchases.length > 0) {
    // Una copia ya existente es de antes del paso (el paso solo se apunta al acabar): vale.
    const target = join(options.backupDir, BACKUP_FILE);
    try {
      if (!existsSync(target)) db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return {
        skipped: true,
        changed: 0,
        proposed: 0,
        error: `No se pudo hacer la copia: ${reason}`,
      };
    }
  }

  let changed = 0;
  let proposed = 0;
  inTransaction(db, () => {
    const propose = db.prepare(
      `INSERT INTO fund_reclass_proposals (id, entry_id, status, created_at)
       VALUES (?, ?, 'PROPOSED', ?) ON CONFLICT (entry_id) DO NOTHING`,
    );
    for (const entry of purchases) {
      if (entry.categorySource === "MANUAL") {
        propose.run(`fr_${entry.id}`, entry.id, options.now);
        proposed++;
      } else {
        updateEntry(db, asFundContribution(entry, options.now));
        changed++;
      }
    }
    db.prepare("INSERT INTO data_steps (name, done_at, detail) VALUES (?, ?, ?)").run(
      RECLASSIFY_STEP,
      options.now,
      JSON.stringify({ changed, proposed }),
    );
  });
  return { skipped: false, changed, proposed };
}
