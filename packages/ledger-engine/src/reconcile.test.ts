import type { JournalEntry } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import { reconcileDraft } from "./reconcile";

/** Borrador de una notificación del móvil: pago en `merchant` el instante `at`. */
function borrador(merchant: string, cents: number, at: string, extra: Partial<JournalEntry> = {}) {
  const e: JournalEntry = {
    id: "draft1",
    type: "WITHDRAWAL",
    status: "DRAFT",
    occurredAt: at,
    description: merchant,
    stagingEventIds: ["st_android"],
    splits: [
      { accountId: "bbva", amountCents: -cents },
      { accountId: "sin_cat", amountCents: cents },
    ],
    ...extra,
  };
  return e;
}

/** Asiento del extracto del banco, liquidado el día `date`. */
function liquidado(
  merchant: string,
  cents: number,
  date: string,
  extra: Partial<JournalEntry> = {},
) {
  const e: JournalEntry = {
    id: "posted1",
    type: "WITHDRAWAL",
    status: "POSTED",
    occurredAt: `${date}T00:00:00Z`,
    settledDate: date,
    description: merchant,
    stagingEventIds: ["st_file"],
    splits: [
      { accountId: "bbva", amountCents: -cents },
      { accountId: "super", amountCents: cents },
    ],
    ...extra,
  };
  return e;
}

describe("reconcileDraft", () => {
  it("MERGE: mismo importe, dentro de la ventana y mismo comercio", () => {
    const r = reconcileDraft(
      borrador("Mercadona", 84_20, "2026-01-10T18:40:00Z"),
      liquidado("COMPRA TARJ 4B 1234 MERCADONA S.A. MALAGA", 84_20, "2026-01-12"),
    );
    expect(r.decision).toBe("MERGE");
    expect(r.dayOffset).toBe(-2);
    expect(r.similarity).toBe(1);
    expect(r.explanation).toMatch(/mismo importe/i);
  });

  it("REVIEW: importe y fechas cuadran pero el comercio no se parece", () => {
    const r = reconcileDraft(
      borrador("Bar Pepe", 3_50, "2026-01-10T09:00:00Z"),
      liquidado("CAFETERIA LA ESQUINA", 3_50, "2026-01-11"),
    );
    expect(r.decision).toBe("REVIEW");
    expect(r.similarity).toBeLessThan(0.8);
    expect(r.explanation).toMatch(/comercio/);
  });

  it("acepta borradores pendientes de revisión y asientos con cuentas en otro orden de contrapartida", () => {
    const r = reconcileDraft(
      borrador("MERCADONA", 10_00, "2026-01-10T10:00:00Z", { status: "PENDING_REVIEW" }),
      liquidado("MERCADONA", 10_00, "2026-01-10"),
    );
    expect(r.decision).toBe("MERGE");
    expect(r.dayOffset).toBe(0);
  });

  it("NONE: importe distinto o cuenta distinta", () => {
    const d = borrador("MERCADONA", 10_00, "2026-01-10T10:00:00Z");
    expect(reconcileDraft(d, liquidado("MERCADONA", 10_01, "2026-01-10")).decision).toBe("NONE");
    const otraCuenta = liquidado("MERCADONA", 10_00, "2026-01-10", {
      splits: [
        { accountId: "ahorro", amountCents: -10_00 },
        { accountId: "super", amountCents: 10_00 },
      ],
    });
    const r = reconcileDraft(d, otraCuenta);
    expect(r.decision).toBe("NONE");
    expect(r.explanation).toMatch(/cuenta/);
  });

  it("ventana por defecto: el pago de 5 días antes a 1 día después de la liquidación", () => {
    const liq = liquidado("MERCADONA", 10_00, "2026-01-10");
    const en = (at: string) => reconcileDraft(borrador("MERCADONA", 10_00, at), liq);
    expect(en("2026-01-05T10:00:00Z").decision).toBe("MERGE");
    expect(en("2026-01-04T10:00:00Z").decision).toBe("NONE");
    expect(en("2026-01-11T10:00:00Z").decision).toBe("MERGE");
    const tarde = en("2026-01-12T10:00:00Z");
    expect(tarde.decision).toBe("NONE");
    expect(tarde.dayOffset).toBe(2);
    expect(tarde.explanation).toMatch(/ventana/);
  });

  it("ventana y umbral de similitud configurables", () => {
    const d = borrador("MERCADONA", 10_00, "2026-01-01T10:00:00Z");
    const liq = liquidado("MERCADONA", 10_00, "2026-01-10");
    expect(reconcileDraft(d, liq, { windowDays: [-10, 0] }).decision).toBe("MERGE");
    const parecido = reconcileDraft(
      borrador("BAR PEPE", 1_00, "2026-01-10T10:00:00Z"),
      liquidado("BAR MANOLO", 1_00, "2026-01-10"),
      { mergeSimilarity: 0.5 },
    );
    expect(parecido.decision).toBe("MERGE");
  });

  it("usa occurredAt del asiento liquidado si no tiene fecha de liquidación", () => {
    const { settledDate: _s, ...sinFecha } = liquidado("MERCADONA", 10_00, "2026-01-10");
    const r = reconcileDraft(borrador("MERCADONA", 10_00, "2026-01-09T10:00:00Z"), sinFecha);
    expect(r.dayOffset).toBe(-1);
  });

  it("NONE si los estados no son borrador frente a asentado, o es el mismo asiento", () => {
    const d = borrador("MERCADONA", 10_00, "2026-01-10T10:00:00Z");
    const liq = liquidado("MERCADONA", 10_00, "2026-01-10");
    expect(reconcileDraft({ ...d, status: "POSTED" }, liq).decision).toBe("NONE");
    expect(reconcileDraft(d, { ...liq, status: "RECONCILED" }).decision).toBe("NONE");
    expect(reconcileDraft(d, { ...liq, status: "DRAFT" }).decision).toBe("NONE");
    expect(reconcileDraft(d, { ...liq, id: "draft1" }).decision).toBe("NONE");
  });

  it("rechaza asientos sin apuntes y opciones inválidas", () => {
    const d = borrador("MERCADONA", 10_00, "2026-01-10T10:00:00Z");
    const liq = liquidado("MERCADONA", 10_00, "2026-01-10");
    expect(() => reconcileDraft({ ...d, splits: [] }, liq)).toThrow(/apuntes/);
    expect(() => reconcileDraft(d, { ...liq, splits: [] })).toThrow(/apuntes/);
    expect(() => reconcileDraft(d, liq, { windowDays: [1, -5] })).toThrow(RangeError);
    expect(() => reconcileDraft(d, liq, { windowDays: [-1.5, 1] })).toThrow(RangeError);
    expect(() => reconcileDraft(d, liq, { windowDays: [-1, 1.5] })).toThrow(RangeError);
    expect(() => reconcileDraft(d, liq, { mergeSimilarity: 0 })).toThrow(RangeError);
    expect(() => reconcileDraft(d, liq, { mergeSimilarity: 1.1 })).toThrow(RangeError);
  });
});
