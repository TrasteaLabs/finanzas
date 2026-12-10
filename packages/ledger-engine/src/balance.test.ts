import type { Account, JournalEntry } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import {
  assertBalanced,
  balances,
  effectiveDate,
  InvalidEntryError,
  sumSplits,
  UnbalancedEntryError,
} from "./balance";

const cuenta: Account = {
  id: "acc_caixa",
  name: "CaixaBank",
  type: "ASSET",
  currency: "EUR",
  openingBalanceCents: 100_00,
  openingDate: "2026-01-01",
  archived: false,
};
const super_: Account = {
  id: "acc_super",
  name: "Supermercados",
  type: "EXPENSE",
  currency: "EUR",
  openingBalanceCents: 0,
  openingDate: "2026-01-01",
  archived: false,
};

function compra(
  id: string,
  cents: number,
  status: JournalEntry["status"] = "POSTED",
): JournalEntry {
  return {
    id,
    type: "WITHDRAWAL",
    status,
    occurredAt: "2026-01-10T18:40:00Z",
    settledDate: "2026-01-12",
    description: "MERCADONA",
    stagingEventIds: [],
    splits: [
      { accountId: "acc_caixa", amountCents: -cents },
      { accountId: "acc_super", amountCents: cents },
    ],
  };
}

describe("assertBalanced", () => {
  it("acepta un asiento que suma cero", () => {
    expect(() => assertBalanced(compra("e1", 84_20))).not.toThrow();
    expect(sumSplits(compra("e1", 84_20))).toBe(0);
  });

  it("rechaza un asiento descuadrado con el importe del descuadre", () => {
    const e = compra("e2", 10_00);
    e.splits[1] = { accountId: "acc_super", amountCents: 9_99 };
    expect(() => assertBalanced(e)).toThrow(UnbalancedEntryError);
    try {
      assertBalanced(e);
    } catch (err) {
      expect((err as UnbalancedEntryError).sumCents).toBe(-1);
      expect((err as UnbalancedEntryError).entryId).toBe("e2");
    }
  });
});

describe("assertBalanced: forma del asiento", () => {
  it("rechaza asientos con menos de 2 apuntes", () => {
    const e = compra("e3", 0);
    e.splits = [{ accountId: "acc_caixa", amountCents: 0 }];
    expect(() => assertBalanced(e)).toThrow(InvalidEntryError);
  });

  it("rechaza importes que no son céntimos enteros", () => {
    const e = compra("e4", 0);
    e.splits = [
      { accountId: "acc_caixa", amountCents: -0.5 },
      { accountId: "acc_super", amountCents: 0.5 },
    ];
    expect(() => assertBalanced(e)).toThrow(/no entero/);
  });
});

describe("balances", () => {
  it("ignora los apuntes anteriores a la fecha de apertura de cada cuenta", () => {
    const abierta = { ...cuenta, openingDate: "2026-01-12" };
    const antes = compra("e0", 50_00);
    antes.settledDate = "2026-01-11";
    const b = balances([abierta, super_], [antes, compra("e1", 20_00)]);
    expect(b.get("acc_caixa")).toBe(80_00); // solo e1 (día 12); e0 ya está en la apertura
    expect(b.get("acc_super")).toBe(70_00); // super_ abrió el día 1: cuenta los dos
  });

  it("empezar de cero (018): la apertura es el día siguiente al corte, y ese día ya cuenta", () => {
    // Saldo a 31 de octubre → la cuenta se abre el 1 de noviembre.
    const deCero = { ...cuenta, openingDate: "2026-11-01" };
    const delCorte = compra("e0", 50_00);
    delCorte.settledDate = "2026-10-31";
    const delDiaSiguiente = compra("e1", 20_00);
    delDiaSiguiente.settledDate = "2026-11-01";
    const b = balances([deCero], [delCorte, delDiaSiguiente]);
    expect(b.get("acc_caixa")).toBe(80_00);
    // Y el saldo de la víspera de la apertura es el de partida.
    expect(balances([deCero], [delCorte, delDiaSiguiente], "2026-10-31").get("acc_caixa")).toBe(
      100_00,
    );
  });

  it("parte del saldo de apertura y aplica solo asientos asentados", () => {
    const b = balances([cuenta, super_], [compra("e1", 20_00), compra("e2", 5_00, "DRAFT")]);
    expect(b.get("acc_caixa")).toBe(80_00);
    expect(b.get("acc_super")).toBe(20_00);
  });

  it("cuenta también los conciliados e ignora cuentas no listadas", () => {
    const b = balances([cuenta], [compra("e1", 20_00, "RECONCILED")]);
    expect(b.get("acc_caixa")).toBe(80_00);
    expect(b.has("acc_super")).toBe(false);
  });

  it("respeta la fecha de corte usando la fecha de liquidación", () => {
    const b = balances([cuenta], [compra("e1", 20_00)], "2026-01-11");
    expect(b.get("acc_caixa")).toBe(100_00);
    const b2 = balances([cuenta], [compra("e1", 20_00)], "2026-01-12");
    expect(b2.get("acc_caixa")).toBe(80_00);
  });

  it("usa occurredAt cuando no hay fecha de liquidación", () => {
    const e = compra("e1", 20_00);
    delete e.settledDate;
    expect(effectiveDate(e)).toBe("2026-01-10");
    expect(balances([cuenta], [e], "2026-01-10").get("acc_caixa")).toBe(80_00);
  });

  it("no calcula saldos sobre asientos descuadrados", () => {
    const e = compra("e1", 20_00);
    e.splits[1] = { accountId: "acc_super", amountCents: 0 };
    expect(() => balances([cuenta], [e])).toThrow(UnbalancedEntryError);
  });
});
