/**
 * Herramientas de lectura (encargo 001, H11): solo hacen `GET` a la API.
 */
import { BillsMonth, EntryStatus } from "@finanzas/schema";
import {
  AccountsResponse,
  BillsQuery,
  CategoriesResponse,
  EntriesQuery,
  EntriesResponse,
  Month,
  ReviewResponse,
  SpendingQuery,
  SpendingResponse,
} from "@finanzas/schema/api";
import { z } from "zod";
import { withEuros } from "./format";
import type { ToolSpec } from "./spec";

/** Como mucho 30 movimientos por llamada, 20 si no se dice (encargo 009, H2). */
export const MAX_MOVEMENTS = 30;
const DEFAULT_MOVEMENTS = 20;
/** Tamaño de página de las secciones de la cola. */
const QUEUE_PAGE = 20;
/** Movimientos que enseña cada grupo sin categoría en una página de la cola. */
const GROUP_ENTRIES = 5;
const QUEUE_TOP_GROUPS = 20;
/** Lo que cabe en una página de la cola (con los importes en texto): deja margen bajo el tope. */
const QUEUE_PAGE_CHARS = 18_000;

const ListMovementsInput = z.strictObject({
  from: EntriesQuery.shape.from.describe("Desde este día (YYYY-MM-DD), por fecha efectiva"),
  to: EntriesQuery.shape.to.describe("Hasta este día (YYYY-MM-DD), incluido"),
  accountId: EntriesQuery.shape.accountId.describe("Id de una cuenta (de get_balances)"),
  categoryId: EntriesQuery.shape.categoryId.describe(
    "Id de una categoría (de list_categories), o «none» para los que no tienen",
  ),
  q: EntriesQuery.shape.q.describe("Texto a buscar en el concepto"),
  status: EntryStatus.optional().describe("Estado del asiento"),
  cursor: EntriesQuery.shape.cursor.describe("«nextCursor» de la página anterior"),
  limit: z.int().min(1).max(MAX_MOVEMENTS).optional().describe("Cuántos, de 1 a 30 (20 si no)"),
});

export const QUEUE_SECTIONS = [
  "uncategorized",
  "pending",
  "transfers",
  "matches",
  "notifications",
  "fund",
  "loans",
] as const;

const ReviewQueueInput = z
  .strictObject({
    month: Month.optional().describe("Solo lo de este mes (YYYY-MM); sin él, toda la cola"),
    section: z
      .enum(QUEUE_SECTIONS)
      .optional()
      .describe("Una lista de la cola, por páginas de 20; sin ella, un resumen con los recuentos"),
    cursor: z
      .string()
      .regex(/^\d+$/, "«cursor» es el «nextCursor» de la página anterior")
      .optional()
      .describe("«nextCursor» de la página anterior (con «section»)"),
  })
  .refine((q) => q.cursor === undefined || q.section !== undefined, {
    message: "«cursor» solo vale junto con «section».",
  });

type Review = z.output<typeof ReviewResponse>;

/** Sin `section`: recuentos y los grupos con más movimientos, sin las listas. */
function queueSummary(review: Review) {
  const top = [...review.uncategorized]
    .sort((a, b) => b.count - a.count)
    .slice(0, QUEUE_TOP_GROUPS)
    .map((g) => ({
      merchant: g.merchant,
      count: g.count,
      totalCents: g.totalCents,
      ...(g.proposal?.categoryId ? { proposal: { categoryId: g.proposal.categoryId } } : {}),
    }));
  return {
    counts: {
      uncategorizedGroups: review.uncategorized.length,
      uncategorizedEntries: review.uncategorized.reduce((n, g) => n + g.count, 0),
      pending: review.pending.length,
      transfers: review.transfers.length,
      matches: review.matches.length,
      notifications: review.notifications.length,
      fund: review.fund.length,
      loans: review.loans.length,
    },
    topGroups: top,
    months: review.months,
    aiBudgetReached: review.aiBudgetReached,
    hint: "Para ver una lista, vuelve a llamar con «section» (uncategorized, pending, transfers, matches, notifications, fund o loans); devuelve 20 por página y un «nextCursor».",
  };
}

/** Con `section`: una página de 20 de esa lista (los grupos, con como mucho 5 movimientos). */
function queuePage(review: Review, section: (typeof QUEUE_SECTIONS)[number], cursor?: string) {
  const all: unknown[] =
    section === "uncategorized"
      ? review.uncategorized.map((g) => ({ ...g, entries: g.entries.slice(0, GROUP_ENTRIES) }))
      : review[section];
  const start = cursor === undefined ? 0 : Number(cursor);
  // Hasta 20 elementos y hasta QUEUE_PAGE_CHARS caracteres: si no caben, la página es más corta y
  // el «nextCursor» sigue justo donde se quedó (nunca se salta nada).
  const items: unknown[] = [];
  let chars = 0;
  for (const item of all.slice(start, start + QUEUE_PAGE)) {
    chars += JSON.stringify(withEuros(item)).length;
    if (items.length > 0 && chars > QUEUE_PAGE_CHARS) break;
    items.push(item);
  }
  const end = start + items.length;
  return {
    section,
    total: all.length,
    items,
    nextCursor: end < all.length ? String(end) : null,
  };
}

export const readTools: readonly ToolSpec[] = [
  {
    name: "get_balances",
    title: "Saldos de las cuentas",
    description:
      "Lista las cuentas con su saldo actual (solo lo asentado), la fecha de su último movimiento y si ya se han importado.",
    input: z.strictObject({}),
    readOnly: true,
    run: (api) => api.get("/api/accounts", AccountsResponse),
  },
  {
    name: "list_movements",
    title: "Movimientos",
    description:
      "Busca movimientos con filtros (fechas, cuenta, categoría, texto, estado). Importes en céntimos: negativo = gasto. Los que traen «excludedFromAnalysis: true» están fuera del análisis: no cuentan como gasto ni ingreso, pero sí en el saldo. Tú no puedes ponerlo ni quitarlo. Devuelve «nextCursor» si hay más.",
    input: ListMovementsInput,
    readOnly: true,
    run: (api, args) => {
      const { limit = DEFAULT_MOVEMENTS, ...rest } = ListMovementsInput.parse(args);
      return api.get("/api/entries", EntriesResponse, { ...rest, limit });
    },
  },
  {
    name: "spending_by_category",
    title: "Gasto por categoría",
    description:
      "Gasto e ingreso por categoría en un periodo (los dos días incluidos), con las mismas cuentas que el resumen de la web: gasto en positivo, una devolución resta, y cada detalle (p. ej. Supermercado) suma también en su grupo (Comida). Para un mes, pide antes «get_results» de ese mes y usa sus fechas («from» y «to»): si el usuario cuenta los meses de nómina a nómina, no van del día 1 al último.",
    input: SpendingQuery,
    readOnly: true,
    run: (api, args) =>
      api.get("/api/reports/spending", SpendingResponse, SpendingQuery.parse(args)),
  },
  {
    name: "get_review_queue",
    title: "Cola de revisión",
    description:
      "Lo que espera a una persona. Sin «section»: un resumen con los recuentos (sin categoría, pendientes, transferencias, parejas, notificaciones, fondo, préstamos) y los 20 comercios con más movimientos. Con «section»: esa lista, 20 por página, con «nextCursor».",
    input: ReviewQueueInput,
    readOnly: true,
    run: async (api, args) => {
      const { month, section, cursor } = ReviewQueueInput.parse(args);
      const review = await api.get("/api/review", ReviewResponse, { month });
      return section === undefined ? queueSummary(review) : queuePage(review, section, cursor);
    },
  },
  {
    name: "list_categories",
    title: "Categorías",
    description:
      "Lista las categorías (grupo y detalle, de gasto o de ingreso) con su id, para filtrar movimientos o proponer una categoría.",
    input: z.strictObject({}),
    readOnly: true,
    run: (api) => api.get("/api/categories", CategoriesResponse),
  },
  {
    name: "list_bills",
    title: "Recibos del mes",
    description:
      "Los recibos y pagos recurrentes de un mes (el de hoy si no se da): cada uno con su estado (pagado, pendiente, retrasado, parado), cuánto se espera y cuándo vence (un pendiente con vencimiento anterior a hoy ya ha vencido pero está en margen de 5 días; daysLate cuenta desde que pasa a retrasado), las cuotas de préstamo y los traspasos a cuentas propias aparte, los totales ya sumados (lo pagado y lo que queda), la próxima nómina y «libre hasta la nómina». Solo lectura; importes en céntimos.",
    input: BillsQuery.strict(),
    readOnly: true,
    run: (api, args) => {
      const { month } = BillsQuery.parse(args);
      return api.get("/api/bills", BillsMonth, { month });
    },
  },
];
