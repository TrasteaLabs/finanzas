import type { Rule } from "@finanzas/schema";
import { COUNTRY_CODES, LEGAL_SUFFIXES, PLACES } from "./merchant-noise";

/**
 * @finanzas/categorizer — normalización de comercios, reglas deterministas y
 * clasificador IA de respaldo (fase 5). Orden obligatorio: reglas → IA → revisión.
 */

export interface Categorization {
  categoryId: string;
  /** 1.0 si viene de una regla; la IA devuelve su propia confianza. */
  confidence: number;
  /** Explicación en lenguaje llano. Se guarda siempre en el asiento. */
  explanation: string;
  source: "RULE" | "AI";
}

/** Quita los acentos (á → a, ñ → n). */
function stripAccents(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "");
}

/**
 * Deja el nombre del comercio limpio para buscar reglas y agrupar:
 * quita fechas, números de tarjeta/terminal, prefijos típicos y colapsa espacios.
 * Ejemplo: "COMPRA TARJ. 4B 1234 MERCADONA S.A. CUENCA 12/01" → "MERCADONA".
 * Quita también puntuación suelta al principio y al final, los acentos ("Cafetería" →
 * "CAFETERIA") y, desde 014, la cola que no distingue al comercio (`trimTail`): "Repsol E.S.
 * 0098" → "REPSOL".
 */
export function normalizeMerchant(raw: string): string {
  return trimTail(cleanMerchant(raw));
}

/** La limpieza de siempre (antes de 014), sin `trimTail`: la usan las reglas de expresión. */
function cleanMerchant(raw: string): string {
  return stripAccents(raw)
    .toUpperCase()
    .replace(/\b(COMPRA|PAGO|TARJ|TARJETA|4B|CON|EN|RECIBO|TRANSFERENCIA|BIZUM)\b\.?/g, " ")
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.,:-]+|[\s.,:-]+$/g, "")
    .trim();
}

const LEGAL = new Set(LEGAL_SUFFIXES);
const COUNTRIES = new Set(COUNTRY_CODES);
/** Las de varias palabras primero, para que «PALMA DE MALLORCA» gane a una más corta. */
const PLACE_WORDS = PLACES.map((p) => p.split(" ")).sort((a, b) => b.length - a.length);
/** Restos de datáfono: números sueltos, «*123», «#4», «Nº12», «TPV», «TERMINAL». */
const TERMINAL = /^(?:\d+|[*#]\S*|NO?\.?º?\d+|TPV|TERM|TERMINAL)$/;
const bare = (word: string) => word.replace(/[.,:;-]+$/, "");

/**
 * Quita del final del comercio (encargo 014) lo que no lo distingue: restos de datáfono, la forma
 * jurídica, el país y la ciudad. Nunca la primera palabra: «MALAGA» o «SL» solos se quedan como
 * están, y una regla de una palabra sigue diciendo lo mismo. Solo por el final: el resultado es
 * siempre el principio del texto limpio, y dos variantes del mismo comercio quedan iguales.
 */
function trimTail(text: string): string {
  const words = text.split(" ");
  let changed = true;
  while (changed && words.length > 1) {
    changed = false;
    const last = bare(words[words.length - 1] as string);
    // El país solo detrás de algo más que el nombre («AMAZON EU LU», no «TIENDA ES»).
    if (TERMINAL.test(last) || LEGAL.has(last) || (words.length > 2 && COUNTRIES.has(last))) {
      words.pop();
      changed = true;
      continue;
    }
    const tail = words.map(bare);
    const place = PLACE_WORDS.find(
      (p) => p.length < words.length && p.every((w, i) => tail[words.length - p.length + i] === w),
    );
    if (place) {
      words.splice(words.length - place.length);
      changed = true;
    }
  }
  return words.join(" ").replace(/[\s.,:-]+$/, "");
}

// ---------------------------------------------------------------------------
// Reglas deterministas
// ---------------------------------------------------------------------------

export interface CategorizeInput {
  accountId: string;
  amountCents: number;
  description: string;
  rawText: string;
}

export interface RuleMatch {
  rule: Rule;
  categoryId: string;
  /** En español, cita la regla. */
  explanation: string;
}

const FIELD_LABEL = { description: "el comercio", rawText: "el texto original" } as const;
const OPERATOR_LABEL = {
  EQUALS: "es",
  CONTAINS: "contiene",
  STARTS_WITH: "empieza por",
  REGEX: "coincide con la expresión",
} as const;

/** `description` se normaliza como comercio; `rawText`, solo en mayúsculas y sin acentos. */
function normalizeField(field: Rule["match"]["field"], text: string): string {
  return field === "description" ? normalizeMerchant(text) : stripAccents(text).toUpperCase();
}

function matches(rule: Rule, input: CategorizeInput): boolean {
  const { match } = rule;
  if (match.accountId !== undefined && match.accountId !== input.accountId) return false;
  const range = match.amountCents;
  if (range?.minCents !== undefined && input.amountCents < range.minCents) return false;
  if (range?.maxCents !== undefined && input.amountCents > range.maxCents) return false;

  if (match.operator === "REGEX") {
    // Contra el comercio limpio de siempre: una expresión escrita antes de 014 puede contar con
    // la ciudad o el número del final («tienda \d+»), y quitarlos la dejaría sin casar.
    const text =
      match.field === "description"
        ? cleanMerchant(input.description)
        : normalizeField(match.field, input[match.field]);
    // La expresión no se pasa a mayúsculas (\d dejaría de ser \d): se compara sin distinguirlas.
    return new RegExp(stripAccents(match.value), "i").test(text);
  }
  const text = normalizeField(match.field, input[match.field]);
  const value = normalizeField(match.field, match.value);
  // Un valor que se normaliza a vacío (p. ej. "COMPRA") casaría con todo: no casa con nada.
  if (value === "") return false;
  if (match.operator === "EQUALS") return text === value;
  if (match.operator === "CONTAINS") return text.includes(value);
  return text.startsWith(value);
}

function specificity(rule: Rule): number {
  return (
    (rule.match.accountId !== undefined ? 1 : 0) + (rule.match.amountCents !== undefined ? 1 : 0)
  );
}

/** Negativo si `a` gana a `b`: prioridad, especificidad, más reciente, id menor. */
function compareRules(a: Rule, b: Rule): number {
  if (a.priority !== b.priority) return b.priority - a.priority;
  if (specificity(a) !== specificity(b)) return specificity(b) - specificity(a);
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? -1 : 1;
}

function explain(rule: Rule): string {
  const { field, operator, value } = rule.match;
  const shown = operator === "REGEX" ? value : normalizeField(field, value);
  return `Regla: ${FIELD_LABEL[field]} ${OPERATOR_LABEL[operator]} "${shown}"`;
}

/**
 * Aplica las reglas activas que asignan categoría y devuelve la ganadora, o `null`.
 * Desempate: mayor prioridad → más específica → más reciente → id menor.
 */
export function categorize(input: CategorizeInput, rules: readonly Rule[]): RuleMatch | null {
  let winner: { rule: Rule; categoryId: string } | undefined;
  for (const rule of rules) {
    const categoryId = rule.action.categoryId;
    if (!rule.enabled || categoryId === undefined || !matches(rule, input)) continue;
    if (!winner || compareRules(rule, winner.rule) < 0) winner = { rule, categoryId };
  }
  return winner ? { ...winner, explanation: explain(winner.rule) } : null;
}

/**
 * Regla `CORRECTION` a partir de una corrección manual (regla 4): el comercio normalizado
 * pasa a esa categoría. Si ya hay una regla con el mismo `match`, se actualiza su acción
 * (y se reactiva) en lugar de crear otra. `null` si el comercio queda vacío.
 */
export function ruleFromCorrection(
  input: CategorizeInput,
  categoryId: string,
  rules: readonly Rule[],
  ctx: { id: string; now: string },
): { rule: Rule; created: boolean } | null {
  const merchant = normalizeMerchant(input.description);
  if (merchant === "") return null;

  const existing = rules.find(
    (r) =>
      r.match.field === "description" &&
      r.match.operator === "EQUALS" &&
      normalizeField("description", r.match.value) === merchant &&
      r.match.accountId === undefined &&
      r.match.amountCents === undefined,
  );
  if (existing) {
    return {
      rule: { ...existing, enabled: true, action: { ...existing.action, categoryId } },
      created: false,
    };
  }
  return {
    rule: {
      id: ctx.id,
      priority: 0,
      match: { field: "description", operator: "EQUALS", value: merchant },
      action: { categoryId },
      origin: "CORRECTION",
      createdAt: ctx.now,
      enabled: true,
    },
    created: true,
  };
}
