/**
 * Presupuesto de tamaño de las respuestas del MCP (encargo 009, H2): una respuesta de herramienta
 * va en JSON compacto y nunca pasa de `MAX_TOOL_CHARS` caracteres (cada carácter son tokens que
 * paga el usuario cada vez que Claude llama). Si no cabe, se recorta el array más largo a la
 * mitad, una y otra vez, y se dice en `recortado` cuánto se enseña de cuánto.
 */

/** Tope duro de cualquier respuesta. */
export const MAX_TOOL_CHARS = 20_000;
/** Lo que debería caber una consulta de uso normal (solo lo comprueban los tests y `mcp-sizes`). */
export const NORMAL_TOOL_CHARS = 6_000;

const HINT = "Pide menos o filtra (limit, cursor, month…).";
const CUT_NOTE = " … [respuesta cortada: pasaba de 20.000 caracteres]";

type Json = unknown;
interface Slot {
  list: Json[];
  name: string;
}

/** El array más largo, a cualquier profundidad, con el nombre del campo que lo contiene. */
function longestArray(node: Json, name: string, best: { slot: Slot | null }): void {
  if (Array.isArray(node)) {
    if (best.slot === null || node.length > best.slot.list.length) best.slot = { list: node, name };
    for (const item of node) longestArray(item, name, best);
  } else if (typeof node === "object" && node !== null) {
    for (const [key, inner] of Object.entries(node)) longestArray(inner, key, best);
  }
}

/** Texto de la respuesta que Claude recibe: cabe siempre en `MAX_TOOL_CHARS`. */
export function fitToBudget(value: unknown): string {
  if (typeof value === "string") {
    return value.length <= MAX_TOOL_CHARS ? value : `${value.slice(0, MAX_TOOL_CHARS - 1)}…`;
  }
  const whole = JSON.stringify(value) ?? "null";
  if (whole.length <= MAX_TOOL_CHARS) return whole;

  const root = JSON.parse(whole) as Json;
  const wrapper: Record<string, Json> =
    typeof root === "object" && root !== null && !Array.isArray(root)
      ? (root as Record<string, Json>)
      : { datos: root };
  const originals = new Map<Slot["list"], { name: string; total: number }>();
  for (;;) {
    const best: { slot: Slot | null } = { slot: null };
    longestArray(wrapper, "datos", best);
    const slot = best.slot;
    if (slot === null || slot.list.length === 0) break;
    if (!originals.has(slot.list))
      originals.set(slot.list, { name: slot.name, total: slot.list.length });
    slot.list.length = Math.floor(slot.list.length / 2);
    const note = [...originals.entries()]
      .map(([list, o]) => `Mostrando ${list.length} de ${o.total} en ${o.name}.`)
      .join(" ");
    const text = JSON.stringify({ ...wrapper, recortado: `${note} ${HINT}` });
    if (text.length <= MAX_TOOL_CHARS) return text;
  }
  // Sin arrays que recortar (un objeto enorme): se corta el texto y se dice.
  return `${JSON.stringify(wrapper).slice(0, MAX_TOOL_CHARS - CUT_NOTE.length)}${CUT_NOTE}`;
}
