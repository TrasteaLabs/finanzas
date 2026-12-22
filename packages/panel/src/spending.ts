/**
 * La vista del gasto del panel de escritorio (encargo 014): la tarjeta «Gasto de <mes>» con sus
 * tres fichas y la gráfica apilada de 12 meses. Solo textos y números ya decididos; la web (y el
 * móvil, después) los pinta. Los colores los pone el cliente por `slot` (paleta de categorías de
 * Cristal en claro y oscuro); «Sin categoría» va en gris y «Otras» agrupa lo que no cabe.
 */
import { formatCents, formatEuros, monthName, shortMonth } from "./format";
import { entriesHref, monthFilter } from "./movimientos";
import { type PeriodData, periodRange } from "./period";

/** Una parte de una cifra tal como llega del servidor: una categoría o un comercio. */
export interface PartData {
  categoryId: string | null;
  name: string;
  cents: number;
}

/** Lo que llega en `PanelResponse.spending` (sin depender de Zod). */
export interface SpendingData {
  month: string;
  totalCents: number;
  normalCents: number | null;
  loans: { cents: number; count: number; paidCount: number } | null;
  /** `cents`, lo cargado en el periodo; `monthlyCents`, lo que cuestan al mes (022). */
  subscriptions: {
    cents?: number | undefined;
    monthlyCents: number;
    count: number;
    proratedCount: number;
  };
  rest: {
    cents: number;
    top: { categoryId: string | null; name: string; cents: number } | null;
  };
  /** De qué está hecha cada ficha (022); ausente en un servidor anterior. */
  parts?:
    | {
        loans: readonly PartData[];
        subscriptions: readonly PartData[];
        rest: readonly PartData[];
      }
    | undefined;
  /** Los meses enteros que entran en «lo normal» (022). */
  normalMonths?: readonly { month: string; cents: number }[] | undefined;
  year: {
    months: readonly string[];
    firstMonth: string | null;
    /** Desde qué mes cuenta la media: el primero con datos de casi todos sus días (022). */
    firstWholeMonth?: string | null | undefined;
    series: readonly {
      categoryId: string | null;
      name: string;
      color: string | null;
      cents: readonly number[];
    }[];
  };
}

/**
 * A dónde lleva cada ficha: el cliente decide la ruta. Préstamos abre el detalle del mes en esa
 * categoría (022): la ficha son las cuotas cargadas, no la deuda.
 */
export type SpendingTarget = "LOANS" | "SUBSCRIPTIONS" | "MONTH";

/**
 * Adónde lleva una ficha: a su página o, si este mes aún no se ha cobrado ninguna cuota, a los
 * préstamos de Recibos, que es donde están las pendientes; el detalle del mes no enseñaría nada (022).
 */
export type SpendingPlace = SpendingTarget | "LOAN_BILLS";

/** La categoría de los préstamos en el detalle del mes. */
export const LOANS_CATEGORY = "prestamos";
/** La de las suscripciones. */
export const SUBSCRIPTIONS_CATEGORY = "suscripciones";

export interface SpendingCardView {
  target: SpendingTarget;
  goesTo: SpendingPlace;
  title: string;
  /** «1.234,56 €» (o la máscara del modo privado). */
  amount: string;
  line: string;
  /**
   * Los movimientos que suman la ficha, si son los de una sola categoría y ya hay alguno (023): va
   * por delante de `goesTo`.
   */
  entries: string | null;
}

/** Categorías con color propio en la gráfica; las demás van juntas en «Otras». */
export const CHART_SLOTS = 5;

/** Un tramo de una barra: `slot` 0..4 son las categorías, `OTHER` las demás y `NONE` sin categoría. */
export type ChartSlot = number | "OTHER" | "NONE";

export interface ChartLegendItem {
  slot: ChartSlot;
  name: string;
  /** El id de la categoría (`null` en «Otras» y «Sin categoría»). */
  categoryId: string | null;
}

export interface ChartMonthView {
  month: string;
  /** «nov». */
  label: string;
  /** «noviembre de 2026: 1.234 €». */
  title: string;
  current: boolean;
  /** Antes del primer mes con datos: la barra no se pinta (no es un cero). */
  noData: boolean;
  totalCents: number;
  totalText: string;
  /**
   * De abajo arriba, en el orden de la leyenda; sin tramos a cero. Uno negativo (te devolvieron más
   * de lo que gastaste) sale en la lista pero no se pinta: `segmentGrow` le da 0 (022).
   */
  segments: { slot: ChartSlot; name: string; cents: number; text: string }[];
}

/** Son los últimos 12 meses, no el año natural (022). */
export const YEAR_CHART_TITLE = "Gasto de los últimos 12 meses";

export interface YearChartView {
  months: ChartMonthView[];
  legend: ChartLegendItem[];
  /** El mes más alto (0 sin datos). */
  maxCents: number;
  /** El eje: su tope redondo (las barras se miden contra él) y sus marcas, de 0 hacia arriba. */
  axis: { topCents: number; ticks: { cents: number; text: string }[] };
  /**
   * Media de los meses acabados y con datos, para la línea de referencia; el mes en curso no entra,
   * que aún no está entero (022). `null` con menos de 3.
   */
  averageCents: number | null;
  /** «media 1.234 €», el rótulo de la línea. */
  averageText: string | null;
  /** «Media de 11 meses enteros: 1.234 €», para no confundirla con «lo normal». */
  averageNote: string | null;
  empty: boolean;
}

export interface SpendingView {
  /** «Gasto de noviembre». */
  title: string;
  amount: string;
  /** «del 1 al 30 nov»: los días que cuenta la cifra; `null` con un servidor de antes. */
  range: string | null;
  /** «Lo normal en un mes entero: 1.100 €» o `null` sin meses anteriores. */
  normal: string | null;
  cards: SpendingCardView[];
  year: YearChartView;
}

/** «Lo normal en un mes entero: 1.100 €»: el mes en curso está a medias y la media, no (022). */
export const normalText = (cents: number): string =>
  `Lo normal en un mes entero: ${formatEuros(cents)}`;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function loansCard(loans: NonNullable<SpendingData["loans"]>): SpendingCardView {
  // El importe es lo ya cargado; la línea dice cuántas cuotas faltan por pasar este mes.
  const { count, paidCount } = loans;
  const line =
    count === 0
      ? "Pagos sin cuota asignada"
      : count === 1
        ? paidCount === 1
          ? "Ya ha pasado"
          : "Aún no ha pasado"
        : paidCount === count
          ? `Las ${count} ya han pasado`
          : `${paidCount} de ${count} ya han pasado`;
  return {
    target: "LOANS",
    goesTo: loans.cents === 0 ? "LOAN_BILLS" : "LOANS",
    title: "Préstamos",
    amount: formatCents(loans.cents),
    line,
    entries: null,
  };
}

function subscriptionsCard(
  s: SpendingData["subscriptions"],
  days: { from: string; to: string },
): SpendingCardView {
  // El importe es lo cargado; lo que cuestan al mes (las anuales, prorrateadas) va de apoyo (022).
  const line =
    s.count === 0
      ? "Ningún recibo en Suscripciones"
      : `${plural(s.count, "activa", "activas")} · ${s.count === 1 ? "cuesta" : "cuestan"} ${formatCents(s.monthlyCents)} al mes`;
  return {
    target: "SUBSCRIPTIONS",
    goesTo: "SUBSCRIPTIONS",
    title: "Suscripciones",
    amount: formatCents(s.cents ?? s.monthlyCents),
    line,
    entries: s.cents
      ? entriesHref({ ...days, categoryId: SUBSCRIPTIONS_CATEGORY, flow: "EXPENSE" })
      : null,
  };
}

function restCard(rest: SpendingData["rest"]): SpendingCardView {
  return {
    target: "MONTH",
    goesTo: "MONTH",
    title: "Resto del gasto",
    amount: formatCents(rest.cents),
    line: rest.top ? `Lo que más pesa: ${rest.top.name}` : "Nada más este mes",
    entries: null,
  };
}

/** Media de céntimos con la mitad hacia arriba. */
function average(values: readonly number[]): number {
  const sum = values.reduce((a, b) => a + b, 0);
  return Math.floor((2 * sum + values.length) / (2 * values.length));
}

/**
 * Marcas del eje: 0 y pasos redondos (1, 2 o 5 por una potencia de 10) hasta cubrir `max`; como
 * mucho cuatro por encima de 0. Sin gasto, solo el 0.
 */
export function axisTicks(maxCents: number): number[] {
  if (maxCents <= 0) return [0];
  const raw = maxCents / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((x) => x >= raw) as number;
  const steps = Math.ceil(maxCents / step);
  return Array.from({ length: steps + 1 }, (_, i) => i * step);
}

/** Lo que ocupa un tramo al pintarlo: uno en negativo no se pinta (la barra mide el gasto real). */
export const segmentGrow = (s: { cents: number }): number => Math.max(0, s.cents);

/** La gráfica: las `CHART_SLOTS` categorías que más pesan en el año, «Otras» y «Sin categoría». */
export function yearChart(year: SpendingData["year"]): YearChartView {
  const total = (cents: readonly number[]) => cents.reduce((a, b) => a + b, 0);
  const classified = year.series.filter((s) => s.categoryId !== null);
  const ranked = [...classified].sort((a, b) => total(b.cents) - total(a.cents));
  const named = ranked.slice(0, CHART_SLOTS);
  const others = ranked.slice(CHART_SLOTS);
  const none = year.series.find((s) => s.categoryId === null);
  const legend: ChartLegendItem[] = [
    ...named.map((s, i) => ({ slot: i, name: s.name, categoryId: s.categoryId })),
    ...(others.length > 0 ? [{ slot: "OTHER" as const, name: "Otras", categoryId: null }] : []),
    ...(none ? [{ slot: "NONE" as const, name: "Sin categoría", categoryId: null }] : []),
  ];
  const firstAt =
    year.firstMonth === null ? year.months.length : year.months.indexOf(year.firstMonth);
  const last = year.months.length - 1;
  const months = year.months.map((month, i): ChartMonthView => {
    const segments = [
      ...named.map((s, slot) => ({ slot, name: s.name, cents: s.cents[i] ?? 0 })),
      { slot: "OTHER" as const, name: "Otras", cents: total(others.map((s) => s.cents[i] ?? 0)) },
      { slot: "NONE" as const, name: "Sin categoría", cents: none?.cents[i] ?? 0 },
    ]
      .filter((s) => s.cents !== 0)
      .map((s) => ({ ...s, text: formatEuros(s.cents) }));
    const totalCents = segments.reduce((n, s) => n + s.cents, 0);
    const name = `${monthName(month)} de ${month.slice(0, 4)}`;
    return {
      month,
      label: shortMonth(month),
      title: `${name}: ${formatEuros(totalCents)}`,
      current: i === last,
      noData: i < firstAt,
      totalCents,
      totalText: formatEuros(totalCents),
      segments,
    };
  });
  const { firstWholeMonth: whole = year.firstMonth } = year;
  const withData = months
    .filter((m) => !m.noData && !m.current && whole !== null && m.month >= whole)
    .map((m) => m.totalCents);
  const averageCents = withData.length < 3 ? null : average(withData);
  const maxCents = Math.max(0, ...months.map((m) => m.totalCents));
  const ticks = axisTicks(maxCents);
  return {
    months,
    legend,
    maxCents,
    axis: {
      topCents: ticks[ticks.length - 1] as number,
      ticks: ticks.map((cents) => ({ cents, text: formatEuros(cents) })),
    },
    averageCents,
    averageText: averageCents === null ? null : `media ${formatEuros(averageCents)}`,
    averageNote:
      averageCents === null
        ? null
        : `Media de ${withData.length} meses enteros: ${formatEuros(averageCents)}`,
    empty: year.series.length === 0,
  };
}

/** Todo el bloque de gasto del panel; `period` son los días que cuenta la cifra. */
export function spendingView(data: SpendingData, period?: PeriodData): SpendingView {
  return {
    title: `Gasto de ${monthName(data.month)}`,
    amount: formatCents(data.totalCents),
    range: period === undefined ? null : periodRange(period),
    normal: data.normalCents === null ? null : normalText(data.normalCents),
    cards: [
      ...(data.loans ? [loansCard(data.loans)] : []),
      subscriptionsCard(data.subscriptions, period ?? monthFilter(data.month)),
      restCard(data.rest),
    ],
    year: yearChart(data.year),
  };
}
