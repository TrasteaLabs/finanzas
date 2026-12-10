/**
 * Lo que el clasificador sabe de un comercio además de su concepto (encargo 014, bloque 3): el
 * texto del banco saneado, la cuenta, el día, cuántas veces sale en el libro y cada cuánto, y
 * ejemplos de comercios que el usuario ya clasificó (a mano o con una regla suya).
 *
 * Nada de personas: los Bizum y las transferencias no llegan aquí (los filtra el clasificador), y
 * los ejemplos tampoco los incluyen. El texto pasa por `sanitizeForAi` (sin IBAN ni series largas).
 */
import type { AiCategoryOption, ClassifyContext } from "@finanzas/ai";
import { normalizeMerchant } from "@finanzas/categorizer";
import { isPersonMovement, sanitizeForAi } from "@finanzas/categorizer/ai-input";
import { daysBetween } from "@finanzas/ledger-engine";
import type { EntryRow } from "../books/entries";
import type { Db } from "../db/db";
import { CATEGORY_DESCRIPTIONS } from "./descriptions";

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

/** Día de la semana en español de una fecha `YYYY-MM-DD` (calendario, sin zona horaria). */
export function weekdayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] as string;
}

/**
 * Cada cuántos días se repite algo que pasó en `dates` (días `YYYY-MM-DD`): la mediana de los
 * huecos entre días distintos, redondeada al día. `null` con menos de tres días distintos.
 */
export function typicalInterval(dates: readonly string[]): number | null {
  const days = [...new Set(dates)].sort();
  if (days.length < 3) return null;
  const gaps = days.slice(1).map((d, i) => daysBetween(days[i] as string, d));
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  const median =
    gaps.length % 2 === 1
      ? (gaps[mid] as number)
      : ((gaps[mid - 1] as number) + (gaps[mid] as number)) / 2;
  return Math.round(median);
}

const keyOf = (direction: "EXPENSE" | "INCOME", description: string) =>
  `${direction}|${normalizeMerchant(description)}`;

const directionOf = (cents: number) => (cents > 0 ? "INCOME" : "EXPENSE");

/** Lo que se calcula una vez por pasada y sirve para todos los comercios. */
export interface BookContext {
  /** Contexto de un comercio, a partir de sus movimientos pendientes (el más reciente manda). */
  forGroup(rows: readonly EntryRow[]): ClassifyContext;
  /** Ejemplos de comercios ya clasificados, del mismo tipo (gasto o ingreso). */
  examples(direction: "EXPENSE" | "INCOME"): ClassifyContext["examples"];
}

/** Hasta cuántos ejemplos por tipo; el proveedor manda como mucho `MAX_EXAMPLES` igualmente. */
const EXAMPLES = 60;

export function bookContext(db: Db): BookContext {
  // Días de cada comercio en el libro (todo lo asentado o pendiente, con o sin categoría).
  const rows = db
    .prepare(
      `SELECT e.description, s.amount_cents AS cents,
         COALESCE(e.settled_date, substr(e.occurred_at, 1, 10)) AS day
       FROM journal_entries e JOIN splits s ON s.entry_id = e.id AND s.position = 0
       WHERE e.type <> 'TRANSFER'`,
    )
    .all() as Array<{ description: string; cents: number; day: string }>;
  const days = new Map<string, string[]>();
  for (const r of rows) {
    const key = keyOf(directionOf(r.cents), r.description);
    const list = days.get(key) ?? [];
    list.push(r.day);
    days.set(key, list);
  }

  const accounts = new Map(
    (db.prepare("SELECT id, name FROM accounts").all() as Array<{ id: string; name: string }>).map(
      (a) => [a.id, a.name],
    ),
  );

  // Ejemplos: comercios con categoría puesta a mano o por una regla, los más frecuentes primero.
  const classified = db
    .prepare(
      `SELECT e.description, s.amount_cents AS cents, c.name AS name, p.name AS parent
       FROM journal_entries e JOIN splits s ON s.entry_id = e.id AND s.position = 0
       JOIN categories c ON c.id = e.category_id LEFT JOIN categories p ON p.id = c.parent_id
       WHERE e.category_source IN ('MANUAL', 'RULE') AND e.type <> 'TRANSFER'`,
    )
    .all() as Array<{ description: string; cents: number; name: string; parent: string | null }>;
  const byMerchant = new Map<
    string,
    { direction: "EXPENSE" | "INCOME"; merchant: string; categories: Map<string, number> }
  >();
  for (const r of classified) {
    if (isPersonMovement(r.description)) continue;
    const merchant = sanitizeForAi(normalizeMerchant(r.description), 60);
    if (merchant === "") continue;
    const direction = directionOf(r.cents);
    const key = `${direction}|${merchant}`;
    const item = byMerchant.get(key) ?? { direction, merchant, categories: new Map() };
    const category = r.parent === null ? r.name : `${r.parent} › ${r.name}`;
    item.categories.set(category, (item.categories.get(category) ?? 0) + 1);
    byMerchant.set(key, item);
  }
  const ranked = [...byMerchant.values()]
    .map((m) => {
      const [category, count] = [...m.categories].sort((a, b) => b[1] - a[1])[0] as [
        string,
        number,
      ];
      const total = [...m.categories.values()].reduce((a, b) => a + b, 0);
      return { direction: m.direction, merchant: m.merchant, category, count, total };
    })
    // Un comercio que el usuario reparte entre varias categorías no es un buen ejemplo.
    .filter((m) => m.count * 2 > m.total)
    .sort((a, b) => b.total - a.total || (a.merchant < b.merchant ? -1 : 1));

  return {
    forGroup(groupRows) {
      const latest = [...groupRows].sort((a, b) =>
        a.effective_date < b.effective_date ? 1 : a.effective_date > b.effective_date ? -1 : 0,
      )[0];
      if (!latest) return {};
      const direction = directionOf(latest.amount_cents);
      const seen = days.get(keyOf(direction, latest.description)) ?? [];
      const merchant = normalizeMerchant(latest.description);
      const raw = sanitizeForAi(latest.raw_text ?? "");
      const account = accounts.get(latest.account_id);
      return {
        ...(raw !== "" && raw !== merchant ? { rawText: raw } : {}),
        ...(account ? { account } : {}),
        date: latest.effective_date,
        weekday: weekdayOf(latest.effective_date),
        occurrences: Math.max(seen.length, groupRows.length),
        everyDays: typicalInterval(seen),
      };
    },
    examples(direction) {
      return ranked
        .filter((m) => m.direction === direction)
        .slice(0, EXAMPLES)
        .map(({ merchant, category }) => ({ merchant, category }));
    },
  };
}

/** Añade la línea de qué entra a cada categoría de la lista corta. */
export function withDescriptions<T extends AiCategoryOption & { id: string }>(
  categories: readonly T[],
): T[] {
  return categories.map((c) => {
    const description = CATEGORY_DESCRIPTIONS[c.id];
    return description === undefined ? c : { ...c, description };
  });
}
