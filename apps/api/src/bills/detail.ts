/**
 * La hoja de un recibo (encargo 007, P2; H6): su estado este mes, los cargos enlazados y los otros
 * del mismo origen, sus cambios de importe y la media.
 */
import { priceChanges } from "@finanzas/ledger-engine";
import type { BillDetail } from "@finanzas/schema";
import { notFound } from "../books/errors";
import type { Db } from "../db/db";
import { loadContext, rowsFor } from "./month";

/** Cuántos cargos enseña la hoja, los más recientes. */
const SHOWN_CHARGES = 24;

/** La hoja de un recibo; 404 si no existe. */
export function billDetail(db: Db, id: string, today: string): BillDetail {
  const ctx = loadContext(db, today);
  const rec = ctx.records.find((r) => r.id === id);
  if (!rec) throw notFound(`No existe el recibo ${id}.`);
  const month = rows(ctx, today);
  const row = [...month.bills, ...month.own].find((r) => r.id === id);
  if (!row) throw notFound(`No existe el recibo ${id}.`);
  const linked = ctx.linked.get(id) ?? [];
  const linkedIds = new Set(linked.map((c) => c.entryId));
  const keys = [...new Set(rec.keys.map((k) => k.key))];
  const related = ctx.charges.filter((c) => keys.includes(c.key));
  const amounts = linked.map((c) => c.amountCents);
  return {
    ...row,
    charges: related
      .map((c) => ({
        entryId: c.entryId,
        date: c.date,
        amountCents: c.amountCents,
        linked: linkedIds.has(c.entryId),
      }))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, SHOWN_CHARGES),
    changes: priceChanges(linked, rec.variable),
    averageCents:
      amounts.length === 0
        ? null
        : Math.floor(
            (2 * amounts.reduce((a, b) => a + b, 0) + amounts.length) / (2 * amounts.length),
          ),
    keys,
    origin: rec.origin,
  };
}

const rows = (ctx: Parameters<typeof rowsFor>[0], today: string) => rowsFor(ctx, today.slice(0, 7));
