/**
 * Las acciones sobre recibos (encargo 007, P2; H3, H5): añadir una propuesta o un movimiento,
 * editar, parar, unir, descartar y elegir la nómina. Todo vive en las tablas de Recibos: ninguna
 * acción escribe un asiento ni entra en la cola de Revisión.
 */
import type { BillPeriod } from "@finanzas/schema";
import { assignableCategory } from "../books/categories";
import { conflict, invalid, notFound } from "../books/errors";
import type { Undo } from "../books/undo";
import type { Db } from "../db/db";
import { readOutflow } from "./charges";
import { loadContext, proposalsOf } from "./month";
import {
  addBillKeys,
  addDismissal,
  type BillKey,
  type BillRecord,
  clearPayday,
  deleteBill,
  getBill,
  insertBill,
  listBills,
  listDismissals,
  removeDismissal,
  setPayday,
  updateBill,
} from "./store";

export interface BillsActionContext {
  today: string;
  now: string;
  newId: () => string;
}

/** Añade una «posible recibo» como recibo. 404 si ya no es una propuesta (otro dispositivo la añadió). */
export function acceptProposal(
  db: Db,
  key: string,
  bandCents: number,
  ctx: BillsActionContext,
): string {
  const p = proposalsOf(loadContext(db, ctx.today)).find(
    (x) => x.key === key && x.bandCents === bandCents,
  );
  if (!p) throw notFound("Esa propuesta ya no existe: puede que ya la hayas añadido o descartado.");
  const record: BillRecord = {
    id: ctx.newId(),
    name: p.name,
    kind: p.kind,
    accountId: p.accountId,
    period: p.period,
    anchorOn: p.anchorOn,
    amountCents: p.amountCents,
    variable: p.variable,
    origin: "DETECTED",
    pausedOn: null,
    createdAt: ctx.now,
    keys: [{ key: p.key, bandCents: p.bandCents }],
    categoryId: null,
  };
  insertBill(db, record);
  return record.id;
}

/** «Convertir en recibo» desde un movimiento, con el periodo que elige el usuario (de mensual a anual). */
export function createFromEntry(
  db: Db,
  entryId: string,
  period: BillPeriod,
  ctx: BillsActionContext,
): string {
  const charge = readOutflow(db, entryId);
  if (!charge) throw notFound(`No hay una salida de dinero con el id ${entryId}.`);
  if (charge.key === "")
    throw invalid("Ese movimiento no dice de dónde viene: no puedo reconocerlo.");
  const taken = loadContext(db, ctx.today).defs.some((d) =>
    d.keys.some(
      (k) =>
        k.key === charge.key &&
        (k.bandCents === 0 || Math.abs(charge.amountCents - k.bandCents) * 100 <= 25 * k.bandCents),
    ),
  );
  if (taken) throw conflict("Ese origen ya es un recibo.");
  const record: BillRecord = {
    id: ctx.newId(),
    name: charge.name,
    kind: charge.kind,
    accountId: charge.accountId,
    period,
    anchorOn: charge.date,
    amountCents: charge.amountCents,
    variable: false,
    origin: "MANUAL",
    pausedOn: null,
    createdAt: ctx.now,
    keys: [{ key: charge.key, bandCents: charge.amountCents }],
    categoryId: null,
  };
  insertBill(db, record);
  return record.id;
}

/** Cambia el nombre o el periodo, o para/reactiva un recibo (parado desde hoy, o en marcha). */
export function patchBill(
  db: Db,
  id: string,
  change: {
    name?: string | undefined;
    period?: BillPeriod | undefined;
    paused?: boolean | undefined;
    categoryId?: string | null | undefined;
  },
  ctx: BillsActionContext,
): void {
  const current = getBill(db, id);
  if (!current) throw notFound(`No existe el recibo ${id}.`);
  // Una categoría de gasto que exista y no esté archivada (014); `null` vuelve a la automática.
  if (change.categoryId != null) {
    const category = assignableCategory(db, change.categoryId);
    if (category.kind !== "EXPENSE") throw invalid("Un recibo va en una categoría de gasto.");
  }
  updateBill(db, id, {
    ...(change.categoryId !== undefined ? { categoryId: change.categoryId } : {}),
    ...(change.name !== undefined ? { name: change.name } : {}),
    ...(change.period !== undefined ? { period: change.period } : {}),
    ...(change.paused !== undefined
      ? { pausedOn: change.paused ? (current.pausedOn ?? ctx.today) : null }
      : {}),
  });
}

/** «Es el mismo que otro»: las claves del otro recibo pasan a este y el otro desaparece. */
export function mergeBills(db: Db, id: string, otherId: string): void {
  const a = getBill(db, id);
  const b = getBill(db, otherId);
  if (!a) throw notFound(`No existe el recibo ${id}.`);
  if (!b) throw notFound(`No existe el recibo ${otherId}.`);
  if (a.id === b.id) throw invalid("No se puede unir un recibo consigo mismo.");
  if (a.kind !== b.kind || a.accountId !== b.accountId) {
    throw invalid("Solo se pueden unir recibos del mismo tipo y de la misma cuenta.");
  }
  addBillKeys(db, a.id, b.keys);
  deleteBill(db, b.id);
}

const sameKey = (a: BillKey) => (b: BillKey) => a.key === b.key && a.bandCents === b.bandCents;

/**
 * Quita un recibo. Con `dismiss`, es «No es un recibo»: sus orígenes no vuelven a proponerse.
 * Devuelve cómo deshacerlo (023): el recibo vuelve entero, con su nombre, su categoría y sus
 * orígenes, y lo que ya estaba descartado antes sigue descartado.
 */
export function removeBill(db: Db, id: string, dismiss: boolean, ctx: BillsActionContext): Undo {
  const bill = getBill(db, id);
  if (!bill) throw notFound(`No existe el recibo ${id}.`);
  const dismissed = listDismissals(db);
  const added = dismiss ? bill.keys.filter((k) => !dismissed.some(sameKey(k))) : [];
  for (const k of added) addDismissal(db, k.key, k.bandCents, ctx.now);
  deleteBill(db, id);
  return () => {
    const taken = listBills(db).some((b) => b.keys.some((k) => bill.keys.some(sameKey(k))));
    if (taken) throw conflict("Ya no se puede deshacer: ese origen ya es de otro recibo.");
    insertBill(db, bill);
    for (const k of added) removeDismissal(db, k.key, k.bandCents);
  };
}

export function dismissProposal(
  db: Db,
  key: string,
  bandCents: number,
  ctx: BillsActionContext,
): void {
  addDismissal(db, key, bandCents, ctx.now);
}

export function undismissProposal(db: Db, key: string, bandCents: number): void {
  removeDismissal(db, key, bandCents);
}

/** Elige a mano cuál es la nómina (el origen de un ingreso que ya está en el libro). */
export function choosePayday(db: Db, key: string, ctx: BillsActionContext): void {
  const known = loadContext(db, ctx.today).incomes.some((i) => i.key === key);
  if (!known) throw invalid("No hay ningún ingreso con ese origen.");
  setPayday(db, key, ctx.now);
}

export function resetPayday(db: Db): void {
  clearPayday(db);
}
