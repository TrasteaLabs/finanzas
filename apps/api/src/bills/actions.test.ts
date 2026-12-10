/** Las acciones de Recibos (encargo 007, P2; H3): se guardan en sus tablas y no tocan el libro. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/db";
import { rowCounts } from "../server/test-support";
import {
  acceptProposal,
  choosePayday,
  createFromEntry,
  dismissProposal,
  mergeBills,
  patchBill,
  removeBill,
  resetPayday,
  undismissProposal,
} from "./actions";
import { billDetail } from "./detail";
import { loadContext, proposalsOf } from "./month";
import { getBill, getPayday, listBills } from "./store";
import { movement, NOW, openBillsDb, seedLedger, TODAY } from "./test-support";

let db: Db;
let n = 0;
const ctx = () => ({ today: TODAY, now: NOW, newId: () => `b${++n}` });
const proposals = () => proposalsOf(loadContext(db, TODAY));

beforeEach(() => {
  db = openBillsDb();
  seedLedger(db);
});
afterEach(() => db.close());

describe("añadir", () => {
  it("una propuesta pasa a ser recibo, con sus claves, y deja de proponerse; el libro no cambia", () => {
    const before = rowCounts(db);
    const id = acceptProposal(db, "FORMA GIMNASIO", 3500, ctx());
    expect(getBill(db, id)).toMatchObject({
      name: "Gimnasio forma",
      origin: "DETECTED",
      period: "MONTHLY",
      keys: [{ key: "FORMA GIMNASIO", bandCents: 3500 }],
    });
    expect(proposals().some((p) => p.key === "FORMA GIMNASIO")).toBe(false);
    const after = rowCounts(db);
    expect({ ...after, bills: 0, bill_keys: 0 }).toEqual({ ...before, bills: 0, bill_keys: 0 });
  });

  it("una propuesta que ya no existe da 404", () => {
    acceptProposal(db, "FORMA GIMNASIO", 3500, ctx());
    expect(() => acceptProposal(db, "FORMA GIMNASIO", 3500, ctx())).toThrow(/ya no existe/);
  });

  it("desde un movimiento («Convertir en recibo»), con el periodo elegido", () => {
    const entry = movement(db, "2026-09-20", -12000, "SEGURO ANUAL HOGAR CASA SA");
    const id = createFromEntry(db, entry, "ANNUAL", ctx());
    expect(getBill(db, id)).toMatchObject({
      origin: "MANUAL",
      period: "ANNUAL",
      amountCents: 12000,
    });
    expect(() => createFromEntry(db, entry, "ANNUAL", ctx())).toThrow(/ya es un recibo/);
    // Un cargo del mismo origen a menos de un 25 % del importe del recibo ya es de ese recibo.
    const near = movement(db, "2026-10-20", -10000, "SEGURO ANUAL HOGAR CASA SA");
    expect(() => createFromEntry(db, near, "ANNUAL", ctx())).toThrow(/ya es un recibo/);
  });

  it("un movimiento que no existe, o que no es una salida, da 404", () => {
    expect(() => createFromEntry(db, "no-existe", "MONTHLY", ctx())).toThrow(/No hay una salida/);
    const income = movement(db, "2026-09-20", 5000, "INGRESO CUALQUIERA");
    expect(() => createFromEntry(db, income, "MONTHLY", ctx())).toThrow(/No hay una salida/);
  });

  it("un movimiento sin origen reconocible se rechaza", () => {
    const entry = movement(db, "2026-09-21", -1000, "0000 1111");
    expect(() => createFromEntry(db, entry, "MONTHLY", ctx())).toThrow(/de dónde viene/);
  });
});

describe("editar, parar, unir y quitar", () => {
  let gym: string;
  let phone: string;
  beforeEach(() => {
    gym = acceptProposal(db, "FORMA GIMNASIO", 3500, ctx());
    phone = acceptProposal(db, "MOVITEL TELECOM", 3990, ctx());
  });

  it("se renombra, se cambia el periodo y se para (desde hoy) y reactiva", () => {
    patchBill(db, gym, { name: "Gym", period: "QUARTERLY" }, ctx());
    expect(getBill(db, gym)).toMatchObject({ name: "Gym", period: "QUARTERLY" });
    patchBill(db, gym, { paused: true }, ctx());
    expect(getBill(db, gym)?.pausedOn).toBe(TODAY);
    patchBill(db, gym, { paused: true }, { ...ctx(), today: "2026-12-01" });
    expect(getBill(db, gym)?.pausedOn).toBe(TODAY);
    patchBill(db, gym, { paused: false }, ctx());
    expect(getBill(db, gym)?.pausedOn).toBeNull();
    expect(() => patchBill(db, "nada", { name: "x" }, ctx())).toThrow(/No existe/);
  });

  it("unir pasa las claves del otro a este y borra el otro", () => {
    mergeBills(db, gym, phone);
    expect(listBills(db)).toHaveLength(1);
    expect(getBill(db, gym)?.keys.map((k) => k.key)).toEqual(["FORMA GIMNASIO", "MOVITEL TELECOM"]);
    expect(() => mergeBills(db, gym, gym)).toThrow(/consigo mismo/);
    expect(() => mergeBills(db, gym, "nada")).toThrow(/No existe/);
    const transfer = acceptProposal(db, "AHORRO CUENTA TRASPASO", 20000, ctx());
    expect(() => mergeBills(db, gym, transfer)).toThrow(/mismo tipo/);
    expect(() => mergeBills(db, "nada", gym)).toThrow(/No existe/);
  });

  it("quitar lo devuelve a propuestas; «no es un recibo» lo descarta", () => {
    removeBill(db, gym, false, ctx());
    expect(proposals().some((p) => p.key === "FORMA GIMNASIO")).toBe(true);
    const again = acceptProposal(db, "FORMA GIMNASIO", 3500, ctx());
    removeBill(db, again, true, ctx());
    expect(proposals().some((p) => p.key === "FORMA GIMNASIO")).toBe(false);
    expect(() => removeBill(db, "nada", false, ctx())).toThrow(/No existe/);
  });

  it("descartar una propuesta y deshacerlo", () => {
    dismissProposal(db, "LUZ SUR", 0, ctx());
    expect(proposals().some((p) => p.key === "LUZ SUR")).toBe(false);
    undismissProposal(db, "LUZ SUR", 0);
    expect(proposals().some((p) => p.key === "LUZ SUR")).toBe(true);
  });
});

describe("la hoja y la nómina", () => {
  it("la hoja trae los cargos (los enlazados marcados), los cambios y la media", () => {
    const id = acceptProposal(db, "MOVITEL TELECOM", 3990, ctx());
    const d = billDetail(db, id, TODAY);
    expect(d.charges.length).toBeLessThanOrEqual(24);
    expect(d.charges[0]).toMatchObject({ date: "2026-10-26", amountCents: 4290, linked: true });
    expect(d.changes).toHaveLength(1);
    expect(d.averageCents).toBeGreaterThan(3990);
    expect(d.keys).toEqual(["MOVITEL TELECOM"]);
    expect(d.origin).toBe("DETECTED");
    expect(() => billDetail(db, "nada", TODAY)).toThrow(/No existe/);
  });

  it("la hoja de un recibo recién creado desde un movimiento", () => {
    const entry = movement(db, "2026-09-20", -12000, "SEGURO ANUAL HOGAR CASA SA");
    const id = createFromEntry(db, entry, "ANNUAL", ctx());
    expect(billDetail(db, id, TODAY).charges).toHaveLength(1);
  });

  it("elegir la nómina exige un ingreso conocido; se puede volver a la automática", () => {
    expect(() => choosePayday(db, "NO EXISTE", ctx())).toThrow(/ningún ingreso/);
    choosePayday(db, "ALFA EMPRESA NOMINA", ctx());
    expect(getPayday(db)).toBe("ALFA EMPRESA NOMINA");
    resetPayday(db);
    expect(getPayday(db)).toBeNull();
  });
});
