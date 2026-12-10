/**
 * Cifras y fechas del panel (diseno.md, «Cifras y formato»), iguales en la web y en el móvil.
 *
 * - Saldos y movimientos con céntimos: «3.214,60 €». Agregados en euros enteros: «1.018 €».
 * - Signo menos tipográfico («−38,62 €») y espacio fino que no parte antes de «€» y «%».
 * - Redondeo a euros explícito: la mitad sube en valor absoluto (12,50 € → 13 €; −12,50 € → −13 €).
 * - Fechas y horas siempre en `Europe/Madrid` (con `Intl`), nunca en la zona del equipo.
 *
 * Puro: recibe las fechas, no lee el reloj.
 */

import { amountsHidden, MASKED_AMOUNT } from "./privacy";

/** Espacio fino que no parte (U+202F): entre la cifra y «€» o «%». */
export const NNBSP = " ";
/** Signo menos tipográfico (U+2212). */
export const MINUS = "−";
/** La zona de la casa: «hoy» y las horas se calculan aquí. */
export const TIME_ZONE = "Europe/Madrid";

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;
const MONTHS_SHORT = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
] as const;
const WEEKDAYS = [
  "domingo",
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado",
] as const;

const thousands = (n: number) => n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** Céntimos → euros enteros, con la mitad hacia arriba en valor absoluto. */
export function roundEuros(cents: number): number {
  const euros = Math.floor((Math.abs(cents) + 50) / 100);
  return cents < 0 && euros !== 0 ? -euros : euros;
}

/** «3.214,60 €», «−38,62 €». */
export function formatCents(cents: number): string {
  if (amountsHidden()) return MASKED_AMOUNT;
  const abs = Math.abs(cents);
  const whole = thousands(Math.floor(abs / 100));
  const dec = (abs % 100).toString().padStart(2, "0");
  return `${cents < 0 ? MINUS : ""}${whole},${dec}${NNBSP}€`;
}

/** Igual que `formatCents`, con «+» delante de lo que entra («+1.200,00 €»). */
export function formatSignedCents(cents: number): string {
  if (amountsHidden()) return MASKED_AMOUNT;
  return cents > 0 ? `+${formatCents(cents)}` : formatCents(cents);
}

/** Agregados en euros enteros: «1.018 €», «−312 €». */
export function formatEuros(cents: number): string {
  if (amountsHidden()) return MASKED_AMOUNT;
  const euros = roundEuros(cents);
  return `${euros < 0 ? MINUS : ""}${thousands(Math.abs(euros))}${NNBSP}€`;
}

/** «37 %». */
export function formatPercent(percent: number): string {
  return `${percent}${NNBSP}%`;
}

/**
 * Puntos básicos → porcentaje con signo y un decimal, a la mitad hacia arriba en valor absoluto:
 * 812 → «+8,1 %», −812 → «−8,1 %»; lo que redondea a cero va sin signo («0,0 %»).
 */
export function formatSignedPercent(basisPoints: number): string {
  const tenths = Math.floor((Math.abs(basisPoints) + 5) / 10);
  const sign = tenths === 0 ? "" : basisPoints < 0 ? MINUS : "+";
  return `${sign}${Math.floor(tenths / 10)},${tenths % 10}${NNBSP}%`;
}

/** Partes de un instante en Madrid. */
export interface LocalParts {
  /** `2026-11-07`. */
  date: string;
  /** `07:02`. */
  time: string;
}

const PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Fecha y hora de un instante en Madrid. */
export function localParts(at: Date): LocalParts {
  const p = Object.fromEntries(PARTS.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** «Hoy» en Madrid (`2026-11-01` para las 23:30 UTC del 31 oct). */
export function localDate(at: Date): string {
  return localParts(at).date;
}

/** Mes `YYYY-MM` desplazado `delta` meses. */
export function shiftMonth(month: string, delta: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + delta;
  const year = Math.floor(index / 12);
  return `${String(year).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** Días del mes `YYYY-MM`. */
export function daysInMonth(month: string): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

/** Último día del mes `YYYY-MM` (`2026-10-31`). */
export function lastDayOfMonth(month: string): string {
  return `${month}-${String(daysInMonth(month)).padStart(2, "0")}`;
}

const monthIndex = (date: string) => Number(date.slice(5, 7)) - 1;

/** «noviembre» (de `2026-11` o de `2026-11-07`). */
export function monthName(monthOrDate: string): string {
  return MONTHS[monthIndex(monthOrDate)] as string;
}

/** «Noviembre». */
export function monthTitle(monthOrDate: string): string {
  const name = monthName(monthOrDate);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** «31 oct». */
export function shortDate(date: string): string {
  return `${Number(date.slice(8, 10))} ${MONTHS_SHORT[monthIndex(date)]}`;
}

/** «sábado 7 nov». */
export function dayName(date: string): string {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return `${WEEKDAYS[weekday]} ${shortDate(date)}`;
}

/** El día anterior a `date`. */
export function previousDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** «nov» (de `2026-11` o de `2026-11-07`). */
export function shortMonth(monthOrDate: string): string {
  return MONTHS_SHORT[monthIndex(monthOrDate)] as string;
}
