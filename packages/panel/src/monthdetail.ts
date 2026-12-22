/**
 * El detalle del mes (encargo 014, `#/mes`): «¿en qué se me ha ido?». Textos y partes de barra de
 * `GET /api/reports/month`, iguales en la web y, después, en el móvil. Puro.
 */
import { formatCents, formatEuros, formatSignedCents, monthName, monthTitle } from "./format";
import { entriesHref } from "./movimientos";
import { periodRange } from "./period";
import { normalText, type SpendingData, type YearChartView, yearChart } from "./spending";

/** Lo que llega de `MonthDetailResponse` (sin depender de Zod). */
export interface MonthDetailData {
  month: string;
  period: { from: string; to: string; kind: "CALENDAR" | "PAYDAY"; late?: boolean | undefined };
  months: readonly string[];
  totalCents: number;
  normalCents: number | null;
  /** Los meses enteros que entran en «lo normal» (022); un servidor de antes no los manda. */
  normalMonths?: readonly unknown[] | undefined;
  incomeCents: number;
  categories: readonly {
    categoryId: string | null;
    name: string;
    totalCents: number;
    normalCents: number;
    details: readonly { categoryId: string; name: string; totalCents: number }[];
    merchants: readonly { name: string; totalCents: number; count: number }[];
    entries: readonly {
      id: string;
      date: string;
      description: string;
      merchant: string;
      accountId: string;
      cents: number;
      refundedCents: number;
    }[];
  }[];
  /** Los 12 meses de la gráfica (024); un servidor de antes no los manda. */
  year?: SpendingData["year"] | undefined;
  /** Fuera del análisis (020): no cuentan en nada de lo de arriba. */
  excluded?:
    | readonly {
        id: string;
        date: string;
        description: string;
        accountId: string;
        amountCents: number;
      }[]
    | undefined;
}

export interface MonthEntryRow {
  id: string;
  date: string;
  description: string;
  accountId: string;
  value: string;
  /** «40,00 € − 30,00 € devueltos»; `null` sin devolución. */
  refund: string | null;
}

export interface MonthCategoryRow {
  key: string;
  categoryId: string | null;
  name: string;
  value: string;
  /**
   * Barra (0 a 1) frente a la escala del mes (`barScale`), y la marca de lo normal si cabe en ella.
   */
  part: number;
  mark: number | null;
  /** La barra se sale de la escala: va llena y con un corte, para que las demás se lean (024). */
  cut: boolean;
  /**
   * «12 € más que lo normal», «como siempre», «nuevo este mes: sin gasto en
   * los 3 meses anteriores»; en el mes en curso, mientras no se
   * pase, «lo normal en un mes entero: 120 €»: a medias no se puede decir que vaya por debajo (022).
   */
  compare: string;
  details: { key: string; name: string; value: string; href: string }[];
  merchants: { key: string; name: string; value: string; count: string }[];
  entries: MonthEntryRow[];
  /** Movimientos con lo que suma esta categoría: el total de allí es esta cifra (023). */
  href: string;
}

export interface MonthDetailView {
  title: string;
  /** «del 1 al 30 nov» o, con nómina, «del 27 oct al 26 nov». */
  range: string;
  total: string;
  normal: string | null;
  income: string;
  /** Movimientos con lo que entró; `null` si no entró nada (023). */
  incomeHref: string | null;
  options: { month: string; label: string }[];
  previous: string | null;
  next: string | null;
  rows: MonthCategoryRow[];
  /** La gráfica de 12 meses, con el mes que se ve marcado (024); `null` con un servidor de antes. */
  year: YearChartView | null;
  empty: string | null;
  /** Los del periodo fuera del análisis (020), con su importe firmado; vacío si no hay. */
  excluded: MonthEntryRow[];
}

/** Lo que se dice de una categoría sin gasto antes, según los meses que hay para mirar (022). */
function newText(d: Pick<MonthDetailData, "normalCents" | "normalMonths">): string {
  if (d.normalCents === null) return "aún no hay un mes entero antes con el que comparar";
  const n = d.normalMonths?.length ?? 3;
  return `nuevo este mes: sin gasto en ${n === 1 ? "el mes anterior" : `los ${n} meses anteriores`}`;
}

/** Menos de un 10 % de diferencia (o menos de 5 €) es «como siempre». */
function compareText(total: number, normal: number, running: boolean, news: string): string {
  if (normal <= 0) return total > 0 ? news : "como siempre";
  const diff = total - normal;
  if (running && (diff * 10 < normal || diff < 500)) {
    return `lo normal en un mes entero: ${formatEuros(normal)}`;
  }
  if (Math.abs(diff) * 10 < normal || Math.abs(diff) < 500) return "como siempre";
  return `${formatEuros(Math.abs(diff))} ${diff > 0 ? "más" : "menos"} que lo normal`;
}

/** Cuántas veces la segunda tiene que ser la primera para sacarla de la escala. */
const OUTLIER = 2.5;

/**
 * Contra qué se miden las barras (024): la categoría más alta, contando su media. Si una sola (casi
 * siempre Préstamos) es mucho mayor que las demás, manda la segunda y la primera sale cortada: con
 * la escala de la primera, las otras no se distinguían.
 */
export function barScale(tops: readonly number[]): number {
  const [first = 0, second = 0] = tops.filter((v) => v > 0).sort((a, b) => b - a);
  return second > 0 && first > second * OUTLIER ? second : first;
}

const plural = (n: number) => (n === 1 ? "1 vez" : `${n} veces`);

export function monthDetailView(d: MonthDetailData): MonthDetailView {
  const scale = barScale(d.categories.map((c) => Math.max(c.totalCents, c.normalCents)));
  const at = d.months.indexOf(d.month);
  const running = at === d.months.length - 1;
  const news = newText(d);
  const { from, to } = d.period;
  const spentIn = (categoryId: string) => entriesHref({ from, to, categoryId, flow: "EXPENSE" });
  return {
    title: `Gasto de ${monthName(d.month)}`,
    range: periodRange(d.period),
    total: formatCents(d.totalCents),
    normal: d.normalCents === null ? null : normalText(d.normalCents),
    income: `Entraron ${formatEuros(d.incomeCents)}`,
    incomeHref: d.incomeCents === 0 ? null : entriesHref({ from, to, flow: "INCOME" }),
    options: d.months.map((m) => ({ month: m, label: `${monthTitle(m)} ${m.slice(0, 4)}` })),
    previous: at > 0 ? (d.months[at - 1] as string) : null,
    next: at >= 0 && at < d.months.length - 1 ? (d.months[at + 1] as string) : null,
    rows: d.categories.map((c) => ({
      key: c.categoryId ?? "sin",
      categoryId: c.categoryId,
      name: c.name,
      // Céntimos, como el total: así se ve que las categorías lo suman (022).
      value: formatCents(c.totalCents),
      part: scale === 0 ? 0 : Math.min(1, Math.max(0, c.totalCents) / scale),
      mark: c.normalCents > 0 && c.normalCents <= scale ? c.normalCents / scale : null,
      cut: c.totalCents > scale,
      compare: compareText(c.totalCents, c.normalCents, running, news),
      details: c.details.map((x) => ({
        key: x.categoryId,
        name: x.name,
        value: formatCents(x.totalCents),
        href: spentIn(x.categoryId),
      })),
      merchants: c.merchants.map((m) => ({
        key: m.name,
        name: m.name,
        value: formatCents(m.totalCents),
        count: plural(m.count),
      })),
      entries: c.entries.map((e) => ({
        id: e.id,
        date: e.date,
        description: e.description,
        accountId: e.accountId,
        value: formatCents(e.cents),
        refund:
          e.refundedCents > 0
            ? `${formatCents(e.cents + e.refundedCents)} − ${formatCents(e.refundedCents)} devueltos`
            : null,
      })),
      href: spentIn(c.categoryId ?? "none"),
    })),
    year: d.year ? yearChart(d.year) : null,
    empty: d.categories.length === 0 ? "No hay gastos en este mes." : null,
    excluded: (d.excluded ?? []).map((e) => ({
      id: e.id,
      date: e.date,
      description: e.description,
      accountId: e.accountId,
      value: formatSignedCents(e.amountCents),
      refund: null,
    })),
  };
}
