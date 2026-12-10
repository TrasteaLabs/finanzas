/**
 * Prueba real de la frase del mes con IA (encargo 002, P5). La ejecuta el usuario, con su clave:
 *
 *   pnpm run sentence:smoke
 *
 * Hace UNA llamada (menos de 1 céntimo) con unos hechos inventados y fijos, la valida igual que el
 * servidor (`checkSentence`) y enseña: lo que se manda, la frase, si pasó la validación, el consumo
 * y el coste estimado. Nada de eso lleva datos reales. No abre la base de datos ni la escribe.
 * Código de salida: 0 si la frase pasa la validación, 1 si no o si la IA no responde, 2 uso incorrecto.
 */
import { fileURLToPath } from "node:url";
import {
  type AiProvider,
  AiUnavailableError,
  CLAUDE_TIMEOUT_MS,
  createProvider,
  estimateCostMicroEur,
} from "@finanzas/ai";
import { checkSentence, type FactsInput, monthFacts } from "@finanzas/panel";
import { toAiFacts } from "../panel/ai-facts";
import type { Io } from "./import";

const USAGE = "Uso: pnpm run sentence:smoke (no lleva argumentos)";

/** Hechos inventados y fijos: un mes a mitad, con un grupo de por defecto y otro «personal». */
export const SMOKE_INPUT: FactsInput = {
  today: "2026-11-20",
  incomeCents: 200000,
  expenseCents: 101800,
  groups: [
    { name: "Casa", totalCents: 40000, averagePrevious3Cents: 30000 },
    { name: "Comida", totalCents: 20000, averagePrevious3Cents: 45000 },
    { name: "Viaje 2026", totalCents: 41800, averagePrevious3Cents: 10000 },
  ],
  totalCents: 500000,
  previousCloseCents: 480000,
  previousMonths: [
    { month: "2026-10", incomeCents: 200000, expenseCents: 174000 },
    { month: "2026-09", incomeCents: 200000, expenseCents: 168000 },
  ],
};

/** Dos frases de la IA inventadas, para probar que se mandan como «anteriores». */
export const SMOKE_PREVIOUS = [
  "Vas por debajo de lo habitual y con margen para el resto del mes.",
  "Lo que entra supera con holgura a lo que sale.",
];

export interface SentenceSmokeIo extends Io {
  /** Los tests inyectan un proveedor falso. Por defecto, el de `AI_PROVIDER`. */
  provider?: AiProvider | null;
}

/** Millonésimas de euro → «0,0004 €». */
const euros = (microEur: number) => `${(microEur / 1e6).toFixed(4).replace(".", ",")} €`;

export async function main(args: readonly string[], io: SentenceSmokeIo): Promise<number> {
  if (args.length > 0) {
    io.err(USAGE);
    return 2;
  }
  const provider = io.provider === undefined ? createProvider(io.env) : io.provider;
  if (provider === null) {
    io.err("No hay IA configurada: falta ANTHROPIC_API_KEY (o AI_PROVIDER=none).");
    return 1;
  }

  const facts = monthFacts(SMOKE_INPUT);
  const request = { facts: toAiFacts(facts), previous: SMOKE_PREVIOUS };
  io.out(`Proveedor: ${provider.id}. Se manda: ${JSON.stringify(request)}`);
  try {
    const result = await provider.writeSentence(request, AbortSignal.timeout(CLAUDE_TIMEOUT_MS));
    io.out(`Modelo: ${result.model}`);
    io.out(
      `Consumo: ${result.usage.inputTokens} tokens de entrada, ${result.usage.outputTokens} de salida`,
    );
    io.out(`Coste estimado: ${euros(estimateCostMicroEur(result.model, result.usage))}`);
    io.out(`Frase: ${result.text}`);
    io.out(`Longitud: ${result.text.trim().length} caracteres`);
    const names = [request.facts.topRise?.group, request.facts.topFall?.group].filter(
      (n): n is string => n !== undefined,
    );
    const check = checkSentence(result.text, facts, names);
    if (!check.ok) {
      io.err(`Validación: NO PASA (${check.reason}). El servidor guardaría la frase de respaldo.`);
      return 1;
    }
    io.out("Validación: PASA (cifras de los hechos y 180 caracteres como máximo)");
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
