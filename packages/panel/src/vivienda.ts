/**
 * La vivienda que se actualiza sola (encargo 021): cómo se dice de dónde sale su valor. Lo usan la
 * API (la nota de Patrimonio), la web y el móvil, para que digan lo mismo.
 */

import { type FundData, fundView, homeShareText } from "./patrimonio";
import { loanTexts, TEXTS } from "./view";

const ORDINAL: Record<string, string> = { "1": "1.er", "2": "2.º", "3": "3.er", "4": "4.º" };

/** «2025T4» → «4.º trimestre de 2025». Lo que no es un trimestre se devuelve tal cual. */
export function trimestreEnPalabras(quarter: string): string {
  const match = /^(\d{4})T([1-4])$/.exec(quarter);
  if (match === null) return quarter;
  return `${ORDINAL[match[2] as string]} trimestre de ${match[1]}`;
}

/** La línea bajo la cifra de la vivienda cuando su valor es estimado. */
export function textoEstimacionVivienda(quarter: string): string {
  return `Estimado con el índice de precios de vivienda del INE, ${trimestreEnPalabras(quarter)}`;
}

/** Lo que hace falta de una fila de «Tengo» (`NetWorthItem`) para su texto pequeño. */
export interface FilaTengoDatos {
  kind: string;
  valueCents: number | null;
  asOf: string | null;
  stale: boolean;
  note: string | null;
  estimatedQuarter?: string | null | undefined;
  /** De la vivienda: lo que vale entera y mi parte (022). */
  fullValueCents?: number | null | undefined;
  sharePct?: number | undefined;
  /** Del fondo: lo puesto y lo ganado (022). */
  fund?: FundData | undefined;
}

/**
 * El texto bajo el nombre de una fila de «Tengo», igual en la web y el móvil: sin valor, que falta;
 * la vivienda estimada, de dónde sale; con fecha, de cuándo es (y si ya es viejo); si no, su nota.
 * Una vivienda a medias dice primero qué parte es tuya, y el fondo, lo puesto y lo ganado (022).
 */
export function subTengo(item: FilaTengoDatos): string {
  if (item.valueCents === null) return TEXTS.noValue;
  if (item.fund) {
    const v = fundView(item.fund);
    return [v.put, v.gain, v.price].filter(Boolean).join(" · ");
  }
  const share = homeShareText(item);
  return share === null ? fechaTengo(item) : `${share} · ${fechaTengo(item)}`;
}

function fechaTengo(item: FilaTengoDatos): string {
  if (item.estimatedQuarter) {
    return `${textoEstimacionVivienda(item.estimatedQuarter)}${item.stale ? " · ya es viejo" : ""}`;
  }
  if (item.asOf) return `${loanTexts.valueOf(item.asOf)}${item.stale ? " · ya es viejo" : ""}`;
  return item.note ?? (item.kind === "ACCOUNTS" ? "saldo de hoy" : "precio del día");
}
