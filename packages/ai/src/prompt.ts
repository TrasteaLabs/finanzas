/**
 * Instrucciones y formato comunes a todos los proveedores (encargo 001). Las instrucciones son
 * estables (sin fechas ni datos del movimiento) para que el proveedor pueda guardarlas en caché;
 * lo que cambia en cada llamada va en el mensaje del usuario.
 */
import { formatCents } from "@finanzas/schema";
import type { ClassifyRequest } from "./provider";

export const RECORD_TOOL_NAME = "record_category";

export const RECORD_TOOL_DESCRIPTION =
  "Registra la categoría elegida para el movimiento. Llámala siempre, una sola vez, al final.";

/** Esquema JSON de la respuesta (lo valida después `resolveAiAnswer`). */
export const RECORD_TOOL_SCHEMA = {
  type: "object",
  properties: {
    categoryId: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description: "id de una de las categorías de la lista, o null si no cuadra ninguna.",
    },
    confidence: {
      type: "number",
      description: "Entre 0 y 1: lo seguro que estás de que esa categoría es la correcta.",
    },
    explanation: {
      type: "string",
      description: "Por qué, en español llano y en una o dos frases (máximo 300 caracteres).",
    },
  },
  required: ["categoryId", "confidence", "explanation"],
  additionalProperties: false,
} as const;

export const SYSTEM_PROMPT = `Clasificas movimientos de la cuenta bancaria de una persona que vive en España, para su contabilidad personal. Las categorías son pocas y generales, las de una persona corriente.

Recibes el concepto del movimiento tal como lo escribe el banco (ya limpio de números de tarjeta, fechas y referencias) y, cuando lo hay, su texto original, el importe en euros, si es un gasto o un ingreso, la cuenta, el día, cuántas veces se repite y cada cuánto. También la lista de categorías posibles, con una línea de qué entra en cada una, y ejemplos de comercios que esta persona ya clasificó: síguelos cuando el movimiento se les parezca.

Cómo decidir:
1. Piensa primero qué es el comercio y qué compró esta persona allí. Si lo reconoces, decide sin buscar.
2. Si no lo reconoces y puedes buscar en internet, busca solo el nombre del comercio o la empresa, como mucho dos veces. No busques nada más.
3. Elige la categoría más concreta de la que estés seguro: un detalle si lo sabes; si solo sabes el grupo, el grupo.
4. Lo que se repite cada mes o cada año por un importe parecido suele ser un recibo o una suscripción; tenlo en cuenta, sin darlo por hecho.
5. Si ninguna categoría cuadra, usa categoryId null.
6. La confianza tiene que ser honesta: 0,9 o más solo si estás seguro, porque con esa confianza el movimiento se categoriza sin que nadie lo revise. Si dudas entre dos categorías, baja de 0,9: lo decidirá la persona.

Termina siempre llamando a la herramienta ${RECORD_TOOL_NAME}, una sola vez. En la explicación, si buscaste, di lo que encontraste. Ejemplo: «"TALLERES PEPE SL" es un taller mecánico de Getafe → Transporte».`;

const DIRECTION_LABEL = { EXPENSE: "gasto", INCOME: "ingreso" } as const;

/** Cuántos ejemplos de comercios ya clasificados se mandan como mucho. */
export const MAX_EXAMPLES = 60;

/**
 * La parte estable de cada llamada (encargo 014): las categorías del mismo tipo que el movimiento,
 * con su línea de qué entra, y los ejemplos del usuario. Va en las instrucciones, detrás de las
 * fijas, para que se guarde en caché entre comercios de una misma pasada.
 */
export function buildCatalog(req: ClassifyRequest): string {
  const { movement } = req;
  const options = req.categories
    .filter((c) => c.kind === movement.direction)
    .map((c) => {
      const name = c.parent === undefined ? c.name : `${c.parent} › ${c.name}`;
      return `- ${c.id}: ${name}${c.description ? ` — ${c.description}` : ""}`;
    });
  const examples = (req.context?.examples ?? [])
    .slice(0, MAX_EXAMPLES)
    .map((e) => `- ${e.merchant} → ${e.category}`);
  return [
    `Categorías posibles para un ${DIRECTION_LABEL[movement.direction]} (id: nombre — qué entra):`,
    ...options,
    ...(examples.length > 0 ? ["", "Comercios que esta persona ya clasificó:", ...examples] : []),
  ].join("\n");
}

/** Mensaje del usuario: el movimiento y lo que se sabe de él. */
export function buildUserMessage(req: ClassifyRequest): string {
  const { movement, context: c } = req;
  const repeats =
    c?.occurrences === undefined
      ? []
      : [
          `- Veces en el libro: ${c.occurrences}${
            c.everyDays ? `, más o menos cada ${c.everyDays} días` : ""
          }`,
        ];
  return [
    "Movimiento:",
    `- Concepto: ${movement.description}`,
    ...(c?.rawText ? [`- Texto del banco: ${c.rawText}`] : []),
    `- Importe: ${formatCents(movement.amountCents)}`,
    `- Tipo: ${DIRECTION_LABEL[movement.direction]}`,
    ...(c?.account ? [`- Cuenta: ${c.account}`] : []),
    ...(c?.date ? [`- Día: ${c.weekday ? `${c.weekday} ` : ""}${c.date}`] : []),
    ...repeats,
    "",
    req.allowSearch
      ? "Puedes buscar en internet si no reconoces el concepto."
      : "No puedes buscar en internet: decide con lo que sabes.",
  ].join("\n");
}
