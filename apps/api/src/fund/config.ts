/**
 * El fondo de MyInvestor (encargo 003): ISIN, cuentas y símbolos de las fuentes de precio.
 * Es un solo fondo a propósito (herramienta personal, regla 1): no hay catálogo.
 */
export const FUND = {
  id: "fidelity-msci-world",
  isin: "IE00BYX5NX33",
  name: "Fidelity MSCI World Index Fund EUR P Acc",
  /** La cuenta del fondo en el libro (a precio de coste). La crea `ensureFundAccount`. */
  accountId: "myinvestor-fondo",
  /** La cuenta de efectivo de MyInvestor, de la que salen las compras. */
  cashAccountId: "myinvestor-cuenta",
  /** Símbolo de Yahoo Finance: el valor liquidativo diario (no la cotización de Stuttgart). */
  yahooSymbol: "0P0001CLDK.F",
  /** Identificador del fondo en markets.ft.com. */
  ftXid: "667887206",
  /** Trozos del concepto (normalizado) que identifican una compra del fondo. */
  purchasePatterns: ["msci world index p ac"],
  /** Palabra del concepto de BBVA que marca una salida hacia MyInvestor. */
  transferWord: "inversion",
} as const;

/** Minúsculas y sin tildes: así se comparan los conceptos con `purchasePatterns`. */
export function normalizeConcept(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}
