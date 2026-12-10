/**
 * Lo que sale de casa para la frase del mes (encargo 002, P5, H3). Los hechos ya son agregados
 * (euros, porcentajes, días); lo único personal que podrían llevar es el nombre de un grupo, que
 * pone el usuario («Boda de Marta»). Solo viajan los nombres de `DEFAULT_CATEGORIES`; cualquier
 * otro sale como «otro grupo». Nunca cuentas, conceptos, comercios ni IBAN: no están en los hechos.
 */
import type { AiFacts, AiGroupMove } from "@finanzas/ai";
import type { GroupMove, MonthFacts } from "@finanzas/panel";
import { DEFAULT_CATEGORIES } from "../db/migrations";

export const OTHER_GROUP = "otro grupo";

const DEFAULT_NAMES: ReadonlySet<string> = new Set(DEFAULT_CATEGORIES.map((c) => c.name));

function move(m: GroupMove | null): AiGroupMove | null {
  if (m === null) return null;
  return {
    group: DEFAULT_NAMES.has(m.group) ? m.group : OTHER_GROUP,
    deltaCents: m.deltaCents,
    percent: m.percent,
  };
}

export function toAiFacts(f: MonthFacts): AiFacts {
  return {
    month: f.month,
    day: f.day,
    daysInMonth: f.daysInMonth,
    expenseCents: f.expenseCents,
    incomeCents: f.incomeCents,
    expenseAverage3Cents: f.expenseAverage3Cents,
    netCents: f.netCents,
    balanceChangeCents: f.balanceChangeCents,
    topRise: move(f.topRise),
    topFall: move(f.topFall),
    previousMonths: f.previousMonths.map((m) => ({ ...m })),
    numbers: [...f.numbers],
  };
}
