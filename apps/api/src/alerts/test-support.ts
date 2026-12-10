/**
 * Ayudas para los tests de Avisos (encargo 008). No es código de producción. Todo es inventado: el
 * libro de Recibos (16 meses, ver `bills/test-support.ts`) con sus recibos ya dados de alta, más
 * un gasto de comida por categoría para el ritmo. Hoy es el domingo 15 de noviembre de 2026.
 */

import { acceptProposal } from "../bills/actions";
import { loadContext, proposalsOf } from "../bills/month";
import { BANK, movement, NOW, openBillsDb, seedLedger, TODAY } from "../bills/test-support";
import type { Db } from "../db/db";

export { BANK, NOW, TODAY };

let n = 0;
const act = () => ({ today: TODAY, now: NOW, newId: () => `ab${++n}` });

/** Agosto a octubre: 150 € de comida hasta el día 15 de cada mes; noviembre: 450 €. */
export function spendingLedger(db: Db): string {
  for (const month of ["2026-08", "2026-09", "2026-10"]) {
    movement(db, `${month}-05`, -10000, "COMPRA SUPER UNO", { category: "supermercado" });
    movement(db, `${month}-12`, -5000, "COMPRA RESTAURANTE UNO", { category: "restaurantes" });
  }
  const big = movement(db, "2026-11-05", -40000, "COMPRA SUPER GRANDE", {
    category: "supermercado",
  });
  movement(db, "2026-11-12", -5000, "COMPRA RESTAURANTE DOS", { category: "restaurantes" });
  return big;
}

/** El libro de Recibos con todos sus recibos dados de alta y el gasto de comida. */
export function openAlertsDb(): { db: Db; big: string } {
  const db = openBillsDb();
  seedLedger(db);
  for (const p of proposalsOf(loadContext(db, TODAY)))
    acceptProposal(db, p.key, p.bandCents, act());
  return { db, big: spendingLedger(db) };
}

/** Las claves, tipos y estados guardados, por clave. */
export function rows(db: Db): Array<{ key: string; type: string; state: string }> {
  return db.prepare("SELECT key, type, state FROM alerts ORDER BY key").all() as unknown as Array<{
    key: string;
    type: string;
    state: string;
  }>;
}

/** Cuántas filas hay en las tablas del libro y la cola: Avisos no las toca. */
export function ledgerCounts(db: Db): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of [
    "journal_entries",
    "splits",
    "staging_events",
    "transfer_candidates",
    "bills",
    "panel_sentences",
  ]) {
    out[t] = (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
  }
  return out;
}

/** Un instante de Madrid (invierno, UTC+1) a una hora dada de `date`. */
export const at = (date: string, time = "10:00") => `${date}T${time}:00+01:00`;
