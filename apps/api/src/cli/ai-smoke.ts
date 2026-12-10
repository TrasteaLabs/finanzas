/**
 * Prueba real del adaptador de IA (encargo 001, P1). La ejecuta el usuario, con su clave:
 *
 *   pnpm run ai:smoke "TALLERES INVENTADOS SL" [importe en céntimos, -2500 por defecto]
 *
 * Hace UNA llamada (menos de 2 céntimos) con un concepto inventado y las categorías por defecto, y
 * enseña lo que contestó: categoría, confianza, decisión, explicación, búsquedas y coste estimado.
 * Nada de eso lleva datos reales. No abre la base de datos.
 * Código de salida: 0 si la respuesta es válida, 1 si no o si la IA no responde, 2 uso incorrecto.
 */

import { fileURLToPath } from "node:url";
import {
  type AiCategoryOption,
  type AiProvider,
  AiUnavailableError,
  CLAUDE_TIMEOUT_MS,
  createProvider,
  estimateCostMicroEur,
} from "@finanzas/ai";
import { resolveAiAnswer } from "@finanzas/categorizer/ai-decision";
import { isPersonMovement, toAiMovement } from "@finanzas/categorizer/ai-input";
import { withDescriptions } from "../ai/context";
import { DEFAULT_CATEGORIES } from "../db/migrations";
import type { Io } from "./import";

const USAGE = 'Uso: pnpm run ai:smoke "<concepto inventado>" [importe en céntimos, p. ej. -2500]';

export interface SmokeIo extends Io {
  /** Los tests inyectan un proveedor falso. Por defecto, el de `AI_PROVIDER`. */
  provider?: AiProvider | null;
}

/** Las categorías por defecto, con su grupo, como se las ofrece el servidor a la IA. */
export function defaultCategoryOptions(): AiCategoryOption[] {
  const names = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c.name]));
  return withDescriptions(
    DEFAULT_CATEGORIES.map((c) => {
      const parent = c.parentId === undefined ? undefined : names.get(c.parentId);
      return { id: c.id, name: c.name, kind: c.kind, ...(parent === undefined ? {} : { parent }) };
    }),
  );
}

/** Millonésimas de euro → «0,0093 €». */
const euros = (microEur: number) => `${(microEur / 1e6).toFixed(4).replace(".", ",")} €`;

export async function main(args: readonly string[], io: SmokeIo): Promise<number> {
  const [concept, rawAmount = "-2500"] = args;
  if (concept === undefined || args.length > 2 || !/^-?\d+$/.test(rawAmount)) {
    io.err(USAGE);
    return 2;
  }
  if (isPersonMovement(concept)) {
    io.err("Ese concepto parece un Bizum o una transferencia: el servidor no lo mandaría a la IA.");
    return 2;
  }
  const movement = toAiMovement({ description: concept, amountCents: Number(rawAmount) });
  if (movement === null) {
    io.err("El concepto queda vacío o solo con números: el servidor no lo mandaría a la IA.");
    return 2;
  }
  const provider = io.provider === undefined ? createProvider(io.env) : io.provider;
  if (provider === null) {
    io.err("No hay IA configurada: falta ANTHROPIC_API_KEY (o AI_PROVIDER=none).");
    return 1;
  }

  const categories = defaultCategoryOptions();
  io.out(`Proveedor: ${provider.id}. Se manda: ${JSON.stringify(movement)}`);
  try {
    const result = await provider.classify(
      { movement, categories, allowSearch: provider.canSearch },
      AbortSignal.timeout(CLAUDE_TIMEOUT_MS),
    );
    const decision = resolveAiAnswer(result.answer, categories, movement.direction);
    io.out(`Modelo: ${result.model}`);
    io.out(`Búsquedas: ${result.searches.length === 0 ? "ninguna" : result.searches.join(" | ")}`);
    io.out(
      `Consumo: ${result.usage.inputTokens} tokens de entrada, ${result.usage.outputTokens} de salida, ${result.usage.searchRequests} búsquedas`,
    );
    io.out(`Coste estimado: ${euros(estimateCostMicroEur(result.model, result.usage))}`);
    if (decision.kind === "INVALID") {
      io.err(
        `Respuesta no válida (${decision.reason}): ${JSON.stringify(result.answer) ?? "vacía"}`,
      );
      return 1;
    }
    io.out(`Categoría: ${decision.categoryId ?? "ninguna"}`);
    io.out(`Confianza: ${decision.confidence}`);
    io.out(
      `Decisión: ${decision.kind === "AUTO" ? "se categorizaría sola (≥ 0,90)" : "iría a la cola de revisión"}`,
    );
    io.out(`Explicación: ${decision.explanation}`);
    return 0;
  } catch (error) {
    io.err(
      error instanceof AiUnavailableError
        ? `La IA no respondió: ${error.code}`
        : `Error inesperado: ${(error as Error).name}`,
    );
    return 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void main(process.argv.slice(2), {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    now: () => new Date().toISOString(),
    env: process.env,
  }).then((code) => {
    process.exitCode = code;
  });
}
