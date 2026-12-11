/**
 * La hoja de un movimiento (encargo 014, bloque 6): «solo este» frente a «todos los de este
 * comercio», editar o quitar la regla que puso la categoría y marcar un traspaso. Datos inventados.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { movement, NOW, openBillsDb } from "../bills/test-support";
import type { Db } from "../db/db";
import { loadEntry, updateEntry } from "../import/ledger";
import { counter } from "../loans/test-support";
import { dashboard } from "./dashboard";
import { getEntrySummary, withChanges } from "./entries";
import {
  markTransfer,
  merchantImpact,
  recategorizeRule,
  ruleImpact,
  unmarkTransfer,
} from "./entry-edit";
import { createReimbursement } from "./reimbursements";
import { confirmExactTransfers, correctEntry } from "./review";
import { deleteRule, getRule } from "./rules";
import { confirmTransfer, proposeTransfers } from "./transfers";

let db: Db;
const newRuleId = counter("regla");
const opts = { applyToGroup: true, now: NOW, newRuleId };
beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

const category = (id: string) => getEntrySummary(db, id).categoryId;

/** Tres cargos del mismo comercio: el primero crea la regla y la aplica a los otros dos. */
function threeOfAKind() {
  const a = movement(db, "2026-11-03", -1299, "STREAMING INVENTADO");
  const b = movement(db, "2026-10-03", -1299, "STREAMING INVENTADO");
  const c = movement(db, "2026-09-03", -1299, "STREAMING INVENTADO");
  const { rule } = correctEntry(db, a, "suscripciones", opts);
  return { a, b, c, ruleId: rule?.id as string };
}

describe("solo este frente a todos los de este comercio", () => {
  it("«solo este» cambia uno y no toca la regla", () => {
    const { a, b, ruleId } = threeOfAKind();
    expect(category(b)).toBe("suscripciones");
    const r = correctEntry(db, a, "ocio-viajes", { ...opts, createRule: false });
    expect(r).toMatchObject({ rule: null, appliedCount: 0 });
    expect(category(a)).toBe("ocio-viajes");
    expect(category(b)).toBe("suscripciones");
    expect(getRule(db, ruleId).action.categoryId).toBe("suscripciones");
  });

  it("«todos» cambia los del comercio ya clasificados por la regla y respeta los puestos a mano", () => {
    const { a, b, c, ruleId } = threeOfAKind();
    // El tercero es una excepción puesta a mano.
    correctEntry(db, c, "ocio-viajes", { ...opts, createRule: false });
    expect(merchantImpact(db, a)).toEqual({
      merchant: "STREAMING INVENTADO",
      others: 1,
      manual: 1,
      ruleId,
    });
    const r = correctEntry(db, a, "compras", { ...opts, allOfMerchant: true });
    expect(r.appliedCount).toBe(1);
    expect([category(a), category(b), category(c)]).toEqual(["compras", "compras", "ocio-viajes"]);
    expect(getRule(db, ruleId).action.categoryId).toBe("compras");
    // Sin «todos», la regla solo alcanza a los que no tenían categoría.
    correctEntry(db, a, "casa", opts);
    expect(category(b)).toBe("compras");
  });

  it("«todos» no saca de Préstamos las compensaciones que puso el préstamo", () => {
    const { a, b } = threeOfAKind();
    const entry = loadEntry(db, b);
    if (!entry) throw new Error("sin asiento");
    updateEntry(db, withChanges(entry, { categoryId: "prestamos", categorySource: "RULE" }));
    expect(merchantImpact(db, a).others).toBe(1);
    correctEntry(db, a, "compras", { ...opts, allOfMerchant: true });
    expect(category(b)).toBe("prestamos");
  });

  it("sin comercio legible no hay «todos»; un traspaso tampoco", () => {
    const raro = movement(db, "2026-11-03", -500, "1234 5678");
    expect(merchantImpact(db, raro)).toEqual({
      merchant: null,
      others: 0,
      manual: 0,
      ruleId: null,
    });
    const x = movement(db, "2026-11-04", -500, "TIENDA INVENTADA");
    markTransfer(db, x, NOW);
    expect(merchantImpact(db, x)).toMatchObject({ others: 0, ruleId: null });
  });
});

describe("la regla que puso la categoría", () => {
  it("dice a cuántos afecta, cambia de categoría con ellos y, al quitarla, conservan la suya", () => {
    const { b, c, ruleId } = threeOfAKind();
    expect(ruleImpact(db, ruleId).entries).toBe(2);
    expect(recategorizeRule(db, ruleId, "casa")).toBe(2);
    expect([category(b), category(c)]).toEqual(["casa", "casa"]);
    expect(getRule(db, ruleId).action.categoryId).toBe("casa");
    expect(() => recategorizeRule(db, ruleId, "no-existe")).toThrow(/No existe/);
    deleteRule(db, ruleId);
    expect([category(b), category(c)]).toEqual(["casa", "casa"]);
    expect(getEntrySummary(db, b).ruleId).toBeNull();
  });
});

describe("marcar un traspaso entre cuentas propias", () => {
  it("sale del gasto; al desmarcarlo vuelve y pasa por las reglas", () => {
    const { a, b } = threeOfAKind();
    const before = dashboard(db, "2026-10").totals.expenseCents;
    expect(markTransfer(db, b, NOW)).toMatchObject({ type: "TRANSFER", categoryId: null });
    expect(dashboard(db, "2026-10").totals.expenseCents).toBe(before - 1299);
    expect(() => markTransfer(db, b, NOW)).toThrow(/Ya es un traspaso/);
    const back = unmarkTransfer(db, b, NOW);
    expect(back).toMatchObject({ type: "WITHDRAWAL", categoryId: "suscripciones" });
    expect(dashboard(db, "2026-10").totals.expenseCents).toBe(before);
    expect(() => unmarkTransfer(db, a, NOW)).toThrow(/No es un traspaso/);
  });

  it("un ingreso desmarcado vuelve a ser ingreso", () => {
    const x = movement(db, "2026-11-04", 5000, "INGRESO INVENTADO");
    markTransfer(db, x, NOW);
    expect(unmarkTransfer(db, x, NOW).type).toBe("DEPOSIT");
  });

  it("no desmarca un traspaso que va contra otra cuenta (fondo, préstamo)", () => {
    const x = movement(db, "2026-11-04", -10000, "APORTACION INVENTADA");
    markTransfer(db, x, NOW);
    const entry = loadEntry(db, x);
    const [own, counterpart] = entry?.splits ?? [];
    if (!entry || !own || !counterpart) throw new Error("sin asiento");
    // Como una aportación al fondo: la contrapartida es la cuenta del fondo, no la puente.
    updateEntry(
      db,
      withChanges(entry, { splits: [own, { ...counterpart, accountId: own.accountId }] }),
    );
    expect(() => unmarkTransfer(db, x, NOW)).toThrow(/no lo marcaste a mano/);
    expect(getEntrySummary(db, x).type).toBe("TRANSFER");
  });

  it("no desmarca un traspaso puesto por una regla (aportación, par confirmado)", () => {
    const x = movement(db, "2026-11-04", -10000, "APORTACION INVENTADA");
    markTransfer(db, x, NOW);
    const entry = loadEntry(db, x);
    if (!entry) throw new Error("sin asiento");
    // Contra la puente, pero con la explicación de una regla de aportación: su otra pata seguiría.
    updateEntry(db, withChanges(entry, { explanation: "Aportación al fondo inventada." }));
    expect(() => unmarkTransfer(db, x, NOW)).toThrow(/no lo marcaste a mano/);
  });

  it("una transferencia con una pata enganchada a una devolución no se confirma", () => {
    const cena = movement(db, "2026-11-08", -4000, "CENA INVENTADA", { category: "restaurantes" });
    const bizum = movement(db, "2026-11-09", 4000, "BIZUM DE MARTA");
    createReimbursement(db, { incomeEntryId: bizum, expenseEntryId: cena }, { id: "r1", now: NOW });
    const acc = loadEntry(db, cena)?.splits[0]?.accountId as string;
    db.prepare(
      `INSERT INTO transfer_candidates (id, outgoing_entry_id, incoming_entry_id, from_account_id,
         to_account_id, amount_cents, business_days_apart, status, created_at)
       VALUES ('tc_x', ?, ?, ?, ?, 4000, 0, 'PROPOSED', ?)`,
    ).run(cena, bizum, acc, acc, NOW);
    expect(() => confirmTransfer(db, "tc_x", NOW)).toThrow(/atado como devolución/);
    expect(confirmExactTransfers(db, NOW)).toBe(0);
    expect(proposeTransfers(db, NOW)).toBe(0);
  });

  it("con una devolución enganchada, primero hay que quitarla", () => {
    const cena = movement(db, "2026-11-08", -4000, "CENA INVENTADA", { category: "restaurantes" });
    const bizum = movement(db, "2026-11-09", 2000, "BIZUM DE MARTA");
    createReimbursement(db, { incomeEntryId: bizum, expenseEntryId: cena }, { id: "r1", now: NOW });
    expect(() => markTransfer(db, cena, NOW)).toThrow(/atado como devolución/);
    expect(() => markTransfer(db, bizum, NOW)).toThrow(/atado como devolución/);
  });
});
