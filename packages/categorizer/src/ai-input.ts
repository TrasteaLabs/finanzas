/**
 * Lo único que sale de casa hacia la IA (encargo 001, H3): el concepto saneado, el importe y si es
 * gasto o ingreso. Ni IBAN, ni series de 8 o más dígitos, ni movimientos de personas.
 */
import type { Cents } from "@finanzas/schema";
import { normalizeMerchant } from "./index";

export interface AiMovement {
  /** `normalizeMerchant(desc)`, sin IBAN ni series de ≥ 8 dígitos. */
  description: string;
  /** Valor absoluto. */
  amountCents: Cents;
  direction: "EXPENSE" | "INCOME";
}

/**
 * IBAN con o sin separadores (espacios o guiones cada 4). Los grupos son de dígitos, como en los
 * IBAN españoles: con letras se comería el comercio que va detrás («1332 TALLERES»).
 */
const IBAN = /\b[A-Z]{2}\d{2}(?:[\s-]?\d{4}){2,7}(?:[\s-]?\d{1,3})?\b/gi;
/** Una palabra que lleva 8 o más dígitos seguidos (referencias, cuentas, teléfonos…). */
const LONG_DIGITS = /\S*\d{8,}\S*/g;

/**
 * Palabras de Bizum, transferencia o traspaso. A esos movimientos no se les llama a la IA: se
 * quedan en la cola como hoy. Sin heurísticas de nombres propios (ante la duda, no se busca).
 */
const PERSON = /\b(BIZUM|TRANSF\w*|TRASP\w*|TRF)\b/;

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
}

/** `true` si parece Bizum, transferencia o traspaso. */
export function isPersonMovement(description: string): boolean {
  return PERSON.test(fold(description));
}

/**
 * Texto libre saneado para mandarlo como contexto (encargo 014): sin IBAN ni palabras con 8 o más
 * dígitos, en mayúsculas y sin acentos, con los espacios colapsados y como mucho `max` caracteres.
 * Vacío si no queda ninguna letra.
 */
export function sanitizeForAi(text: string, max = 160): string {
  const clean = fold(text.replace(IBAN, " ").replace(LONG_DIGITS, " "))
    .replace(LONG_DIGITS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
  return /[A-Z]/.test(clean) ? clean : "";
}

/** `null` si el concepto queda vacío o solo con números: no se llama a la IA. */
export function toAiMovement(m: { description: string; amountCents: Cents }): AiMovement | null {
  // El IBAN se quita antes de normalizar: después quedarían trozos («ES00»).
  const description = normalizeMerchant(m.description.replace(IBAN, " ").replace(LONG_DIGITS, " "))
    .replace(LONG_DIGITS, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[A-Z]/.test(description)) return null;
  return {
    description,
    amountCents: Math.abs(m.amountCents),
    direction: m.amountCents > 0 ? "INCOME" : "EXPENSE",
  };
}
