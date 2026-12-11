/**
 * El selector de categoría (encargo 020), igual en la web y en el móvil: qué categorías se ofrecen
 * a un movimiento y en qué orden, agrupadas en sus dos niveles, sin escribir nada. Escribir solo
 * acorta la lista. Puro.
 *
 * Un gasto ve las de gasto. Un ingreso ve primero las de ingreso y, debajo y aparte, las de gasto:
 * elegir una de esas lo hace la devolución de un gasto (resta del gasto en esa categoría). Es la
 * misma regla que `categoryFits` de `@finanzas/schema`, que aplica la API en todos los caminos.
 */

/** Lo que hace falta de una categoría (sin depender de Zod). */
export interface PickerCategory {
  id: string;
  name: string;
  kind: "EXPENSE" | "INCOME";
  parentId?: string | null | undefined;
  archived?: boolean | undefined;
}

export interface PickerOption {
  id: string;
  name: string;
  /** «Grupo › Detalle» para un detalle; el nombre, para un grupo. */
  label: string;
  /** 0 = grupo (o categoría suelta), 1 = detalle dentro de su grupo. */
  depth: 0 | 1;
}

export interface PickerSection {
  /** Título de la sección, o `null` si solo hay una. */
  title: string | null;
  options: PickerOption[];
}

export const PICKER_TEXTS = {
  placeholder: "Elige o escribe…",
  income: "De ingreso",
  refund: "Es la devolución de un gasto de…",
  empty: "Ninguna categoría coincide",
  /** Bajo la categoría de un ingreso que lleva una de gasto. */
  refundNote: (name: string) => `Resta del gasto en «${name}».`,
} as const;

/** Sin acentos ni mayúsculas, para buscar. */
export const foldText = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** Las de un tipo, cada grupo seguido de sus detalles, en el orden en que llegan. */
function tree(categories: readonly PickerCategory[], kind: PickerCategory["kind"]): PickerOption[] {
  const live = categories.filter((c) => c.kind === kind && !c.archived);
  const ids = new Set(live.map((c) => c.id));
  const isTop = (c: PickerCategory) => c.parentId == null || !ids.has(c.parentId);
  const out: PickerOption[] = [];
  for (const top of live.filter(isTop)) {
    out.push({ id: top.id, name: top.name, label: top.name, depth: 0 });
    for (const child of live.filter((c) => !isTop(c) && c.parentId === top.id)) {
      out.push({ id: child.id, name: child.name, label: `${top.name} › ${child.name}`, depth: 1 });
    }
  }
  return out;
}

/**
 * Las secciones del selector para un movimiento de `amountCents`, filtradas por `query` (sin
 * acentos ni mayúsculas, sobre «Grupo › Detalle»). Las secciones que se quedan vacías no salen.
 */
export function categorySections(
  categories: readonly PickerCategory[],
  amountCents: number,
  query = "",
): PickerSection[] {
  const needle = foldText(query.trim());
  const keep = (options: PickerOption[]) =>
    needle === "" ? options : options.filter((o) => foldText(o.label).includes(needle));
  const sections: PickerSection[] =
    amountCents < 0
      ? [{ title: null, options: keep(tree(categories, "EXPENSE")) }]
      : [
          { title: PICKER_TEXTS.income, options: keep(tree(categories, "INCOME")) },
          { title: PICKER_TEXTS.refund, options: keep(tree(categories, "EXPENSE")) },
        ];
  return sections.filter((s) => s.options.length > 0);
}

/**
 * Para un selector que no es de un movimiento (un recibo, fusionar categorías): las que llegan,
 * de gasto y luego de ingreso, en una sola sección sin título.
 */
export function plainSections(categories: readonly PickerCategory[], query = ""): PickerSection[] {
  const needle = foldText(query.trim());
  const options = [...tree(categories, "EXPENSE"), ...tree(categories, "INCOME")].filter(
    (o) => needle === "" || foldText(o.label).includes(needle),
  );
  return options.length === 0 ? [] : [{ title: null, options }];
}

/** Todas las opciones seguidas, en el orden en que se ven (para moverse con las flechas). */
export const flatOptions = (sections: readonly PickerSection[]) =>
  sections.flatMap((s) => s.options);

/** ¿La categoría de un ingreso es de gasto? Entonces la hoja dice que resta de ese gasto. */
export function refundCategoryNote(
  amountCents: number,
  category: Pick<PickerCategory, "kind" | "name"> | undefined,
): string | null {
  return amountCents > 0 && category?.kind === "EXPENSE"
    ? PICKER_TEXTS.refundNote(category.name)
    : null;
}
