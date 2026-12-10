/**
 * Formato de importes para mostrar. Solo aritmética entera: los céntimos nunca pasan por
 * decimales (regla 8). Lo usan la API (CLI) y la web.
 */

/** `123456` → `"1.234,56 €"`; `-5` → `"-0,05 €"`. Separador de miles con punto, sin redondeos. */
export function formatCents(cents: number): string {
  if (!Number.isSafeInteger(cents)) {
    throw new RangeError(`formatCents: ${cents} no es un número entero de céntimos`);
  }
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const euros = Math.trunc(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}${euros},${(abs % 100).toString().padStart(2, "0")} €`;
}
