/** Encargo 001, H5: estimación del coste de una llamada, en millonésimas de euro. */
import { describe, expect, it } from "vitest";
import { estimateCostMicroEur, USD_PER_EUR } from "./pricing";

describe("estimateCostMicroEur", () => {
  it("Haiku 5.5: 0,10 $/MTok de entrada, 0,50 $/MTok de salida y 0,01 $ por búsqueda", () => {
    // 1000 × 0,10 + 200 × 0,50 + 1 × 10 000 = 10 200 millonésimas de dólar.
    const usage = { inputTokens: 1000, outputTokens: 200, searchRequests: 1 };
    expect(estimateCostMicroEur("claude-haiku-5-5", usage)).toBe(Math.ceil(10_200 / USD_PER_EUR));
  });

  it("devuelve un entero, redondeando hacia arriba", () => {
    const cost = estimateCostMicroEur("claude-haiku-5-5", {
      inputTokens: 1,
      outputTokens: 0,
      searchRequests: 0,
    });
    expect(cost).toBe(1);
  });

  it("un id con fecha al final se cuenta como su modelo", () => {
    const usage = { inputTokens: 1000, outputTokens: 200, searchRequests: 1 };
    expect(estimateCostMicroEur("claude-haiku-5-5-20261001", usage)).toBe(
      estimateCostMicroEur("claude-haiku-5-5", usage),
    );
  });

  it("un modelo desconocido se cuenta al precio caro (no se queda corto con el tope)", () => {
    const usage = { inputTokens: 1000, outputTokens: 0, searchRequests: 0 };
    expect(estimateCostMicroEur("otro", usage)).toBeGreaterThan(
      estimateCostMicroEur("claude-haiku-5-5", usage),
    );
  });

  it("el falso no cuesta nada", () => {
    expect(
      estimateCostMicroEur("fake", { inputTokens: 9, outputTokens: 9, searchRequests: 9 }),
    ).toBe(0);
  });
});
