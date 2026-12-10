/**
 * Periodos de las cifras (encargo 010, P2): matemáticas puras. Un periodo es el «mes» del panel:
 * el natural (del 1 al último día) o el de nómina (de un cobro al día antes del siguiente). Sin
 * E/S ni "ahora" (`today` entra como parámetro).
 *
 * Reglas escritas:
 * - **Cobro regular** (`regularCobros`): de dos cobros en un mes, el más cercano al día habitual
 *   (el del último mes con un solo cobro; sin él, el de mayor importe). Así la paga extra no corta.
 *   La comparte `nextPayday` (recibos): las dos deciden lo mismo.
 * - **Periodo de nómina** (`payPeriods`): se corta en cada cobro regular. El último acaba el día
 *   antes de la nómina siguiente prevista; si ya pasó sin cobro, sigue abierto hasta hoy (`late`).
 * - **Nombre**: el mes del día central del periodo (30 oct – 27 nov → noviembre), así una nómina
 *   adelantada por caer en fin de semana no cambia el nombre. Con la nómina hacia el día 15-17 dos
 *   periodos seguidos caerían en el mismo mes: al segundo se le pone el mes de su último día, y así
 *   dos periodos seguidos nunca se llaman igual.
 */
import type { Period } from "@finanzas/schema";
import type { Cobro } from "./bills";
import { addDays, daysBetween } from "./dates";

function dayOf(date: string): number {
  return Number(date.slice(8, 10));
}

/** Del 1 al último día de `month` (`YYYY-MM`). */
export function calendarPeriod(month: string): Period {
  const year = Number(month.slice(0, 4));
  const last = new Date(Date.UTC(year, Number(month.slice(5, 7)), 0)).getUTCDate();
  return {
    month,
    from: `${month}-01`,
    to: `${month}-${String(last).padStart(2, "0")}`,
    kind: "CALENDAR",
    late: false,
    expectedOn: null,
    note: null,
  };
}

/**
 * La fecha del cobro regular de cada mes con cobros hasta `today`, en orden. De dos en un mes,
 * el más cercano al día habitual (a igual distancia, el más reciente).
 */
export function regularCobros(cobros: Cobro[], today: string): string[] {
  const byMonth = new Map<string, Cobro[]>();
  for (const c of cobros) {
    if (c.date > today) continue;
    const month = c.date.slice(0, 7);
    byMonth.set(month, [...(byMonth.get(month) ?? []), c]);
  }
  const months = [...byMonth.keys()].sort();
  const singles = months.filter((m) => byMonth.get(m)?.length === 1);
  const singleMonth = singles[singles.length - 1];
  const usual =
    singleMonth === undefined
      ? null
      : dayOf(((byMonth.get(singleMonth) as Cobro[])[0] as Cobro).date);
  // Un día 1 que cae en fin de semana se cobra el viernes anterior (día 29-31): cuenta como el 1.
  const circularDistance = (a: number, b: number) =>
    Math.min(Math.abs(a - b), 30 - Math.abs(a - b));
  return months.map((m) => {
    const list = [...(byMonth.get(m) as Cobro[])].sort((a, b) => {
      const byDistance =
        usual === null
          ? b.amountCents - a.amountCents
          : circularDistance(dayOf(a.date), usual) - circularDistance(dayOf(b.date), usual);
      return byDistance || b.date.localeCompare(a.date);
    });
    return (list[0] as Cobro).date;
  });
}

/** El mes (`YYYY-MM`) del día central de `from`–`to`. */
function centralMonth(from: string, to: string): string {
  return addDays(from, Math.floor(daysBetween(from, to) / 2)).slice(0, 7);
}

function period(from: string, to: string, late: boolean, expectedOn: string | null): Period {
  return {
    month: centralMonth(from, to),
    from,
    to,
    kind: "PAYDAY",
    late,
    expectedOn,
    note: null,
  };
}

/**
 * Los periodos de nómina, del más viejo al actual. `next` es la nómina siguiente prevista (la de
 * `nextPayday`); sin ella, el último periodo llega hasta hoy. Sin cobros, `[]`.
 */
export function payPeriods(
  cobros: Cobro[],
  today: string,
  next: { on: string; late: boolean } | null,
): Period[] {
  const starts = regularCobros(cobros, today);
  const periods = starts.map((from, i) => {
    const following = starts[i + 1];
    if (following !== undefined) return period(from, addDays(following, -1), false, null);
    if (next === null) return period(from, today, false, null);
    if (next.late) return period(from, today, true, next.on);
    // El día de la nómina esperada aún no es «retrasada», pero hoy tiene que caer en un periodo.
    const end = addDays(next.on, -1);
    return period(from, end < today ? today : end, false, null);
  });
  for (let i = 1; i < periods.length; i++) {
    const current = periods[i] as Period;
    if (current.month === (periods[i - 1] as Period).month) current.month = current.to.slice(0, 7);
  }
  return periods;
}

/** El periodo que contiene `date` (los extremos incluidos), o `null`. */
export function periodOf(periods: readonly Period[], date: string): Period | null {
  return periods.find((p) => p.from <= date && date <= p.to) ?? null;
}

/** El día del periodo en que está `date`: 1 el primer día. */
export function daysInto(period: Period, date: string): number {
  return daysBetween(period.from, date) + 1;
}
