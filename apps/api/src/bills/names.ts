/**
 * Nombres de recibo (encargo 011, H2): quita las palabras que el banco repite seguidas
 * («Seguro hogar seguro hogar» → «Seguro hogar»). Texto puro, sin imports: también lo usa la
 * migración 19 a través de la función SQL `collapse_repeats`.
 */

const fold = (word: string) => word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Quita una secuencia de una o más palabras repetida justo a continuación, sin distinguir
 * mayúsculas ni acentos, y conserva la primera aparición tal como estaba escrita. Repite hasta que
 * no cambia. Deja un solo espacio entre palabras. No toca palabras repetidas pero separadas.
 */
export function collapseRepeats(text: string): string {
  const words = text.split(/\s+/).filter((w) => w !== "");
  const keys = words.map(fold);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < words.length && !changed; i++) {
      for (let len = 1; i + 2 * len <= words.length && !changed; len++) {
        if (keys.slice(i, i + len).every((k, j) => k === keys[i + len + j])) {
          words.splice(i + len, len);
          keys.splice(i + len, len);
          changed = true;
        }
      }
    }
  }
  return words.join(" ");
}
