/**
 * El periodo de las cifras (encargo 010, P2). Con el ajuste `DAY_1`, el mes natural (como siempre);
 * con `PAYDAY`, de cobro a cobro de la nómina (`paydayOf`, la del 007). Sin nómina conocida, el mes
 * natural con la nota `NO_PAYDAY`. Para un mes pedido que no tiene periodo de nómina (anterior al
 * primer cobro), el mes natural sin nota: es historia, no un aviso.
 */
import { addDays, calendarPeriod, nextPayday, payPeriods, periodOf } from "@finanzas/ledger-engine";
import type { Period } from "@finanzas/schema";
import { loadContext, paydayCobros } from "../bills/month";
import type { Db } from "../db/db";
import { getAppSettings } from "../plan/settings";
import { shiftMonth } from "./dashboard";

/** Los periodos de nómina de hoy (`[]` sin nómina conocida), del más viejo al actual. */
function paydayPeriods(db: Db, today: string): Period[] {
  const cobros = paydayCobros(loadContext(db, today));
  return payPeriods(cobros, today, nextPayday(cobros, today));
}

/**
 * El periodo de `month`. Sin uno con ese nombre, el mes natural, sin contar ningún día dos veces: el
 * de justo antes del primer cobro acaba la víspera; uno que ya ha empezado dentro de un periodo de
 * nómina (la siguiente se retrasa, o un mes no hubo) es ese periodo; y uno futuro empieza cuando
 * acaba el periodo en curso.
 */
function periodNamed(periods: readonly Period[], month: string, today: string): Period {
  const named = periods.find((p) => p.month === month);
  if (named !== undefined) return named;
  const natural = calendarPeriod(month);
  const around = periodOf(periods, natural.from);
  if (around !== null) {
    return natural.from <= today ? around : { ...natural, from: addDays(around.to, 1) };
  }
  const first = periods[0];
  return first !== undefined && natural.from < first.from && natural.to >= first.from
    ? { ...natural, to: addDays(first.from, -1) }
    : natural;
}

/** El periodo de cada mes, leyendo la nómina una sola vez (los resultados piden hasta 8). */
export function periodFinder(db: Db, today: string): (month: string) => Period {
  const periods = getAppSettings(db).monthStart === "DAY_1" ? [] : paydayPeriods(db, today);
  return (month) => periodNamed(periods, month, today);
}

/**
 * El periodo de `month` (`YYYY-MM`; sin él, el que contiene hoy) y los `n` anteriores, del más viejo
 * al más reciente. Con el mes natural, siempre `n`; con el de nómina, los que haya.
 */
export function periodWithPrevious(
  db: Db,
  today: string,
  month?: string,
  n = 3,
): { period: Period; previous: Period[] } {
  const natural = (m: string, note: Period["note"] = null) => ({
    period: { ...calendarPeriod(m), note },
    previous: Array.from({ length: n }, (_, i) => calendarPeriod(shiftMonth(m, i - n))),
  });
  const target = month ?? today.slice(0, 7);
  if (getAppSettings(db).monthStart === "DAY_1") return natural(target);

  const periods = paydayPeriods(db, today);
  if (periods.length === 0) return natural(target, "NO_PAYDAY");
  const found =
    (month === undefined ? periodOf(periods, today) : null) ?? periodNamed(periods, target, today);
  const at = periods.indexOf(found);
  if (at < 0) return { ...natural(target), period: found };
  return { period: found, previous: periods.slice(Math.max(0, at - n), at) };
}

/** El periodo de `month` (sin él, el de hoy). */
export function periodFor(db: Db, today: string, month?: string): Period {
  return periodWithPrevious(db, today, month).period;
}

/** Los `n` periodos anteriores a `period`, del más viejo al más reciente. */
export function previousPeriods(db: Db, today: string, period: Period, n = 3): Period[] {
  return periodWithPrevious(db, today, period.month, n).previous;
}
