/** Las tablas de Recibos (encargo 007, P2): lo guardado se lee igual y un recibo no es un asiento. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/db";
import {
  addBillKeys,
  addDismissal,
  type BillRecord,
  clearPayday,
  deleteBill,
  getBill,
  getPayday,
  insertBill,
  listBills,
  listDismissals,
  removeDismissal,
  setPayday,
  toDef,
  updateBill,
} from "./store";
import { NOW, openBillsDb } from "./test-support";

let db: Db;
beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

const record = (id: string, name: string, over: Partial<BillRecord> = {}): BillRecord => ({
  id,
  name,
  kind: "BILL",
  accountId: "banco",
  period: "MONTHLY",
  anchorOn: "2026-10-12",
  amountCents: 5000,
  variable: false,
  origin: "DETECTED",
  pausedOn: null,
  createdAt: NOW,
  keys: [{ key: "LUZ SUR", bandCents: 0 }],
  categoryId: null,
  ...over,
});

describe("recibos", () => {
  it("se guardan con sus claves y se leen por nombre", () => {
    insertBill(db, record("b2", "Teléfono", { keys: [{ key: "MOVITEL", bandCents: 3990 }] }));
    insertBill(db, record("b1", "Luz", { variable: true }));
    expect(listBills(db).map((b) => b.name)).toEqual(["Luz", "Teléfono"]);
    expect(getBill(db, "b1")).toMatchObject({
      variable: true,
      keys: [{ key: "LUZ SUR", bandCents: 0 }],
    });
    expect(getBill(db, "nada")).toBeUndefined();
  });

  it("la plantilla del motor lleva lo que necesita", () => {
    insertBill(db, record("b1", "Luz"));
    expect(toDef(getBill(db, "b1") as BillRecord)).toEqual({
      id: "b1",
      keys: [{ key: "LUZ SUR", bandCents: 0 }],
      period: "MONTHLY",
      anchorOn: "2026-10-12",
      amountCents: 5000,
      variable: false,
      pausedOn: null,
      createdAt: NOW,
    });
  });

  it("se cambian el nombre, el periodo y el parado; no se repiten claves; borrar quita las claves", () => {
    insertBill(db, record("b1", "Luz"));
    updateBill(db, "b1", { name: "Luz de casa", period: "ANNUAL", pausedOn: "2026-11-01" });
    expect(getBill(db, "b1")).toMatchObject({
      name: "Luz de casa",
      period: "ANNUAL",
      pausedOn: "2026-11-01",
    });
    updateBill(db, "b1", { pausedOn: null });
    updateBill(db, "b1", {});
    expect(getBill(db, "b1")?.pausedOn).toBeNull();
    addBillKeys(db, "b1", [
      { key: "LUZ SUR", bandCents: 0 },
      { key: "OTRA", bandCents: 10 },
    ]);
    expect(getBill(db, "b1")?.keys).toHaveLength(2);
    deleteBill(db, "b1");
    expect(listBills(db)).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM bill_keys").get()).toEqual({ n: 0 });
  });

  it("nunca escribe asientos", () => {
    insertBill(db, record("b1", "Luz"));
    expect(db.prepare("SELECT COUNT(*) AS n FROM journal_entries").get()).toEqual({ n: 0 });
  });
});

describe("descartes y nómina", () => {
  it("descartar y volver a proponer", () => {
    addDismissal(db, "X", 0, NOW);
    addDismissal(db, "X", 0, NOW);
    addDismissal(db, "A", 10, NOW);
    expect(listDismissals(db)).toEqual([
      { key: "A", bandCents: 10 },
      { key: "X", bandCents: 0 },
    ]);
    removeDismissal(db, "X", 0);
    expect(listDismissals(db)).toEqual([{ key: "A", bandCents: 10 }]);
  });

  it("la nómina elegida se guarda, se cambia y se quita", () => {
    expect(getPayday(db)).toBeNull();
    setPayday(db, "ALFA", NOW);
    setPayday(db, "BETA", NOW);
    expect(getPayday(db)).toBe("BETA");
    clearPayday(db);
    expect(getPayday(db)).toBeNull();
  });
});
