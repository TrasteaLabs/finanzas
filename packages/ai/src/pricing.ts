/**
 * Tabla de precios para estimar el gasto del mes (encargo 001, H5). Es una estimación: no se
 * cuadra contra la factura.
 */
import type { AiUsage } from "./provider";

export interface Price {
  inputPerMTokUsd: number;
  outputPerMTokUsd: number;
  perSearchUsd: number;
}

export const PRICES: Readonly<Record<string, Price>> = {
  "claude-sonnet-5-5": { inputPerMTokUsd: 2, outputPerMTokUsd: 10, perSearchUsd: 0.01 },
  "claude-haiku-5-5": { inputPerMTokUsd: 0.1, outputPerMTokUsd: 0.5, perSearchUsd: 0.01 },
  fake: { inputPerMTokUsd: 0, outputPerMTokUsd: 0, perSearchUsd: 0 },
};

/**
 * Un modelo sin precio en la tabla (p. ej. otro `AI_MODEL`) se cuenta al de Opus 5.5: mejor pasarse
 * en la estimación y parar antes que quedarse corto con el tope.
 */
export const FALLBACK_PRICE: Price = {
  inputPerMTokUsd: 4,
  outputPerMTokUsd: 20,
  perSearchUsd: 0.01,
};

/** Fijo: es una estimación (H5). */
export const USD_PER_EUR = 1.08;

/** Coste estimado de una llamada en millonésimas de euro, redondeado hacia arriba. */
export function estimateCostMicroEur(model: string, usage: AiUsage): number {
  // La API puede devolver el id con fecha («claude-haiku-5-5-20261001»): cuenta como el modelo.
  const p = PRICES[model] ?? PRICES[model.replace(/-\d{8}$/, "")] ?? FALLBACK_PRICE;
  // Precio por millón de tokens × tokens = millonésimas de dólar.
  const microUsd =
    usage.inputTokens * p.inputPerMTokUsd +
    usage.outputTokens * p.outputPerMTokUsd +
    usage.searchRequests * p.perSearchUsd * 1e6;
  return Math.ceil(microUsd / USD_PER_EUR);
}
