/**
 * Textos del periodo (encargo 010, P2): el «mes» de las cifras, natural o de nómina. Fechas
 * `YYYY-MM-DD`; los textos van con las abreviaturas de siempre («30 oct»).
 */
import { dayName, monthTitle, shortDate } from "./format";

/** Lo que los textos necesitan de un periodo (`Period` de `@finanzas/schema`, que encaja tal cual). */
export interface PeriodData {
  month: string;
  from: string;
  to: string;
  kind: "CALENDAR" | "PAYDAY";
  late: boolean;
  expectedOn: string | null;
  note: "NO_PAYDAY" | null;
}

/** «30 oct – 27 nov» (el mes natural, «1 nov – 30 nov»; abierto por retraso, «desde el 30 oct»). */
export function periodShort(p: PeriodData): string {
  return p.late ? `desde el ${shortDate(p.from)}` : `${shortDate(p.from)} – ${shortDate(p.to)}`;
}

/**
 * El rango que va bajo cada cifra de gasto (022), igual en Inicio, el detalle, el techo y el widget:
 * «del 1 al 30 nov», «del 27 oct al 26 nov»; abierto por retraso, «desde el 30 oct».
 */
export function periodRange(p: { from: string; to: string; late?: boolean | undefined }): string {
  if (p.late) return `desde el ${shortDate(p.from)}`;
  const sameMonth = p.from.slice(0, 7) === p.to.slice(0, 7);
  return `del ${sameMonth ? Number(p.from.slice(8, 10)) : shortDate(p.from)} al ${shortDate(p.to)}`;
}

/**
 * El chip de Inicio: «Noviembre · 30 oct – 27 nov»; con la nómina retrasada, «Noviembre · desde el
 * 30 oct · nómina retrasada»; con el mes natural, solo «Noviembre».
 */
export function periodLabel(p: PeriodData): string {
  const name = monthTitle(p.month);
  if (p.kind === "CALENDAR") return name;
  return p.late ? `${name} · ${periodShort(p)} · nómina retrasada` : `${name} · ${periodShort(p)}`;
}

/** La frase que explica un periodo raro, o `null` si no hay nada que explicar. */
export function periodNote(p: PeriodData): string | null {
  if (p.note === "NO_PAYDAY") return "Aún no sé cuál es tu nómina, así que uso el mes natural";
  if (p.late && p.expectedOn !== null) {
    return `Se esperaba el ${dayName(p.expectedOn)}; el mes sigue abierto`;
  }
  return null;
}
