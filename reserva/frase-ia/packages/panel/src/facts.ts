/**
 * Hechos del mes con reglas fijas (spec H2; plan «Hechos»): lo que la frase puede decir. Las reglas
 * calculan; quien redacta (las reglas de respaldo o, en P5, la IA) solo elige cómo decirlo.
 *
 * - Los agregados van en euros enteros (`roundEuros`) y los porcentajes, enteros.
 * - Un grupo **sube** si ya lleva más que su media de 3 meses (un mes normal entero): así un
 *   recibo grande a principio de mes no cuenta como subida. **Baja** si va por debajo de lo normal
 *   a estas alturas (`media × día / días del mes`), y solo desde el día `FALL_FROM_DAY`. Un grupo
 *   nuevo (sin media) no sube ni baja, y sin gasto en el mes ninguno sube ni baja.
 * - La media de gasto es la suma de las medias de 3 meses de cada grupo (la de `dashboard`).
 * - `numbers` son todas las cifras que una frase puede decir, ya redondeadas y en positivo.
 */
import { daysInMonth, roundEuros } from "./format";

export interface FactsGroup {
  name: string;
  totalCents: number;
  /** `null` = grupo nuevo, sin media con la que comparar. */
  averagePrevious3Cents: number | null;
}

export interface FactsInput {
  /** Hoy en Madrid (`2026-11-07`). */
  today: string;
  /**
   * El «mes» de las cifras (encargo 010): su nombre, su inicio y su fin. Sin él, el mes natural de
   * `today`. Con él, «día X de Y» cuenta desde `from` y la frase habla del mes de ese periodo.
   */
  period?: { month: string; from: string; to: string } | undefined;
  incomeCents: number;
  expenseCents: number;
  groups: readonly FactsGroup[];
  /** Saldo total de ahora. */
  totalCents: number;
  /** Cierre del mes anterior; `null` si no hay historia. */
  previousCloseCents: number | null;
  /** Hasta 3 meses anteriores con historia, del más reciente al más viejo. */
  previousMonths: readonly { month: string; incomeCents: number; expenseCents: number }[];
}

export interface GroupMove {
  group: string;
  /** Subida: lo gastado menos la media de un mes. Bajada: menos lo normal a estas alturas. */
  deltaCents: number;
  /** Lo gastado frente a lo normal en un mes entero, en % entero. */
  percent: number;
}

export interface MonthFacts {
  month: string;
  day: number;
  daysInMonth: number;
  expenseCents: number;
  incomeCents: number;
  expenseAverage3Cents: number | null;
  /** Ingresos − gastos. */
  netCents: number;
  /** Total − cierre del mes anterior. */
  balanceChangeCents: number | null;
  topRise: GroupMove | null;
  topFall: GroupMove | null;
  previousMonths: { month: string; expenseCents: number; incomeCents: number }[];
  numbers: number[];
}

/** Desde este día del mes se puede decir que un grupo «va por debajo». */
export const FALL_FROM_DAY = 15;

const utcDay = (date: string) =>
  Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));

/** Días enteros de `from` a `to` (fechas `YYYY-MM-DD`). */
const daysBetween = (from: string, to: string) =>
  Math.round((utcDay(to) - utcDay(from)) / 86_400_000);

/** División redondeada a la mitad hacia arriba, con enteros (`b > 0`). */
const divRound = (a: number, b: number) => Math.floor((2 * a + b) / (2 * b));

export function monthFacts(input: FactsInput): MonthFacts {
  const p = input.period;
  const month = p?.month ?? input.today.slice(0, 7);
  const day = p ? daysBetween(p.from, input.today) + 1 : Number(input.today.slice(8, 10));
  const days = p ? daysBetween(p.from, p.to) + 1 : daysInMonth(month);
  const previousMonths = input.previousMonths.slice(0, 3).map((m) => ({
    month: m.month,
    expenseCents: m.expenseCents,
    incomeCents: m.incomeCents,
  }));
  // La misma «media de 3 meses» que enseña la tarjeta de gasto: la suma de la de cada grupo.
  const averages = input.groups.map((g) => g.averagePrevious3Cents ?? 0);
  const averageSum = averages.reduce((n, a) => n + a, 0);
  const expenseAverage3Cents = averageSum > 0 ? averageSum : null;

  let topRise: GroupMove | null = null;
  let topFall: GroupMove | null = null;
  // Sin gasto este mes, ningún grupo «va por debajo»: aún no ha empezado.
  for (const g of input.expenseCents > 0 ? input.groups : []) {
    const average = g.averagePrevious3Cents;
    if (average === null || average <= 0) continue;
    const percent = divRound(Math.max(0, g.totalCents) * 100, average);
    // Sube: ya lleva más que en un mes normal entero (un recibo del día 3 no es «subir»).
    const rise = { group: g.name, deltaCents: g.totalCents - average, percent };
    // Baja: va por debajo de lo normal a estas alturas; antes del día 15 aún no se sabe.
    const fall = {
      group: g.name,
      deltaCents: g.totalCents - divRound(average * day, days),
      percent,
    };
    // Una diferencia de menos de 1 € no es noticia.
    if (roundEuros(rise.deltaCents) > 0 && (!topRise || rise.deltaCents > topRise.deltaCents)) {
      topRise = rise;
    }
    if (
      day >= FALL_FROM_DAY &&
      roundEuros(fall.deltaCents) < 0 &&
      (!topFall || fall.deltaCents < topFall.deltaCents)
    ) {
      topFall = fall;
    }
  }

  const netCents = input.incomeCents - input.expenseCents;
  const balanceChangeCents =
    input.previousCloseCents === null ? null : input.totalCents - input.previousCloseCents;

  const euros = (cents: number) => Math.abs(roundEuros(cents));
  const numbers = new Set<number>([day, days]);
  for (const cents of [input.expenseCents, input.incomeCents, netCents]) numbers.add(euros(cents));
  if (expenseAverage3Cents !== null) numbers.add(euros(expenseAverage3Cents));
  if (balanceChangeCents !== null) numbers.add(euros(balanceChangeCents));
  for (const move of [topRise, topFall]) {
    if (!move) continue;
    numbers.add(euros(move.deltaCents));
    numbers.add(move.percent);
  }
  for (const g of input.groups) {
    numbers.add(euros(g.totalCents));
    if (g.averagePrevious3Cents !== null) numbers.add(euros(g.averagePrevious3Cents));
  }
  for (const m of previousMonths) {
    numbers.add(euros(m.expenseCents));
    numbers.add(euros(m.incomeCents));
  }

  return {
    month,
    day,
    daysInMonth: days,
    expenseCents: input.expenseCents,
    incomeCents: input.incomeCents,
    expenseAverage3Cents,
    netCents,
    balanceChangeCents,
    topRise,
    topFall,
    previousMonths,
    numbers: [...numbers].sort((a, b) => a - b),
  };
}
