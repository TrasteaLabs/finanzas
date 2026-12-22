/**
 * Textos del diagrama «Adónde fue el dinero» (encargo 010, P4; H17), iguales en la web y el móvil.
 * Puro: recibe lo mínimo (el `FlowResponse` del servidor encaja tal cual) y no lee el reloj. El
 * resumen en frase es lo que dice el lector de pantalla y lo que se ve junto al dibujo (H20): el
 * diagrama nunca se entiende solo por el dibujo.
 */
import { formatCents, monthName } from "./format";
import { type PeriodData, periodShort } from "./period";

export interface FlowNodeData {
  label: string;
  cents: number;
  pct: number;
  kind: string;
}

export interface FlowData {
  period: PeriodData;
  sources: readonly FlowNodeData[];
  uses: readonly FlowNodeData[];
  incomeCents: number;
  empty: boolean;
}

/** Los bloques que se nombran en la frase: lo que más pesa, sin «Te quedan» (va aparte). */
const TOP = 3;

const head = (flow: FlowData) => `En ${monthName(flow.period.month)} (${periodShort(flow.period)})`;

const top = (flow: FlowData) =>
  flow.uses
    .filter((n) => n.kind !== "LEFT")
    // Los préstamos van al final del diagrama, pero pueden ser lo que más pesa (022).
    .sort((a, b) => b.cents - a.cents)
    .slice(0, TOP)
    .map((n) => `${n.label} (${n.pct} %)`);

/**
 * La frase del diagrama: «En noviembre (30 oct – 29 nov) entraron 2.000,00 €. Lo que más: Vivienda
 * (40 %), Supermercado (20 %). Quedaron 300,00 €.». Sin ingresos: «… no entró nada»; sin
 * movimientos: «… no hay movimientos». Con modo privado, los importes salen tapados.
 */
export function flowSummary(flow: FlowData): string {
  if (flow.empty) return `${head(flow)} no hay movimientos.`;
  const draw = flow.sources.find((n) => n.kind === "SAVINGS_DRAW");
  const left = flow.uses.find((n) => n.kind === "LEFT");
  const parts = [
    flow.incomeCents > 0
      ? `${head(flow)} entraron ${formatCents(flow.incomeCents)}.`
      : `${head(flow)} no entró nada.`,
  ];
  if (draw) parts.push(`Salieron ${formatCents(draw.cents)} de tus ahorros.`);
  const names = top(flow);
  if (names.length > 0) parts.push(`Lo que más: ${names.join(", ")}.`);
  if (left) parts.push(`Quedaron ${formatCents(left.cents)}.`);
  return parts.join(" ");
}

/** La etiqueta de un bloque para el lector: «Supermercado: 123,45 €, 20 % del total». */
export function flowNodeLabel(node: FlowNodeData): string {
  return `${node.label}: ${formatCents(node.cents)}, ${node.pct} % del total`;
}

/** El texto de «Te quedan» cuando no queda nada, para el pie del diagrama. */
export const FLOW_TEXTS = {
  title: "Adónde fue el dinero",
  empty: "Este mes no hay movimientos",
  seeLast: "Ver el mes anterior",
  seeList: "Ver las cifras en lista",
  hideList: "Ocultar la lista",
  listCaption: "Cifras del diagrama",
  sources: "Lo que entró",
  uses: "A dónde fue",
  left: "Te quedan",
  columnName: "Concepto",
  columnAmount: "Importe",
  columnShare: "Parte",
} as const;
