/**
 * Lo que «Por decidir» (la cola de revisión, arriba de Movimientos desde el 023) dice igual en la
 * web y en el móvil: su recuento, adónde lleva y confirmar de una vez los traspasos exactos. Puro.
 */

/** Movimientos con «Por decidir» abierto: adonde llevan el aviso, los enlaces y la ruta vieja. */
export const DECIDE_HREF = "#/movimientos?decidir=1";

/** Cómo se llama la zona. */
export const DECIDE_TITLE = "Por decidir";

/** «Tienes 3 cosas por decidir.»: la fila de la hoja de avisos y la banda de Movimientos. */
export function decideText(n: number): string {
  return `Tienes ${n} ${n === 1 ? "cosa" : "cosas"} por decidir.`;
}

/** Lo que lee el lector en el menú: «Movimientos, 3 por decidir». */
export function entriesLabel(name: string, n: number): string {
  return n > 0 ? `${name}, ${n} por decidir` : name;
}

/**
 * El número de «Por decidir», el mismo en el menú, la campana y la pantalla (023): las decisiones
 * de toda la cola. Una respuesta guardada de antes del 023 no trae `total`; sin mes, vale la suya.
 */
export function decideCount(review: { total?: number | undefined; decisions: number }): number {
  return review.total ?? review.decisions;
}

/** Lo que hace falta de una propuesta de traspaso (sin depender de Zod). */
export interface ExactTransferInput {
  businessDaysApart: number;
  outgoing: { accountId: string };
  incoming: { accountId: string };
}

/**
 * Cuántas propuestas son exactas, como `isExactTransfer` del servidor (que es quien confirma):
 * como mucho un día hábil, entre dos cuentas distintas. El importe ya casa en toda propuesta.
 */
export function exactTransferCount(proposed: readonly ExactTransferInput[]): number {
  return proposed.filter(
    (t) => t.businessDaysApart <= 1 && t.outgoing.accountId !== t.incoming.accountId,
  ).length;
}

export const REVIEW_TEXTS = {
  undo: "Deshacer",
  undone: "Deshecho: vuelve a «Por decidir».",
  confirmExact: (n: number) => (n === 1 ? "Confirmar la exacta" : `Confirmar las ${n} exactas`),
  confirmedExact: (n: number) =>
    n === 1
      ? "Confirmada la transferencia que casaba exacta."
      : `Confirmadas las ${n} transferencias que casaban exactas.`,
  exactNote:
    "Mismo importe entre tus cuentas y como mucho un día hábil de diferencia. Las demás, una a una.",
} as const;
