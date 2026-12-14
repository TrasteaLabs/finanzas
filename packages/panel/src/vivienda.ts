/**
 * La vivienda que se actualiza sola (encargo 021): cómo se dice de dónde sale su valor. Lo usan la
 * API (la nota de Patrimonio), la web y el móvil, para que digan lo mismo.
 */

const ORDINAL: Record<string, string> = { "1": "1.er", "2": "2.º", "3": "3.er", "4": "4.º" };

/** «2025T4» → «4.º trimestre de 2025». Lo que no es un trimestre se devuelve tal cual. */
export function trimestreEnPalabras(quarter: string): string {
  const match = /^(\d{4})T([1-4])$/.exec(quarter);
  if (match === null) return quarter;
  return `${ORDINAL[match[2] as string]} trimestre de ${match[1]}`;
}

/** La línea bajo la cifra de la vivienda cuando su valor es estimado. */
export function textoEstimacionVivienda(quarter: string): string {
  return `Estimado con el índice de precios de vivienda del INE, ${trimestreEnPalabras(quarter)}`;
}
