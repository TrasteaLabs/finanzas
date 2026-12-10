import type { StagingEvent } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import { sumSplits } from "./balance";
import { InvalidStagingEventError, postStagingEvent } from "./post";

function movimiento(overrides: Partial<StagingEvent> = {}): StagingEvent {
  return {
    id: "st1",
    source: "FILE",
    accountId: "acc_bbva",
    fingerprint: "huella",
    rawText: "10/01/2026;MERCADONA;-84,20",
    capturedAt: "2026-02-01T09:00:00Z",
    bookingDate: "2026-01-10",
    valueDate: "2026-01-11",
    description: "MERCADONA",
    amountCents: -84_20,
    status: "NEW",
    ...overrides,
  };
}

function motivo(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(InvalidStagingEventError);
    expect((err as InvalidStagingEventError).eventId).toBe("st1");
    return (err as InvalidStagingEventError).reason;
  }
  throw new Error("no lanzó");
}

describe("postStagingEvent", () => {
  it("crea un gasto de partida doble asentado a partir de un movimiento de extracto", () => {
    const e = postStagingEvent(movimiento(), "acc_bbva", "acc_sin_categoria");
    expect(e).toEqual({
      id: "je_st1",
      type: "WITHDRAWAL",
      status: "POSTED",
      occurredAt: "2026-01-10T00:00:00Z",
      settledDate: "2026-01-10",
      description: "MERCADONA",
      stagingEventIds: ["st1"],
      splits: [
        { accountId: "acc_bbva", amountCents: -84_20 },
        { accountId: "acc_sin_categoria", amountCents: 84_20 },
      ],
    });
    expect(sumSplits(e)).toBe(0);
  });

  it("un importe positivo es un ingreso", () => {
    const e = postStagingEvent(movimiento({ amountCents: 1500_00 }), "acc_bbva", "acc_ingresos");
    expect(e.type).toBe("DEPOSIT");
    expect(e.splits[1]).toEqual({ accountId: "acc_ingresos", amountCents: -1500_00 });
  });

  it("usa el instante real si lo hay y el texto bruto si no hay descripción", () => {
    const {
      bookingDate: _b,
      description: _d,
      ...rest
    } = movimiento({
      source: "ANDROID",
      occurredAt: "2026-01-10T18:40:00Z",
    });
    const e = postStagingEvent(rest, "acc_bbva", "acc_sin_categoria");
    expect(e.occurredAt).toBe("2026-01-10T18:40:00Z");
    expect(e.settledDate).toBeUndefined();
    expect(e.description).toBe("10/01/2026;MERCADONA;-84,20");
  });

  it("admite id, categoría y explicación propios", () => {
    const e = postStagingEvent(movimiento(), "acc_bbva", "acc_super", {
      entryId: "je_x",
      categoryId: "cat_super",
      explanation: "Regla r1: contiene MERCADONA",
    });
    expect(e.id).toBe("je_x");
    expect(e.categoryId).toBe("cat_super");
    expect(e.explanation).toBe("Regla r1: contiene MERCADONA");
  });

  it("con confianza < 0,90 deja el asiento pendiente de revisión con explicación", () => {
    const e = postStagingEvent(movimiento({ confidence: 0.6 }), "acc_bbva", "acc_sin_categoria");
    expect(e.status).toBe("PENDING_REVIEW");
    expect(e.explanation).toContain("0,6");
    expect(e.explanation).toContain("10/01/2026;MERCADONA;-84,20");
  });

  it("añade la explicación dada sin perder el texto original si queda pendiente", () => {
    const e = postStagingEvent(movimiento({ confidence: 0.5 }), "acc_bbva", "acc_x", {
      explanation: "dudoso",
    });
    expect(e.explanation).toMatch(/^dudoso\. Confianza 0,5/);
    expect(e.explanation).toContain("10/01/2026;MERCADONA;-84,20");
  });

  it("un evento ya pendiente de revisión no se asienta sin confirmación", () => {
    const e = postStagingEvent(movimiento({ status: "PENDING_REVIEW" }), "acc_bbva", "acc_x");
    expect(e.status).toBe("PENDING_REVIEW");
    expect(e.explanation).toMatch(/^Pendiente de revisión/);
    const alta = postStagingEvent(
      movimiento({ status: "PENDING_REVIEW", confidence: 0.95 }),
      "acc_bbva",
      "acc_x",
    );
    expect(alta.status).toBe("PENDING_REVIEW");
  });

  it("con confianza ≥ 0,90 o confirmación humana se asienta", () => {
    expect(postStagingEvent(movimiento({ confidence: 0.9 }), "acc_bbva", "acc_x").status).toBe(
      "POSTED",
    );
    const confirmado = postStagingEvent(
      movimiento({ confidence: 0.2, status: "PENDING_REVIEW" }),
      "acc_bbva",
      "acc_x",
      { confirmed: true },
    );
    expect(confirmado.status).toBe("POSTED");
  });

  it("acepta eventos sin cuenta asignada", () => {
    const { accountId: _a, ...sinCuenta } = movimiento();
    expect(postStagingEvent(sinCuenta, "acc_bbva", "acc_x").splits[0]?.accountId).toBe("acc_bbva");
  });

  it("rechaza movimientos que no se pueden asentar", () => {
    expect(motivo(() => postStagingEvent(movimiento(), "acc_bbva", "acc_bbva"))).toMatch(
      /contrapartida/,
    );
    expect(motivo(() => postStagingEvent(movimiento(), "acc_otra", "acc_x"))).toMatch(/cuenta/);
    expect(
      motivo(() => postStagingEvent(movimiento({ status: "IGNORED" }), "acc_bbva", "acc_x")),
    ).toMatch(/IGNORED/);
    expect(
      motivo(() => postStagingEvent(movimiento({ status: "MATCHED" }), "acc_bbva", "acc_x")),
    ).toMatch(/MATCHED/);
    expect(
      motivo(() => postStagingEvent(movimiento({ status: "POSTED" }), "acc_bbva", "acc_x")),
    ).toMatch(/POSTED/);
    expect(
      motivo(() => postStagingEvent(movimiento({ amountCents: 0 }), "acc_bbva", "acc_x")),
    ).toMatch(/cero/);
    const { amountCents: _i, ...sinImporte } = movimiento();
    expect(motivo(() => postStagingEvent(sinImporte, "acc_bbva", "acc_x"))).toMatch(/importe/);
    const { bookingDate: _f, ...sinFecha } = movimiento();
    expect(motivo(() => postStagingEvent(sinFecha, "acc_bbva", "acc_x"))).toMatch(/fecha/);
  });

  it("rechaza importes con decimales: el dinero va en céntimos enteros", () => {
    expect(() =>
      postStagingEvent(movimiento({ amountCents: 84.2 }), "acc_bbva", "acc_x"),
    ).toThrow();
  });
});
