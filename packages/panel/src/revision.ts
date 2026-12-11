/**
 * Lo que la Revisión de la web y la del móvil dicen igual (encargo 020): confirmar de una vez los
 * traspasos exactos. Puro.
 */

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
  confirmExact: (n: number) => (n === 1 ? "Confirmar la exacta" : `Confirmar las ${n} exactas`),
  confirmedExact: (n: number) =>
    n === 1
      ? "Confirmada la transferencia que casaba exacta."
      : `Confirmadas las ${n} transferencias que casaban exactas.`,
  exactNote:
    "Mismo importe entre tus cuentas y como mucho un día hábil de diferencia. Las demás, una a una.",
} as const;
