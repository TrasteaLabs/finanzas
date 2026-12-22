/**
 * Movimientos (encargo 023), la misma pantalla en la web y en el móvil: los filtros y su enlace, las
 * etiquetas de lo que está filtrado, lo que cuenta cada día, el total de lo filtrado y la lista por
 * páginas. El total lo calcula el servidor con lo mismo que el gasto del mes: aquí solo se escribe.
 * Puro.
 */
import { ENTRY_TEXTS } from "./entrysheet";
import { formatCents, lastDayOfMonth, monthTitle, shortDate } from "./format";
import { periodRange } from "./period";

/** Los filtros, como texto (`""` = sin poner), con los nombres de `EntriesQuery`. */
export interface EntryFilters {
  from: string;
  to: string;
  accountId: string;
  /** Una categoría (con sus detalles) o `none`. */
  categoryId: string;
  /** Solo lo que cuenta como gasto, o como ingreso. */
  flow: "" | "EXPENSE" | "INCOME";
  status: string;
  q: string;
  /** `1`: solo los que están fuera del análisis. */
  excluded: string;
}

export const NO_ENTRY_FILTERS: EntryFilters = {
  from: "",
  to: "",
  accountId: "",
  categoryId: "",
  flow: "",
  status: "",
  q: "",
  excluded: "",
};

export const ENTRIES_TEXTS = {
  /** El enlace desde una cifra a los movimientos que la forman. */
  see: "Ver en Movimientos",
  search: "Buscar",
  clear: "Quitar filtros",
  more: "Cargar más",
  allLoaded: "No hay más.",
  noneFiltered: "No hay movimientos con estos filtros.",
  none: "Aún no hay movimientos.",
  excludes: "Sin contar traspasos, lo que está fuera del análisis ni lo que está sin confirmar.",
  balance: "Saldo hoy",
  planned: "Saldo con lo previsto",
  worth: "Valor hoy",
  uncategorized: "Sin categoría",
  flows: { EXPENSE: "Gastos", INCOME: "Ingresos" },
} as const;

/** El estado de un movimiento, en palabras (022). */
export const ENTRY_STATUS_TEXTS: Readonly<Record<string, string>> = {
  DRAFT: "Sin confirmar",
  PENDING_REVIEW: "En revisión",
  POSTED: "Confirmado",
  RECONCILED: "Comprobado con el banco",
};

/** Cada filtro con su nombre en la dirección (`#/movimientos?desde=…&categoria=…`). */
const PARAMS: ReadonlyArray<[keyof EntryFilters, string]> = [
  ["from", "desde"],
  ["to", "hasta"],
  ["accountId", "cuenta"],
  ["categoryId", "categoria"],
  ["flow", "tipo"],
  ["status", "estado"],
  ["q", "buscar"],
  ["excluded", "fuera"],
];
const FLOW_PARAM = { EXPENSE: "gastos", INCOME: "ingresos" } as const;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** El enlace a Movimientos con esos filtros (y «Por decidir» abierto, si se pide). */
export function entriesHref(filters: Partial<EntryFilters> = {}, decide = false): string {
  const f = { ...NO_ENTRY_FILTERS, ...filters };
  const parts = decide ? ["decidir=1"] : [];
  for (const [key, name] of PARAMS) {
    const value = key === "flow" && f.flow !== "" ? FLOW_PARAM[f.flow] : f[key];
    if (value !== "") parts.push(`${name}=${encodeURIComponent(value)}`);
  }
  return `#/movimientos${parts.length === 0 ? "" : `?${parts.join("&")}`}`;
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return "";
  }
}

/** Lo que pide un enlace a Movimientos. Lo que no se entiende (una fecha que no lo es) se ignora. */
export function readEntriesHref(href: string): { filters: EntryFilters; decide: boolean } {
  const query = new Map<string, string>();
  for (const pair of (href.split("?")[1] ?? "").split("&")) {
    const at = pair.indexOf("=");
    if (at > 0) query.set(pair.slice(0, at), decode(pair.slice(at + 1)));
  }
  const get = (name: string) => query.get(name) ?? "";
  const day = (name: string) => (ISO_DAY.test(get(name)) ? get(name) : "");
  const flow = get("tipo");
  return {
    filters: {
      from: day("desde"),
      to: day("hasta"),
      accountId: get("cuenta"),
      categoryId: get("categoria"),
      flow: flow === "gastos" ? "EXPENSE" : flow === "ingresos" ? "INCOME" : "",
      status: get("estado") in ENTRY_STATUS_TEXTS ? get("estado") : "",
      q: get("buscar"),
      excluded: get("fuera") === "1" ? "1" : "",
    },
    decide: get("decidir") === "1",
  };
}

/** El mes `YYYY-MM` de un rango que es un mes natural entero; `""` si no lo es. */
export function wholeMonth(from: string, to: string): string {
  const month = from.slice(0, 7);
  return from !== "" && from === `${month}-01` && to === lastDayOfMonth(month) ? month : "";
}

/** Las fechas de un mes natural; sin mes, sin fechas. */
export const monthFilter = (month: string): Pick<EntryFilters, "from" | "to"> =>
  month === "" ? { from: "", to: "" } : { from: `${month}-01`, to: lastDayOfMonth(month) };

export const hasEntryFilters = (f: EntryFilters): boolean => PARAMS.some(([key]) => f[key] !== "");

export interface FilterTag {
  key: string;
  label: string;
  /** Lo que hay que cambiar para quitarlo. */
  clear: Partial<EntryFilters>;
}

const withYear = (date: string) => `${shortDate(date)} ${date.slice(0, 4)}`;

function datesText(from: string, to: string): string {
  const month = wholeMonth(from, to);
  if (month !== "") return `${monthTitle(month)} de ${month.slice(0, 4)}`;
  if (to === "") return `Desde el ${withYear(from)}`;
  if (from === "") return `Hasta el ${withYear(to)}`;
  const range = periodRange({ from, to });
  return `${range.charAt(0).toUpperCase()}${range.slice(1)} ${to.slice(0, 4)}`;
}

/** Los filtros puestos, uno por etiqueta, para verlos y quitarlos de uno en uno. */
export function filterTags(
  f: EntryFilters,
  names: { account: (id: string) => string; category: (id: string) => string },
): FilterTag[] {
  const tags: FilterTag[] = [];
  const add = (key: string, label: string, clear: Partial<EntryFilters>) =>
    tags.push({ key, label, clear });
  if (f.from !== "" || f.to !== "") add("dates", datesText(f.from, f.to), { from: "", to: "" });
  if (f.accountId !== "") add("account", names.account(f.accountId), { accountId: "" });
  if (f.categoryId !== "") {
    const label =
      f.categoryId === "none" ? ENTRIES_TEXTS.uncategorized : names.category(f.categoryId);
    add("category", label, { categoryId: "" });
  }
  if (f.flow !== "") add("flow", ENTRIES_TEXTS.flows[f.flow], { flow: "" });
  if (f.status !== "") add("status", ENTRY_STATUS_TEXTS[f.status] ?? f.status, { status: "" });
  if (f.excluded !== "") add("excluded", "Fuera del análisis", { excluded: "" });
  if (f.q !== "") add("q", `«${f.q}»`, { q: "" });
  return tags;
}

/** Lo que hace falta de un movimiento para contarlo (sin depender de Zod). */
export interface EntryCountData {
  type: string;
  status: string;
  effectiveDate: string;
  amountCents: number;
  reimbursedCents?: number | undefined;
  excludedFromAnalysis?: boolean | undefined;
  transferProposed?: boolean | undefined;
}

/**
 * Lo que un movimiento suma en ingresos y gastos, con su signo y neto de devoluciones: lo mismo que
 * cuenta el servidor. `null` si no cuenta (traspasos, también los propuestos; lo que está fuera del
 * análisis; lo que está sin confirmar).
 */
export function countedCents(e: EntryCountData): number | null {
  const posted = e.status === "POSTED" || e.status === "RECONCILED";
  if (!posted || e.type === "TRANSFER" || e.transferProposed || e.excludedFromAnalysis) return null;
  const refunded = e.reimbursedCents ?? 0;
  return e.amountCents < 0 ? e.amountCents + refunded : e.amountCents - refunded;
}

/**
 * Lo que se dice de un movimiento en su fila, además de la categoría y la cuenta: lo que hace que no
 * cuente, o que no cuente entero, para que el total del día se entienda.
 */
export function entryMarks(e: EntryCountData & { origin?: string | undefined }): string[] {
  const marks: string[] = [];
  if (e.status !== "POSTED") marks.push(ENTRY_STATUS_TEXTS[e.status] ?? e.status);
  if (e.origin === "NOTIFICATION") marks.push("Del móvil");
  if (e.transferProposed) marks.push("Traspaso por decidir");
  if (e.reimbursedCents !== undefined) {
    const cents = formatCents(e.reimbursedCents);
    marks.push(e.amountCents < 0 ? `${cents} devueltos` : `Devuelve ${cents}`);
  }
  if (e.excludedFromAnalysis) marks.push(ENTRY_TEXTS.excludedMark);
  return marks;
}

export interface EntryDay<E> {
  date: string;
  /** Lo que suma el día; `null` si nada de ese día cuenta. */
  total: number | null;
  entries: E[];
}

/** La lista (ya del más reciente al más antiguo) por días, con lo que cuenta cada uno. */
export function entryDays<E extends EntryCountData>(entries: readonly E[]): EntryDay<E>[] {
  const days: EntryDay<E>[] = [];
  for (const e of entries) {
    let day = days[days.length - 1];
    if (day?.date !== e.effectiveDate) {
      day = { date: e.effectiveDate, total: null, entries: [] };
      days.push(day);
    }
    day.entries.push(e);
    const cents = countedCents(e);
    if (cents !== null) day.total = (day.total ?? 0) + cents;
  }
  return days;
}

/** El total de lo filtrado, como lo manda el servidor. */
export interface EntryTotals {
  count: number;
  expenseCents: number;
  incomeCents: number;
}

export interface EntriesSummary {
  count: string;
  /** Las cifras de arriba: el saldo de la cuenta, el gasto y lo que entró. */
  figures: { key: "balance" | "expense" | "income"; label: string; value: string }[];
  note: string | null;
}

/** Lo que hace falta de una cuenta para decir su cifra (`AccountSummary`). */
export interface AccountMoney {
  balanceCents: number;
  inTotalCents?: number | undefined;
  marketValueCents?: number | null | undefined;
  projection?: { cents: number } | null | undefined;
  setup?: { pending: boolean } | undefined;
}

/**
 * La cifra de una cuenta, la misma que enseñan su ficha de Inicio y Patrimonio: lo que vale (el
 * fondo, los PIAS), el saldo con lo previsto o el saldo. `null` si espera su primer extracto.
 */
export function accountFigure(a: AccountMoney): { label: string; cents: number } | null {
  if (a.setup?.pending === true) return null;
  if (a.projection != null) {
    return { label: ENTRIES_TEXTS.planned, cents: a.inTotalCents ?? a.projection.cents };
  }
  const cents = a.inTotalCents ?? a.marketValueCents ?? a.balanceCents;
  // Sin precio todavía, lo que vale puede no ser lo apuntado (el fondo con aportaciones previstas).
  const worth = a.marketValueCents != null || cents !== a.balanceCents;
  return { label: worth ? ENTRIES_TEXTS.worth : ENTRIES_TEXTS.balance, cents };
}

/**
 * Lo de arriba de la lista filtrada: cuántos son, cuánto gasto suman y cuánto entró. Con una cuenta
 * y nada más, primero su cifra, que es la que se tocó para llegar.
 */
export function entriesSummary(
  t: EntryTotals,
  f: EntryFilters,
  account?: AccountMoney | undefined,
): EntriesSummary {
  const figures: EntriesSummary["figures"] = [];
  const only = f.accountId !== "" && !hasEntryFilters({ ...f, accountId: "" });
  const own = only && account ? accountFigure(account) : null;
  if (own) figures.push({ key: "balance", label: own.label, value: formatCents(own.cents) });
  if (f.flow === "EXPENSE" || t.expenseCents !== 0) {
    figures.push({ key: "expense", label: "Gasto", value: formatCents(t.expenseCents) });
  }
  if (f.flow === "INCOME" || t.incomeCents !== 0) {
    figures.push({ key: "income", label: "Entró", value: formatCents(t.incomeCents) });
  }
  const counts = figures.some((x) => x.key !== "balance");
  return {
    count: t.count === 1 ? "1 movimiento" : `${t.count} movimientos`,
    figures,
    note: counts
      ? ENTRIES_TEXTS.excludes
      : t.count === 0
        ? null
        : "Nada de esto cuenta como gasto ni como ingreso.",
  };
}

export interface EntriesPage<E, T> {
  entries: E[];
  nextCursor: string | null;
  totals?: T | undefined;
}

export interface EntriesListState<E, T> {
  /** `loading`: lo que se ve es de los filtros de antes (o nada, la primera vez). */
  phase: "loading" | "ready" | "error";
  entries: E[];
  next: string | null;
  totals: T | null;
  /** Pidiendo la página siguiente o volviendo a pedir lo que ya se ve. */
  busy: boolean;
  /** Por qué falló lo último que se pidió; con `ready`, lo que se ve sigue siendo bueno. */
  error: string | null;
}

export const ENTRIES_PAGE = 100;
/** Lo más que da el servidor de una vez. */
const MAX_PAGE = 500;

/**
 * La lista por páginas. `load` cambia de filtros; `more` trae la página siguiente; `reload` vuelve a
 * pedir lo que ya se ve, sin vaciarlo ni volver a los primeros 100: un cambio de categoría puede
 * tocar otras filas del mismo comercio. Solo cuenta lo último que se pidió.
 */
export function createEntriesList<E, T>(
  fetchPage: (
    filters: EntryFilters,
    page: { limit: number; cursor?: string },
  ) => Promise<EntriesPage<E, T>>,
  onChange: (state: EntriesListState<E, T>) => void,
) {
  let state: EntriesListState<E, T> = {
    phase: "loading",
    entries: [],
    next: null,
    totals: null,
    busy: false,
    error: null,
  };
  let filters: EntryFilters | null = null;
  let turn = 0;
  const set = (changes: Partial<EntriesListState<E, T>>) => {
    state = { ...state, ...changes };
    onChange(state);
  };

  /** Pide desde el principio hasta tener `wanted` (o hasta que no haya más). */
  async function fromStart(f: EntryFilters, wanted: number, failed: () => void) {
    const mine = ++turn;
    try {
      let entries: E[] = [];
      let totals: T | null = null;
      let next: string | null = null;
      do {
        const limit = Math.min(MAX_PAGE, Math.max(ENTRIES_PAGE, wanted - entries.length));
        const page: EntriesPage<E, T> = await fetchPage(f, {
          limit,
          ...(next === null ? {} : { cursor: next }),
        });
        if (mine !== turn) return;
        entries = [...entries, ...page.entries];
        totals ??= page.totals ?? null;
        next = page.nextCursor;
      } while (next !== null && entries.length < wanted);
      set({ phase: "ready", entries, next, totals, busy: false, error: null });
    } catch (e) {
      if (mine !== turn) return;
      failed();
      set({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  }

  return {
    get: () => state,
    load(f: EntryFilters): Promise<void> {
      filters = f;
      set({ phase: "loading", busy: true, error: null });
      // Lo de los filtros de antes no se queda como si fuera de estos.
      return fromStart(f, 0, () => set({ phase: "error", entries: [], next: null, totals: null }));
    },
    reload(): Promise<void> {
      if (filters === null) return Promise.resolve();
      if (state.phase !== "ready") return this.load(filters);
      set({ busy: true, error: null });
      return fromStart(filters, state.entries.length, () => undefined);
    },
    async more(): Promise<void> {
      const { next } = state;
      if (filters === null || next === null || state.busy) return;
      const mine = ++turn;
      set({ busy: true, error: null });
      try {
        const page = await fetchPage(filters, { limit: ENTRIES_PAGE, cursor: next });
        if (mine !== turn) return;
        set({
          entries: [...state.entries, ...page.entries],
          next: page.nextCursor,
          busy: false,
        });
      } catch (e) {
        if (mine !== turn) return;
        set({ busy: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
  };
}
