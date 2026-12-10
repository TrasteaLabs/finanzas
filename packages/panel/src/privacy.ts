/**
 * Modo privado (encargo 010, P1): tapa los importes con «•••• €» en los clientes.
 *
 * Es lo único de `@finanzas/panel` que no es puro: un interruptor de módulo que leen los
 * formateadores de `format.ts`. Cada cliente lo pone al arrancar y cuando el usuario pulsa el ojo;
 * el servidor no se entera. Los tests lo dejan apagado en `afterEach` (`vitest.setup.ts`).
 */

/** Espacio fino que no parte (U+202F), el mismo que usa `format.ts` ante «€». */
const NARROW_SPACE = " ";

/** Lo que se pinta en lugar de un importe: 4 × U+2022, espacio fino y «€». */
export const MASKED_AMOUNT = `••••${NARROW_SPACE}€`;
/** Lo que lee un lector de pantalla en lugar de `MASKED_AMOUNT`. */
export const SPOKEN_MASK = "importe oculto";

/**
 * Un importe en un texto libre: signo opcional, cifras con puntos de millar, decimales opcionales
 * con coma, espacio opcional (normal, U+00A0 o U+202F) y «€», «euros» o «EUR».
 */
export const AMOUNT_RE = /[+\-−]?(?:\d{1,3}(?:[.   ]\d{3})+|\d+)(?:,\d+)?[   ]?(?:€|euros|EUR\b)/gi;

let hidden = false;

/** Pone o quita el modo privado. */
export function setAmountsHidden(on: boolean): void {
  hidden = on;
}

/** ¿Está puesto el modo privado? */
export function amountsHidden(): boolean {
  return hidden;
}

/** Con el modo puesto, cambia cada importe de un texto libre por `MASKED_AMOUNT`. */
export function maskText(text: string): string {
  return hidden ? text.replace(AMOUNT_RE, MASKED_AMOUNT) : text;
}

/** Cambia `MASKED_AMOUNT` por «importe oculto»: para `aria-label`, `accessibilityLabel` y `content-desc`. */
export function spoken(text: string): string {
  return text.split(MASKED_AMOUNT).join(SPOKEN_MASK);
}
