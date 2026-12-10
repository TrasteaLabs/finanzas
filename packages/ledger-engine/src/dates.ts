/**
 * Aritmética de fechas de calendario (YYYY-MM-DD) sin zona horaria ni "ahora".
 * Días hábiles = lunes a viernes; no se tienen en cuenta festivos.
 */

const MS_PER_DAY = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Número de días desde 1970-01-01 de una fecha YYYY-MM-DD.
 * Lanza `RangeError` si el formato es otro o la fecha no existe (2026-02-30).
 */
export function dayNumber(isoDate: string): number {
  const m = ISO_DATE.exec(isoDate);
  if (!m) throw new RangeError(`Fecha no válida (se espera YYYY-MM-DD): "${isoDate}"`);
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = Date.UTC(y, mo - 1, d);
  if (new Date(ms).toISOString().slice(0, 10) !== isoDate) {
    throw new RangeError(`Fecha inexistente: "${isoDate}"`);
  }
  return ms / MS_PER_DAY;
}

/** Días naturales de `a` a `b`, con signo (b − a). */
export function daysBetween(a: string, b: string): number {
  return dayNumber(b) - dayNumber(a);
}

/** Lunes a viernes. El día 0 (1970-01-01) fue jueves. */
function isWeekday(day: number): boolean {
  const dow = (((day + 4) % 7) + 7) % 7; // 0 = domingo
  return dow >= 1 && dow <= 5;
}

/**
 * Días hábiles que separan dos fechas, sin signo: cuántos días de lunes a viernes
 * hay en el intervalo (anterior, posterior]. Viernes → lunes = 1; mismo día = 0.
 */
export function businessDaysBetween(a: string, b: string): number {
  const [from, to] = [dayNumber(a), dayNumber(b)].sort((x, y) => x - y) as [number, number];
  const n = to - from;
  const fullWeeks = Math.floor(n / 7);
  let count = fullWeeks * 5;
  for (let day = from + fullWeeks * 7 + 1; day <= to; day++) {
    if (isWeekday(day)) count++;
  }
  return count;
}

function isoOfDay(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** La fecha `n` días después de `date` (`n` negativo = antes). */
export function addDays(date: string, n: number): string {
  return isoOfDay(dayNumber(date) + n);
}

/**
 * El día hábil de esa fecha o, si cae en sábado o domingo, el viernes anterior. Los festivos no
 * se tienen en cuenta (como en `businessDaysBetween`).
 */
export function previousBusinessDay(date: string): string {
  let day = dayNumber(date);
  while (!isWeekday(day)) day--;
  return isoOfDay(day);
}
