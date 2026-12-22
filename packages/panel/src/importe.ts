/**
 * El lector de los importes que escribe la persona, el mismo en la web y en el móvil: de texto a la
 * española a céntimos enteros, sin pasar por decimales.
 *
 * Puro.
 */

/** «50», «50,5» o «50.25» → céntimos. `null` si no es un importe. */
function parseEuros(text: string): number | null {
  const m = /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

/**
 * Un importe escrito a la española en céntimos, sin pasar por decimales: «12000», «12.000», «12.000,50»
 * o «12000,5»; también «12000.50» (punto decimal con 1 o 2 cifras). `null` si no se entiende: un
 * punto seguido de 3 cifras es de miles, nunca un decimal.
 */
export function parseMoney(text: string): number | null {
  const t = text.trim();
  if (t.includes(","))
    return /^\d{1,3}(\.\d{3})*,\d{1,2}$|^\d+,\d{1,2}$/.test(t)
      ? parseEuros(t.replaceAll(".", ""))
      : null;
  if (/^\d{1,3}(\.\d{3})+$/.test(t)) return parseEuros(t.replaceAll(".", ""));
  return parseEuros(t);
}

/** Como `parseMoney`, quitando los espacios, para lo que tiene que ser mayor que 0: con 0, `null`. */
export function parsePositiveMoney(text: string): number | null {
  return parseMoney(text.replace(/\s/g, "")) || null;
}
