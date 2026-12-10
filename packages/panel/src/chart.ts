/**
 * La referencia discreta de la línea de 12 meses (encargo 012, Cristal 1.4 §4): una línea fina con
 * la media del periodo y su cifra («media 17.240 €»), y el máximo y el mínimo rotulados sobre la
 * propia línea. Lo comparten la web y el móvil; solo dicen qué poner, no dónde.
 *
 * - Con menos de 3 puntos no hay referencia: una media de dos no dice nada.
 * - Si todos los puntos valen lo mismo, solo la media (máximo y mínimo serían el mismo punto).
 * - Las cifras van en euros enteros y se tapan con el modo privado (`formatEuros`).
 */

import { formatEuros } from "./format";

export interface MarcaLinea {
  /** Posición del punto en la serie. */
  index: number;
  cents: number;
  /** «17.653 €» (o la máscara). */
  texto: string;
}

export interface ReferenciaLinea {
  /** Media del periodo, en céntimos, redondeada a la mitad hacia arriba en valor absoluto. */
  mediaCents: number;
  /** «media 17.240 €». */
  mediaTexto: string;
  max: MarcaLinea | null;
  min: MarcaLinea | null;
}

/** Puntos mínimos para dibujar la referencia. */
export const MIN_PUNTOS_REFERENCIA = 3;

/** Media entera de céntimos: la mitad sube en valor absoluto (como `roundEuros`). */
function media(values: readonly number[]): number {
  const sum = values.reduce((a, b) => a + b, 0);
  const n = values.length;
  const abs = Math.floor((2 * Math.abs(sum) + n) / (2 * n));
  return sum < 0 ? -abs : abs;
}

/** La media, el máximo y el mínimo de una serie, o `null` si es demasiado corta. */
export function referenciaLinea(values: readonly number[]): ReferenciaLinea | null {
  if (values.length < MIN_PUNTOS_REFERENCIA) return null;
  const mediaCents = media(values);
  const max = Math.max(...values);
  const min = Math.min(...values);
  const marca = (cents: number): MarcaLinea => ({
    index: values.indexOf(cents),
    cents,
    texto: formatEuros(cents),
  });
  const iguales = max === min;
  return {
    mediaCents,
    mediaTexto: `media ${formatEuros(mediaCents)}`,
    max: iguales ? null : marca(max),
    min: iguales ? null : marca(min),
  };
}

/**
 * ¿El rótulo de la media va a la derecha? Va a la izquierda salvo que el máximo esté en la mitad
 * izquierda y su rótulo (encima del punto) quede a menos de `holgura` de la línea de la media: ahí
 * se pisarían. A la derecha no choca con el mínimo, que se rotula debajo de su punto.
 * `distancia` es lo que hay, en el mismo eje vertical, entre la línea de la media y el punto máximo.
 */
export function mediaALaDerecha(
  ref: Pick<ReferenciaLinea, "max">,
  puntos: number,
  distancia: number,
  holgura: number,
): boolean {
  return ref.max !== null && ref.max.index < puntos / 2 && distancia < holgura;
}
