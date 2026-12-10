/**
 * Validación de la frase que escribe la IA (encargo 002, P5, H2). La IA redacta, pero no calcula:
 * cada cifra de su frase tiene que estar en `MonthFacts.numbers` (euros enteros, porcentajes
 * enteros, el día y los días del mes), o la frase se tira y se queda la de respaldo.
 *
 * - Una cifra es un bloque de dígitos con puntos y comas pegados: «1.018», «1018», «12,5», «37».
 *   En español el punto separa miles (grupos de 3 dígitos) y la coma, los decimales. Cualquier
 *   otra forma («1.5», «10.18», «1,018») no se interpreta: cuenta como cifra desconocida.
 * - Los hechos son enteros, así que una cifra con decimales nunca vale, aunque sea «1018,00».
 * - El signo no importa: los hechos van en positivo y la frase dice «menos» o «bajado».
 * - Las cifras dentro del nombre de un grupo que la frase puede nombrar («Viaje 2026») no son
 *   cifras de la frase: el nombre se quita antes de buscarlas. El resto del texto sí se mira.
 */
import type { MonthFacts } from "./facts";
import { SENTENCE_MAX_CHARS } from "./fallback";

export { SENTENCE_MAX_CHARS };

export type SentenceCheck =
  | { ok: true }
  | { ok: false; reason: "empty" | "too_long" | "unknown_number" };

const NUMBER_TOKEN = /\d+(?:[.,]\d+)*/g;
const THOUSANDS = /^\d{1,3}(?:\.\d{3})+$/;
const PLAIN = /^\d+$/;

/** Valor de una cifra escrita en español, o `NaN` si no es un entero bien formado. */
function wholeValue(token: string): number {
  if (PLAIN.test(token)) return Number(token);
  if (THOUSANDS.test(token)) return Number(token.replaceAll(".", ""));
  return Number.NaN;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Los nombres de grupo que los hechos le permiten nombrar a la frase. */
function groupNames(f: MonthFacts): string[] {
  return [f.topRise?.group, f.topFall?.group].filter(
    (n): n is string => n !== undefined && n !== "",
  );
}

/**
 * `names`: los nombres de grupo que la frase puede decir. Por defecto, los de los hechos; quien
 * escribe con la IA pasa los que la IA ve (`AiFacts`, con «otro grupo»), para no quitar de la
 * frase el nombre real de un grupo que la IA nunca conoció.
 */
export function checkSentence(
  text: string,
  f: MonthFacts,
  names: readonly string[] = groupNames(f),
): SentenceCheck {
  const clean = text.trim();
  if (clean === "") return { ok: false, reason: "empty" };
  if (clean.length > SENTENCE_MAX_CHARS) return { ok: false, reason: "too_long" };

  // Dígitos de ancho completo, superíndices, etc. cuentan como los normales.
  let rest = clean.normalize("NFKC");
  for (const name of names) {
    if (name === "") continue;
    rest = rest.replace(new RegExp(escapeRegExp(name), "giu"), " ");
  }
  const allowed = new Set(f.numbers);
  for (const [token] of rest.matchAll(NUMBER_TOKEN)) {
    if (!allowed.has(wholeValue(token))) return { ok: false, reason: "unknown_number" };
  }
  return { ok: true };
}
