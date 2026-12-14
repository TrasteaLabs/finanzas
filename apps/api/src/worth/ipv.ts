/**
 * El valor estimado de la vivienda con el índice de precios de vivienda del INE (encargo 021).
 * Funciones puras: sin base de datos, sin red y sin reloj.
 *
 * valor = valor de partida × índice del último trimestre publicado ÷ índice del trimestre del valor
 * de partida.
 *
 * - Los índices van en milésimas enteras (183,389 → 183 389), como los publica el INE (tres
 *   decimales), así que la cuenta es exacta con enteros.
 * - Redondeo: al céntimo más cercano; la mitad justa, hacia arriba. Se calcula con `bigint` para
 *   que un valor grande por un índice no pierda precisión.
 * - Solo se estima un trimestre posterior al del valor de partida. Si el trimestre de partida aún no
 *   está publicado, el último que hay es anterior a él: el valor sigue siendo el de partida
 *   (`waitingBase`) y, cuando salga, la cuenta ya usa el suyo.
 * - Si falta un dato (el índice de partida con trimestres posteriores publicados, o un índice que no
 *   es un entero positivo), no se estima nada: nunca un cero ni un valor a medias.
 */

import type { HomeRegion } from "@finanzas/schema";

/**
 * La serie del índice general de cada comunidad en el INE: tabla 80270, «Índices por CCAA: general,
 * vivienda nueva y de segunda mano. Trimestrales», la de la base nueva. La de antes (tabla 25171,
 * IPV712 a IPV766) se quedó en 2025T4. Comprobados uno a uno con el `Nombre` de cada serie.
 */
export const REGION_SERIES: Record<HomeRegion, string> = {
  andalucia: "IPV1623",
  aragon: "IPV1638",
  asturias: "IPV1653",
  baleares: "IPV1668",
  canarias: "IPV1534",
  cantabria: "IPV1549",
  "castilla-leon": "IPV1564",
  "castilla-la-mancha": "IPV1579",
  cataluna: "IPV1594",
  valenciana: "IPV1392",
  extremadura: "IPV1407",
  galicia: "IPV1422",
  madrid: "IPV1437",
  murcia: "IPV1452",
  navarra: "IPV1467",
  "pais-vasco": "IPV1482",
  rioja: "IPV1497",
  ceuta: "IPV1512",
  melilla: "IPV1517",
};

/** Un dato del índice: el trimestre («2025T4») y su valor en milésimas. */
export interface IndexPoint {
  quarter: string;
  valueE3: number;
}

export type HomeEstimateResult =
  /** No hay índice con el que calcular. */
  | { kind: "NO_DATA" }
  /** Sin trimestre nuevo: vale lo de partida. `waitingBase`: su trimestre aún no se ha publicado. */
  | { kind: "BASE"; waitingBase: boolean; latestQuarter: string }
  /** Un valor estimado para `quarter`, con fecha el último día de ese trimestre. */
  | {
      kind: "ESTIMATE";
      quarter: string;
      asOf: string;
      valueCents: number;
      baseIndexE3: number;
      latestIndexE3: number;
    };

/** El trimestre de una fecha: 2025-11-20 → «2025T4». */
export function quarterOf(date: string): string {
  const month = Number(date.slice(5, 7));
  return `${date.slice(0, 4)}T${Math.ceil(month / 3)}`;
}

/** El último día de un trimestre: «2025T4» → 2025-12-31. */
export function quarterEnd(quarter: string): string {
  const year = quarter.slice(0, 4);
  const q = Number(quarter.slice(5));
  return `${year}-${["03-31", "06-30", "09-30", "12-31"][q - 1]}`;
}

/** El trimestre anterior: «2026T1» → «2025T4». */
export function previousQuarter(quarter: string): string {
  const year = Number(quarter.slice(0, 4));
  const q = Number(quarter.slice(5));
  return q === 1 ? `${year - 1}T4` : `${year}T${q - 1}`;
}

/** `base × num ÷ den`, al céntimo más cercano (la mitad, hacia arriba). Todo positivo. */
export function scaleCents(baseCents: number, num: number, den: number): number {
  const b = BigInt(baseCents);
  const n = BigInt(num);
  const d = BigInt(den);
  return Number((2n * b * n + d) / (2n * d));
}

const isQuarter = (q: string) => /^\d{4}T[1-4]$/.test(q);
const valid = (p: IndexPoint) =>
  isQuarter(p.quarter) && Number.isSafeInteger(p.valueE3) && p.valueE3 > 0;

/** El valor estimado de hoy a partir del valor de partida y la serie del índice. */
export function estimateHomeValue(input: {
  baseValueCents: number;
  baseDate: string;
  index: readonly IndexPoint[];
}): HomeEstimateResult {
  const points = input.index.filter(valid);
  if (points.length === 0 || !(input.baseValueCents > 0)) return { kind: "NO_DATA" };
  const latest = points.reduce((a, b) => (b.quarter > a.quarter ? b : a));
  const baseQuarter = quarterOf(input.baseDate);
  if (latest.quarter <= baseQuarter) {
    return {
      kind: "BASE",
      waitingBase: latest.quarter < baseQuarter,
      latestQuarter: latest.quarter,
    };
  }
  const base = points.find((p) => p.quarter === baseQuarter);
  if (base === undefined) return { kind: "NO_DATA" };
  return {
    kind: "ESTIMATE",
    quarter: latest.quarter,
    asOf: quarterEnd(latest.quarter),
    valueCents: scaleCents(input.baseValueCents, latest.valueE3, base.valueE3),
    baseIndexE3: base.valueE3,
    latestIndexE3: latest.valueE3,
  };
}

/** «183.389» (o 183.389 como número) → 183 389 milésimas; `null` si no es un índice válido. */
export function indexE3(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const e3 = Math.round(value * 1000);
  return e3 > 0 ? e3 : null;
}
