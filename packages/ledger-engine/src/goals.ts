/**
 * Objetivos, cuenta común y techo de gasto (encargo 010, P3): matemáticas puras. Nada aquí escribe
 * en el libro ni lee el reloj (`today` entra como parámetro). Importes en céntimos enteros.
 *
 * Reglas escritas:
 * - **Libre** = saldo de la cuenta común − suma de lo apartado. Si es negativo, `usedCents` dice
 *   cuánto de lo apartado se ha usado.
 * - **Porcentaje** de un objetivo: entero a la baja, con tope de 99 mientras falte algo; al llegar a
 *   la meta es 100 y está «conseguido».
 * - **Ritmo**: lo que falta entre los meses que quedan hasta la fecha, contando el mes de hoy y el
 *   de la fecha, redondeado hacia arriba al céntimo. Sin fecha, conseguido o con la fecha pasada,
 *   no hay ritmo (con la fecha pasada y dinero por poner, `overdue`).
 * - **Sugerencia de techo**: la media de los 3 periodos anteriores redondeada a 50 € (5.000
 *   céntimos), la mitad hacia arriba; con menos de 3 periodos, ninguna.
 * - **Estado del techo**: OK por debajo del 90 %, NEAR del 90 % al 100 % (el 100 incluido), OVER
 *   por encima.
 */
import type { GoalView } from "@finanzas/schema";

export interface GoalRow {
  id: string;
  name: string;
  targetCents: number;
  savedCents: number;
  dueOn: string | null;
}

export interface GoalsSummary {
  savedCents: number;
  freeCents: number;
  /** Lo usado de lo apartado: > 0 solo con libre negativo. */
  usedCents: number;
  goals: GoalView[];
}

function monthsInclusive(from: string, to: string): number {
  const diff =
    (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
    (Number(to.slice(5, 7)) - Number(from.slice(5, 7)));
  return diff + 1;
}

/** Libre de la cuenta común y cada objetivo con su porcentaje y su ritmo. */
export function goalsSummary(
  balanceCents: number,
  goals: readonly GoalRow[],
  today: string,
): GoalsSummary {
  const savedCents = goals.reduce((n, g) => n + g.savedCents, 0);
  const freeCents = balanceCents - savedCents;
  const views = goals.map((g): GoalView => {
    const done = g.savedCents >= g.targetCents;
    const leftCents = done ? 0 : g.targetCents - g.savedCents;
    const pct = done ? 100 : Math.min(99, Math.floor((g.savedCents * 100) / g.targetCents));
    const overdue = !done && g.dueOn !== null && g.dueOn < today;
    const perMonthCents =
      done || overdue || g.dueOn === null
        ? null
        : Math.ceil(leftCents / monthsInclusive(today, g.dueOn));
    return {
      id: g.id,
      name: g.name,
      targetCents: g.targetCents,
      savedCents: g.savedCents,
      dueOn: g.dueOn,
      pct,
      done,
      overdue,
      perMonthCents,
      leftCents,
    };
  });
  return { savedCents, freeCents, usedCents: freeCents < 0 ? -freeCents : 0, goals: views };
}

/** 50 € en céntimos. */
const CAP_STEP = 5_000;

/** El techo que se propone: la media de 3 periodos a 50 €, o `null` si no hay 3 (o sale 0). */
export function suggestCap(previousTotals: readonly number[]): number | null {
  if (previousTotals.length < 3) return null;
  const sum =
    (previousTotals[0] as number) + (previousTotals[1] as number) + (previousTotals[2] as number);
  const avg = Math.floor((2 * sum + 3) / 6);
  const rounded = Math.floor((avg + CAP_STEP / 2) / CAP_STEP) * CAP_STEP;
  return rounded > 0 ? rounded : null;
}

export type CapStateName = "OK" | "NEAR" | "OVER";

/** Porcentaje entero (a la baja) del gasto sobre el techo y su estado. `capCents` > 0. */
export function capState(
  spentCents: number,
  capCents: number,
): { pct: number; state: CapStateName } {
  const pct = Math.floor((spentCents * 100) / capCents);
  if (spentCents > capCents) return { pct, state: "OVER" };
  return { pct, state: spentCents * 100 >= 90 * capCents ? "NEAR" : "OK" };
}
