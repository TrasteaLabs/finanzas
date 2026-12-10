import type { Account, JournalEntry } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import { detectTransfers } from "./transfers";

function cuenta(id: string, type: Account["type"]): Account {
  return {
    id,
    name: id,
    type,
    currency: "EUR",
    openingBalanceCents: 0,
    openingDate: "2026-01-01",
    archived: false,
  };
}

const accounts = [
  cuenta("bbva", "ASSET"),
  cuenta("ahorro", "ASSET"),
  cuenta("myinv", "ASSET"),
  cuenta("tarjeta", "LIABILITY"),
  cuenta("sin_cat", "EXPENSE"),
  cuenta("ingresos", "REVENUE"),
];

/** Movimiento de `cents` en la cuenta propia `acc` contra una genérica. */
function mov(
  id: string,
  acc: string,
  cents: number,
  date: string,
  extra: Partial<JournalEntry> = {},
): JournalEntry {
  return {
    id,
    type: cents < 0 ? "WITHDRAWAL" : "DEPOSIT",
    status: "POSTED",
    occurredAt: `${date}T00:00:00Z`,
    settledDate: date,
    description: id,
    stagingEventIds: [],
    splits: [
      { accountId: acc, amountCents: cents },
      { accountId: cents < 0 ? "sin_cat" : "ingresos", amountCents: -cents },
    ],
    ...extra,
  };
}

describe("detectTransfers", () => {
  it("empareja misma cantidad, signo opuesto y cuentas propias distintas", () => {
    const pairs = detectTransfers(
      [mov("sale", "bbva", -200_00, "2026-01-09"), mov("entra", "ahorro", 200_00, "2026-01-12")],
      { accounts },
    );
    expect(pairs).toEqual([
      {
        outgoingEntryId: "sale",
        incomingEntryId: "entra",
        fromAccountId: "bbva",
        toAccountId: "ahorro",
        amountCents: 200_00,
        businessDaysApart: 1,
      },
    ]);
  });

  it("también si la entrada aparece antes que la salida y con cuentas de pasivo", () => {
    const pairs = detectTransfers(
      [mov("entra", "tarjeta", 50_00, "2026-01-05"), mov("sale", "bbva", -50_00, "2026-01-07")],
      { accounts },
    );
    expect(pairs.map((p) => [p.outgoingEntryId, p.incomingEntryId, p.businessDaysApart])).toEqual([
      ["sale", "entra", 2],
    ]);
  });

  it("no empareja importes distintos, mismo signo ni la misma cuenta", () => {
    // a–b: importe distinto; a–c: mismo signo; a–d: misma cuenta. Solo vale c–d.
    const pairs = detectTransfers(
      [
        mov("a", "bbva", -200_00, "2026-01-09"),
        mov("b", "ahorro", 199_99, "2026-01-09"),
        mov("c", "ahorro", -200_00, "2026-01-09"),
        mov("d", "bbva", 200_00, "2026-01-09"),
      ],
      { accounts },
    );
    expect(pairs.map((p) => [p.outgoingEntryId, p.incomingEntryId])).toEqual([["c", "d"]]);
  });

  it("respeta el máximo de días hábiles (4 por defecto, configurable)", () => {
    // Lunes 5 → viernes 9 = 4 hábiles; lunes 5 → lunes 12 = 5 hábiles.
    const cerca = [mov("s", "bbva", -10_00, "2026-01-05"), mov("e", "ahorro", 10_00, "2026-01-09")];
    const lejos = [mov("s", "bbva", -10_00, "2026-01-05"), mov("e", "ahorro", 10_00, "2026-01-12")];
    expect(detectTransfers(cerca, { accounts })).toHaveLength(1);
    expect(detectTransfers(lejos, { accounts })).toHaveLength(0);
    expect(detectTransfers(lejos, { accounts, maxBusinessDays: 5 })).toHaveLength(1);
    expect(detectTransfers(cerca, { accounts, maxBusinessDays: 0 })).toHaveLength(0);
  });

  it("ignora borradores, pendientes, transferencias ya hechas y asientos sin una sola cuenta propia", () => {
    const yaTransfer: JournalEntry = {
      ...mov("t", "bbva", -10_00, "2026-01-05"),
      type: "TRANSFER",
    };
    const dosPropias: JournalEntry = {
      ...mov("dp", "bbva", -10_00, "2026-01-05"),
      splits: [
        { accountId: "bbva", amountCents: -10_00 },
        { accountId: "myinv", amountCents: 10_00 },
      ],
    };
    const ningunaPropia: JournalEntry = {
      ...mov("np", "bbva", -10_00, "2026-01-05"),
      splits: [
        { accountId: "sin_cat", amountCents: -10_00 },
        { accountId: "ingresos", amountCents: 10_00 },
      ],
    };
    const entries = [
      mov("borrador", "bbva", -10_00, "2026-01-05", { status: "DRAFT" }),
      mov("pend", "bbva", -10_00, "2026-01-05", { status: "PENDING_REVIEW" }),
      yaTransfer,
      dosPropias,
      ningunaPropia,
      mov("cero", "bbva", 0, "2026-01-05"),
      mov("entra", "ahorro", 10_00, "2026-01-05"),
    ];
    expect(detectTransfers(entries, { accounts })).toEqual([]);
  });

  it("acepta asientos conciliados y usa la fecha de liquidación", () => {
    const sale = mov("sale", "bbva", -10_00, "2026-01-05", {
      status: "RECONCILED",
      occurredAt: "2025-12-01T00:00:00Z",
    });
    expect(detectTransfers([sale, mov("e", "ahorro", 10_00, "2026-01-05")], { accounts })).toEqual([
      expect.objectContaining({ businessDaysApart: 0 }),
    ]);
  });

  it("cada asiento entra en un solo par y gana el más cercano en fecha", () => {
    const pairs = detectTransfers(
      [
        mov("s1", "bbva", -100_00, "2026-01-05"),
        mov("s2", "myinv", -100_00, "2026-01-07"),
        mov("e1", "ahorro", 100_00, "2026-01-07"),
        mov("e2", "ahorro", 100_00, "2026-01-08"),
      ],
      { accounts },
    );
    // s2–e1 (0 días) es el más cercano; después s1–e2 (3 días).
    expect(pairs.map((p) => `${p.outgoingEntryId}-${p.incomingEntryId}`)).toEqual([
      "s1-e2",
      "s2-e1",
    ]);
  });

  it("a igualdad de días hábiles desempata por días naturales y luego por id", () => {
    // s_vie (viernes 9) → e_lunes (lunes 12): 1 hábil, 3 naturales.
    // s_sab (sábado 10) → e_lunes: 1 hábil, 2 naturales. Gana s_sab.
    const naturales = detectTransfers(
      [
        mov("s_vie", "bbva", -5_00, "2026-01-09"),
        mov("s_sab", "myinv", -5_00, "2026-01-10"),
        mov("e_lunes", "ahorro", 5_00, "2026-01-12"),
      ],
      { accounts },
    );
    expect(naturales.map((p) => p.outgoingEntryId)).toEqual(["s_sab"]);

    // Empate total: gana el id menor, de salida y de entrada.
    const ids = detectTransfers(
      [
        mov("s_b", "bbva", -5_00, "2026-01-09"),
        mov("s_a", "myinv", -5_00, "2026-01-09"),
        mov("e_b", "ahorro", 5_00, "2026-01-09"),
        mov("e_a", "tarjeta", 5_00, "2026-01-09"),
      ],
      { accounts },
    );
    expect(ids.map((p) => `${p.outgoingEntryId}-${p.incomingEntryId}`)).toEqual([
      "s_a-e_a",
      "s_b-e_b",
    ]);
  });

  it("rechaza un máximo de días inválido", () => {
    expect(() => detectTransfers([], { accounts, maxBusinessDays: -1 })).toThrow(RangeError);
    expect(() => detectTransfers([], { accounts, maxBusinessDays: 1.5 })).toThrow(RangeError);
  });
});
