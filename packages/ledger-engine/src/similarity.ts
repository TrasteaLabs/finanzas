/**
 * Parecido entre dos textos de comercio ("Mercadona" frente a
 * "COMPRA TARJ 4B 1234 MERCADONA S.A. MALAGA"), de 0 a 1.
 */

/** Palabras que aparecen en casi todos los conceptos y no identifican al comercio. */
const NOISE = new Set([
  "COMPRA",
  "PAGO",
  "TARJ",
  "TARJETA",
  "CARGO",
  "HAS",
  "PAGADO",
  "EN",
  "DE",
  "DEL",
  "LA",
  "LAS",
  "EL",
  "LOS",
  "CON",
  "SA",
  "SL",
]);

/**
 * Palabras significativas de un concepto: mayúsculas, sin acentos ni puntuación,
 * sin números puros, letras sueltas ni palabras de ruido.
 */
export function merchantTokens(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !NOISE.has(t));
}

function bigrams(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
}

/** Coeficiente de Dice sobre bigramas de caracteres (tolera truncados y espacios). */
function diceBigrams(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  const pool = new Map<string, number>();
  for (const g of y) pool.set(g, (pool.get(g) ?? 0) + 1);
  let common = 0;
  for (const g of x) {
    const left = pool.get(g) ?? 0;
    if (left > 0) {
      common++;
      pool.set(g, left - 1);
    }
  }
  return (2 * common) / (x.length + y.length);
}

/**
 * Parecido entre dos comercios: el mayor de
 * - la fracción de palabras del texto más corto que están en el otro (solo si
 *   esas palabras suman al menos 4 letras), y
 * - el coeficiente de Dice sobre bigramas del texto sin espacios.
 * Es simétrica. Devuelve 0 si alguno no tiene palabras significativas.
 */
export function merchantSimilarity(a: string, b: string): number {
  const ta = merchantTokens(a);
  const tb = merchantTokens(b);
  if (ta.length === 0 || tb.length === 0) return 0;
  const sa = new Set(ta);
  const sb = new Set(tb);
  let shared = 0;
  for (const t of sa) if (sb.has(t)) shared++;
  // Una palabra muy corta ("BAR") casaría con demasiados comercios: entonces
  // solo cuenta el parecido por bigramas.
  const shorter = sa.size <= sb.size ? sa : sb;
  const overlap = [...shorter].join("").length >= 4 ? shared / shorter.size : 0;
  return Math.max(overlap, diceBigrams(ta.join(""), tb.join("")));
}
