/**
 * Importes legibles para Claude: cada campo `<x>Cents` (entero) se acompaña de `<x>Text`
 * («-1.234,56 €»), para que no tenga que dividir entre 100.
 */

/** Céntimos enteros → «1.234,56 €» (con signo menos si es negativo). */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const euros = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}${euros},${String(abs % 100).padStart(2, "0")} €`;
}

/** Copia `value` añadiendo `<x>Text` junto a cada `<x>Cents` numérico, a cualquier profundidad. */
export function withEuros(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withEuros);
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    out[key] = withEuros(inner);
    if (key.endsWith("Cents") && typeof inner === "number" && Number.isInteger(inner)) {
      out[`${key.slice(0, -"Cents".length)}Text`] = formatCents(inner);
    }
  }
  return out;
}
