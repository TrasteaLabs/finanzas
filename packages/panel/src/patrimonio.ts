/**
 * Los textos de las cifras de patrimonio (encargo 022), los mismos en la web y el móvil: la
 * comparación con el cierre del mes pasado, Tengo y Debo, mi parte de un préstamo o de la vivienda y
 * lo que vale y gana el fondo.
 */
import { formatEuros, formatPercent, formatSignedPercent, shortDate } from "./format";

/** Hay cierre, pero le falta el precio o el valor de entonces: no se compara. */
export const NO_PREVIOUS = "sin dato del mes pasado";

/**
 * «1.286 € más que el 31 oct», «igual que el 31 oct» o que falta el dato. `null` sin historia (sin
 * fecha de cierre).
 */
export function compareClose(
  cents: number,
  previousCents: number | null,
  date: string | null,
): string | null {
  if (date === null) return null;
  if (previousCents === null) return NO_PREVIOUS;
  const diff = cents - previousCents;
  if (Math.abs(diff) < 50) return `igual que el ${shortDate(date)}`;
  return `${formatEuros(Math.abs(diff))} ${diff < 0 ? "menos" : "más"} que el ${shortDate(date)}`;
}

/**
 * «5.000 € más que el 14 mar 2025»: lo que ha cambiado un valor puesto a mano (o estimado) desde el
 * anterior de su historial, que viene del más nuevo al más viejo. `null` si no hay otro.
 */
export function valueChange(v: {
  valueCents: number | null;
  history: ReadonlyArray<{ valueCents: number; asOf: string }>;
}): string | null {
  const before = v.history[1];
  if (v.valueCents === null || before === undefined) return null;
  return `${compareClose(v.valueCents, before.valueCents, before.asOf)} ${before.asOf.slice(0, 4)}`;
}

/** Lo que se compara del neto: su importe y su cierre. Un servidor de antes no manda la fecha. */
export function compareNet(
  w: {
    netCents: number;
    previousNetCents: number | null;
    previousNetDate?: string | null | undefined;
  },
  fallbackDate: string | null,
): string | null {
  const date =
    w.previousNetDate === undefined
      ? w.previousNetCents === null
        ? null
        : fallbackDate
      : w.previousNetDate;
  return compareClose(w.netCents, w.previousNetCents, date);
}

/** Lo que debes tú de un préstamo y, si va a medias, de cuánto en total. */
export function myDebt(l: {
  pendingCents: number | null;
  myPendingCents: number | null;
  sharePct: number;
}): { cents: number; of: string | null } | null {
  if (l.pendingCents === null) return null;
  return {
    cents: l.myPendingCents ?? l.pendingCents,
    of: l.sharePct < 100 ? `de ${formatEuros(l.pendingCents)} en total` : null,
  };
}

/** «tu 50 % de 200.000 €»; `null` si es entera tuya o no se sabe. */
export function homeShareText(item: {
  sharePct?: number | undefined;
  fullValueCents?: number | null | undefined;
}): string | null {
  if (item.sharePct === undefined || item.sharePct >= 100 || item.fullValueCents == null) {
    return null;
  }
  return `tu ${formatPercent(item.sharePct)} de ${formatEuros(item.fullValueCents)}`;
}

export interface FundData {
  contributedCents: number;
  plannedCents: number;
  gainCents: number | null;
  gainBasisPoints: number | null;
  price: { date: string } | null;
}

export interface FundView {
  /** Lo que vale: lo que has puesto más lo que ganas (lo mismo que suma el saldo total). */
  worthCents: number;
  /** «has puesto 1.000 €». */
  put: string;
  /** «ganas 80 € (+8,1 %)»; `null` sin precio. */
  gain: string | null;
  /** «precio del 5 nov» o que aún no lo hay. */
  price: string;
}

/** El fondo en tres cifras que suman: vale = has puesto + ganas. */
export function fundView(p: FundData): FundView {
  const putCents = p.contributedCents + p.plannedCents;
  const gainCents = p.gainCents ?? 0;
  const percent = p.gainBasisPoints === null ? "" : ` (${formatSignedPercent(p.gainBasisPoints)})`;
  const gain =
    p.gainCents === null
      ? null
      : Math.abs(gainCents) < 50
        ? `ni ganas ni pierdes${percent}`
        : `${gainCents > 0 ? "ganas" : "pierdes"} ${formatEuros(Math.abs(gainCents))}${percent}`;
  return {
    worthCents: putCents + gainCents,
    put: `has puesto ${formatEuros(putCents)}`,
    gain,
    price:
      p.price === null ? "aún no hay precio del fondo" : `precio del ${shortDate(p.price.date)}`,
  };
}
