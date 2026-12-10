/**
 * Frase del mes por reglas (spec H2): la de respaldo cuando no hay IA, y la de siempre hasta P5.
 * Siempre devuelve una frase de 1 a `SENTENCE_MAX_CHARS` caracteres, con solo cifras de
 * `facts.numbers` (en euros enteros, días y porcentajes).
 *
 * Se arma con piezas en orden de importancia y se quitan desde la menos importante hasta que
 * cabe: la primera pieza siempre es corta.
 */
import type { MonthFacts } from "./facts";
import { formatEuros, formatPercent, monthName, shiftMonth } from "./format";

/** Longitud máxima de la frase del mes (diseno.md, «Avisos para el plan»). */
export const SENTENCE_MAX_CHARS = 180;

const euros = (cents: number) => formatEuros(Math.abs(cents));

function opening(f: MonthFacts): string {
  const month = monthName(f.month);
  // Más devoluciones que gastos: no es un gasto negativo, es que te han devuelto dinero.
  if (f.expenseCents < 0) return "Este mes te han devuelto más de lo que has gastado.";
  if (f.expenseCents <= 0 && f.incomeCents <= 0) {
    return f.day === 1
      ? `Empieza ${month}: aún no hay movimientos este mes.`
      : `Llevas ${f.day} días de ${month} sin gastos ni ingresos asentados.`;
  }
  if (f.expenseCents <= 0) {
    return `En ${month} han entrado ${euros(f.incomeCents)} y aún no has gastado nada.`;
  }
  const normal =
    f.expenseAverage3Cents === null || f.expenseAverage3Cents <= 0
      ? ""
      : `, y lo normal en un mes entero son ${euros(f.expenseAverage3Cents)}`;
  return `En ${month} llevas ${euros(f.expenseCents)} gastados${normal}.`;
}

function groupMove(f: MonthFacts): string | null {
  if (f.topRise) {
    return `${f.topRise.group} ya lleva ${euros(f.topRise.deltaCents)} más que en un mes normal (${formatPercent(f.topRise.percent)}).`;
  }
  if (f.topFall) {
    return `${f.topFall.group} va ${euros(f.topFall.deltaCents)} por debajo de lo normal a estas alturas.`;
  }
  return null;
}

function net(f: MonthFacts): string | null {
  if (f.incomeCents <= 0 || f.expenseCents <= 0 || Math.abs(f.netCents) < 50) return null;
  return f.netCents > 0
    ? `Entra ${euros(f.netCents)} más de lo que sale.`
    : `Sale ${euros(f.netCents)} más de lo que entra.`;
}

function balance(f: MonthFacts): string | null {
  if (f.balanceChangeCents === null || Math.abs(f.balanceChangeCents) < 50) return null;
  const previous = monthName(shiftMonth(f.month, -1));
  return `El saldo ha ${f.balanceChangeCents > 0 ? "subido" : "bajado"} ${euros(f.balanceChangeCents)} desde el cierre de ${previous}.`;
}

export function fallbackSentence(f: MonthFacts): string {
  const pieces = [opening(f), groupMove(f), net(f), balance(f)].filter(
    (p): p is string => p !== null,
  );
  // Los nombres de grupo los pone el usuario: si uno no cabe, la pieza se cae.
  const fitting = pieces.filter((p) => p.length <= SENTENCE_MAX_CHARS);
  let text = "";
  for (const piece of fitting) {
    const next = text === "" ? piece : `${text} ${piece}`;
    if (next.length <= SENTENCE_MAX_CHARS) text = next;
  }
  return text;
}
