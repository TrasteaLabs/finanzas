import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseStatementDetailed } from "../index";
import { normalizeTransactions } from "./index";

const tx = (over: Record<string, unknown> = {}) => ({
  entry_reference: "R1",
  booking_date: "2026-09-01",
  value_date: "2026-08-31",
  transaction_amount: { currency: "EUR", amount: "12.30" },
  credit_debit_indicator: "CRDT",
  status: "BOOK",
  remittance_information: ["Pago", "con tarjeta"],
  ...over,
});
const page = (...t: unknown[]) => ({ transactions: t, continuation_key: null });
const one = (over?: Record<string, unknown>) => {
  const r = normalizeTransactions(page(tx(over)));
  if (!r.ok) throw new Error(r.error);
  return r;
};

describe("normalizeTransactions", () => {
  it("convierte importes de texto a céntimos con el signo del indicador", () => {
    expect(one().movements[0]).toEqual({
      date: "2026-09-01",
      valueDate: "2026-08-31",
      amountCents: 1230,
      description: "Pago con tarjeta",
      externalId: "R1",
    });
    const d = one({
      transaction_amount: { currency: "EUR", amount: "0.01" },
      credit_debit_indicator: "DBIT",
    });
    expect(d.movements[0]?.amountCents).toBe(-1);
    const neg = one({
      transaction_amount: { currency: "EUR", amount: "-5.5" },
      credit_debit_indicator: "DBIT",
    });
    expect(neg.movements[0]?.amountCents).toBe(-550);
    const big = one({ transaction_amount: { currency: "EUR", amount: "1234567.89" } });
    expect(big.movements[0]?.amountCents).toBe(123456789);
  });

  it("ignora los pendientes (PDNG) y avisa de otros estados", () => {
    const r = normalizeTransactions(
      page(tx({ status: "PDNG" }), tx({ entry_reference: "R2" }), tx({ status: "CNCL" })),
    );
    expect(r.ok && r.movements.map((m) => m.externalId)).toEqual(["R2"]);
    expect(r.warnings.join()).toContain("pendientes");
    expect(r.warnings.join()).toContain("CNCL");
  });

  it("usa transaction_id si falta entry_reference, y avisa si no hay ninguno", () => {
    expect(one({ entry_reference: null, transaction_id: "T9" }).movements[0]?.externalId).toBe(
      "T9",
    );
    expect(one({ entry_reference: "", transaction_id: "T9" }).movements[0]?.externalId).toBe("T9");
    const r = one({ entry_reference: undefined });
    expect(r.movements[0]?.externalId).toBeUndefined();
    expect(r.warnings.join()).toContain("sin identificador");
  });

  it("avisa si el saldo posterior no está en EUR", () => {
    const r = one({ balance_after_transaction: { currency: "USD", amount: "1.00" } });
    expect(r.movements[0]?.balanceAfterCents).toBeUndefined();
    expect(r.warnings.join()).toContain("saldo posterior");
  });

  it("lee el saldo posterior si viene", () => {
    const r = one({ balance_after_transaction: { currency: "EUR", amount: "1573.16" } });
    expect(r.movements[0]?.balanceAfterCents).toBe(157316);
  });

  it("no mete en el libro una divisa que no es EUR y anota el importe original", () => {
    const r = normalizeTransactions(
      page(
        tx({ transaction_amount: { currency: "USD", amount: "10.00" } }),
        tx({
          entry_reference: "R2",
          credit_debit_indicator: "DBIT",
          exchange_rate: { instructed_amount: { currency: "USD", amount: "13.40" } },
        }),
      ),
    );
    expect(r.ok).toBe(true);
    expect(r.warnings.join()).toContain("USD");
    expect(r.movements).toHaveLength(1);
    expect(r.movements[0]?.description).toContain("importe original 13.40 USD");
    expect(r.movements[0]?.amountCents).toBe(-1230);
  });

  it("usa la contraparte o la nota si no hay concepto", () => {
    expect(
      one({
        remittance_information: null,
        credit_debit_indicator: "DBIT",
        creditor: { name: "Tienda" },
      }).movements[0]?.description,
    ).toBe("Tienda");
    expect(
      one({ remittance_information: [], debtor: { name: "Marta" } }).movements[0]?.description,
    ).toBe("Marta");
    expect(one({ remittance_information: [], note: "Nota" }).movements[0]?.description).toBe(
      "Nota",
    );
    expect(one({ remittance_information: [] }).movements[0]?.description).toBe("");
  });

  it("cae a value_date o transaction_date si falta booking_date", () => {
    expect(one({ booking_date: null }).movements[0]?.date).toBe("2026-08-31");
    expect(
      one({ booking_date: null, value_date: null, transaction_date: "2026-08-30" }).movements[0]
        ?.date,
    ).toBe("2026-08-30");
  });

  it("salta un movimiento ilegible con aviso sin tirar el resto", () => {
    const r = normalizeTransactions(
      page(
        tx({ transaction_amount: { currency: "EUR", amount: "abc" } }),
        tx({ booking_date: "2026-02-30" }),
        tx({ booking_date: null, value_date: null }),
        { foo: 1 },
        tx({ entry_reference: "OK" }),
      ),
    );
    expect(r.ok && r.movements.map((m) => m.externalId)).toEqual(["OK"]);
    expect(r.warnings).toHaveLength(4);
  });

  it("devuelve ok:false sin lanzar con JSON roto o de otra forma", () => {
    for (const bad of ["{no es json", "[]", "null", 42, undefined, { transactions: "x" }, {}]) {
      const r = normalizeTransactions(bad);
      expect(r.ok).toBe(false);
      expect(r.movements).toEqual([]);
    }
  });

  it("acepta el JSON como texto y deja los movimientos del más antiguo al más nuevo", () => {
    const r = normalizeTransactions(
      JSON.stringify(
        page(
          tx({ booking_date: "2026-09-03", entry_reference: "C" }),
          tx({ booking_date: "2026-09-01", entry_reference: "A" }),
        ),
      ),
    );
    expect(r.ok && r.movements.map((m) => m.externalId)).toEqual(["A", "C"]);
  });

  it("una página vacía es válida", () => {
    expect(normalizeTransactions(page())).toEqual({ ok: true, movements: [], warnings: [] });
  });
});

describe("fixtures sintéticos de Enable Banking", () => {
  const dir = new URL("../../../../fixtures/inventados/", import.meta.url);
  const xlsx = parseStatementDetailed(
    new Uint8Array(
      readFileSync(new URL("Movimientos cuenta personal ES0099990001000000000001.xlsx", dir)),
    ),
  ).movements;
  const slice = xlsx.filter((m) => m.date >= "2026-09-01" && m.date <= "2026-10-30");
  const load = (name: string) => {
    const r = normalizeTransactions(readFileSync(new URL(`enable-banking/${name}`, dir), "utf8"));
    if (!r.ok) throw new Error(r.error);
    return r;
  };

  it("el tramo del fixture de BBVA cubre dos meses", () => {
    expect(slice.length).toBeGreaterThan(100);
    expect(slice[0]?.date.slice(0, 7)).toBe("2026-09");
    expect(slice.at(-1)?.date.slice(0, 7)).toBe("2026-10");
  });

  for (const [name, withBalance] of [
    ["bbva-personal-con-saldo.json", true],
    ["bbva-personal-sin-saldo.json", false],
  ] as const) {
    it(`${name}: fechas e importes coinciden uno a uno con el fixture de BBVA`, () => {
      const r = load(name);
      expect(r.warnings).toEqual([]);
      expect(r.movements).toHaveLength(slice.length);
      r.movements.forEach((m, i) => {
        const x = slice[i];
        expect(m.date).toBe(x?.date);
        expect(m.valueDate).toBe(x?.valueDate);
        expect(m.amountCents).toBe(x?.amountCents);
        expect(m.balanceAfterCents).toBe(withBalance ? x?.balanceAfterCents : undefined);
        expect(m.externalId).toMatch(/^SYN\d{6}$/);
      });
      expect(new Set(r.movements.map((m) => m.externalId)).size).toBe(slice.length);
    });
  }
});
