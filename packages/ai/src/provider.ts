/**
 * Interfaz común de los proveedores de IA (encargo 001, H4). El clasificador solo habla con esto;
 * el SDK de cada proveedor se importa únicamente en su adaptador (`providers/*.ts`). Lo justo que
 * necesita el clasificador: una llamada, sin chat ni streaming.
 */
import type { AiMovement } from "@finanzas/categorizer/ai-input";

export type { AiMovement };

export interface AiCategoryOption {
  id: string;
  name: string;
  /** Nombre del grupo, si es una categoría de detalle. */
  parent?: string;
  kind: "EXPENSE" | "INCOME";
  /** Una línea de qué entra en ella (encargo 014), si se sabe. */
  description?: string;
}

/**
 * Lo que se sabe del movimiento además del concepto (encargo 014): todo saneado igual que el
 * concepto (sin IBAN ni series de 8 o más dígitos) y sin datos de personas.
 */
export interface ClassifyContext {
  /** Texto original del banco, saneado. */
  rawText?: string;
  /** Nombre de la cuenta propia (p. ej. «Cuenta nómina»). */
  account?: string;
  /** Día del movimiento, `YYYY-MM-DD`, y su día de la semana en español. */
  date?: string;
  weekday?: string;
  /** Cuántas veces aparece este comercio en el libro y cada cuántos días suele repetirse. */
  occurrences?: number;
  everyDays?: number | null;
  /** Comercios que el usuario ya clasificó, como ejemplos («COMERCIO → Grupo › Detalle»). */
  examples?: ReadonlyArray<{ merchant: string; category: string }>;
}

export interface ClassifyRequest {
  movement: AiMovement;
  categories: readonly AiCategoryOption[];
  /** `false` si el adaptador no sabe buscar (las personas ni siquiera llegan aquí). */
  allowSearch: boolean;
  context?: ClassifyContext;
}

export interface AiUsage {
  inputTokens: number;
  outputTokens: number;
  searchRequests: number;
}

export interface ClassifyResult {
  /** Lo que devolvió el modelo, sin validar: se valida fuera con `resolveAiAnswer`. */
  answer: unknown;
  /** Consultas que hizo a internet (se guardan para enseñarlas en la cola). */
  searches: string[];
  usage: AiUsage;
  model: string;
  /**
   * Por qué paró la última respuesta, si no fue normal: `max_tokens` (se cortó, el pensamiento
   * cuenta en el tope) o `refusal`. El clasificador lo apunta en el log; la respuesta no vale.
   */
  stop?: "max_tokens" | "refusal";
}

export interface AiProvider {
  /** Más adelante, "gemini" | "openai". */
  readonly id: "claude" | "fake";
  readonly canSearch: boolean;
  classify(req: ClassifyRequest, signal: AbortSignal): Promise<ClassifyResult>;
}

/** Por qué no se pudo llamar. Va al log tal cual: no lleva datos del movimiento. */
export type AiUnavailableCode =
  | "AUTH"
  | "RATE_LIMIT"
  | "SERVER"
  | "NETWORK"
  | "TIMEOUT"
  | `HTTP_${number}`;

/** Sin clave, red caída, 5xx, 429, tiempo agotado… La ingesta sigue como si no hubiera IA. */
export class AiUnavailableError extends Error {
  readonly code: AiUnavailableCode;
  constructor(code: AiUnavailableCode) {
    super(`IA no disponible: ${code}`);
    this.name = "AiUnavailableError";
    this.code = code;
  }
}
