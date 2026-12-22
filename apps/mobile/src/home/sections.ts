import {
  type AlertTarget,
  type BillTab,
  type EntryFilters,
  type HomeView,
  hasEntryFilters,
  type IconName,
  LOANS_CATEGORY,
  NO_ENTRY_FILTERS,
  readEntriesHref,
  type SpendingPlace,
} from "@finanzas/panel";

/**
 * Inicio en el móvil (encargo 002, H6, H8): qué piezas se pintan y en qué orden, a partir de
 * `homeView()`. Las tarjetas van en una columna. Puro, para probarlo sin el móvil.
 */

/**
 * Orden de Inicio (encargo 015): tras el saldo, «Gasto de <mes>» con sus tres fichas, «Gasto del
 * año» y las cuentas al final. Si el servidor no manda el gasto (uno anterior al 014), lo del 013:
 * las cuentas y «cómo va el mes». Lo demás (avisos, en la burbuja; patrimonio, en su pestaña) no
 * ocupa sitio en Inicio.
 */
export const CARD_ORDER = ["gasto", "ano", "cuentas"] as const;
/** Sin `spending` en el panel: el Inicio del 013. */
export const CARD_ORDER_SIN_GASTO = ["cuentas", "mes"] as const;
export type CardKind = (typeof CARD_ORDER)[number] | (typeof CARD_ORDER_SIN_GASTO)[number];

/** Las páginas de Ajustes a las que se llega desde fuera (una banda, una notificación, Inicio). */
export type PaginaAjustes = "bancos" | "servidor";

/** A dónde lleva un botón en el móvil: una pestaña, la web del servidor o volver a pedir. */
export type HomeTarget =
  | {
      kind: "tab";
      tab: "entries" | "settings" | "bills" | "worth";
      /** Movimientos con «Por decidir» abierto (023). */
      decidir?: true;
      /** Movimientos ya filtrado: los de una cifra, una cuenta o un aviso (023). */
      filtros?: EntryFilters;
      /** Patrimonio abierto en su zona «Debo» (la ficha Préstamos del gasto, 015). */
      zona?: "debo";
      /** Recibos abierto en una de sus pestañas (la ficha Suscripciones, 015). */
      ver?: BillTab;
      /** Ajustes abierto en una de sus páginas (023). */
      abrir?: PaginaAjustes;
    }
  | { kind: "web"; path: string }
  | { kind: "retry" };

export interface HomeAction {
  label: string;
  target: HomeTarget;
}

export type HomeSection =
  | { kind: "skeleton" }
  | { kind: "head"; monthTitle: string; day: string }
  | {
      kind: "state";
      icon: IconName;
      alert: boolean;
      title: string;
      text: string;
      cause: string | null;
      actions: HomeAction[];
    }
  | { kind: "hero" }
  | { kind: "card"; card: CardKind };

/**
 * Los enlaces de `homeView()` son rutas de la web. En el móvil, Movimientos (con «Por decidir») es
 * una pestaña y el banco está en Ajustes; lo que el móvil no tiene (importar) se abre en la web.
 */
export function targetOf(href: string): HomeTarget {
  if (href.split("?")[0] === "#/movimientos") {
    const { filters, decide } = readEntriesHref(href);
    return {
      kind: "tab",
      tab: "entries",
      ...(decide ? { decidir: true as const } : {}),
      ...(hasEntryFilters(filters) ? { filtros: filters } : {}),
    };
  }
  if (href === "#/banco") return { kind: "tab", tab: "settings", abrir: "bancos" };
  return { kind: "web", path: href };
}

/** Movimientos con estos filtros. */
export const movimientosCon = (filtros: Partial<EntryFilters>) =>
  ({ kind: "tab", tab: "entries", filtros: { ...NO_ENTRY_FILTERS, ...filtros } }) as const;

/**
 * A dónde lleva tocar un aviso en el móvil (encargo 008, P4): Recibos y Patrimonio son pestañas (el
 * hito de un préstamo abre su ficha) y los de gasto abren el detalle de su mes encima de Inicio
 * (023). Los textos del botón son los de `alertTarget`.
 */
export type AlertDestination =
  | { kind: "tab"; tab: "bills" | "worth" | "entries" }
  | { kind: "mes"; mes: string }
  | { kind: "loan"; loanId: string }
  | { kind: "web"; path: string };

export function alertDestination(target: AlertTarget): AlertDestination {
  switch (target.route) {
    case "recibos":
      return { kind: "tab", tab: "bills" };
    case "patrimonio":
      return target.loanId
        ? { kind: "loan", loanId: target.loanId }
        : { kind: "tab", tab: "worth" };
    case "movimientos":
      return target.month ? { kind: "mes", mes: target.month } : { kind: "tab", tab: "entries" };
    case "cuentas":
      // 013: las cuentas viven en Patrimonio (zona «Cuentas»).
      return { kind: "tab", tab: "worth" };
  }
}

/**
 * A dónde lleva cada ficha del gasto en el móvil (015), lo mismo que `SPENDING_HREF` de la web:
 * Préstamos, al detalle del mes en curso con esa categoría abierta (022: son las cuotas cargadas, no
 * la deuda), o a los préstamos de Recibos si aún no hay ninguna; Suscripciones, a esa pestaña de Recibos; el resto, al detalle del mes (`mes`, que
 * Inicio abre encima).
 */
export type SpendingDestination =
  | Exclude<HomeTarget, { kind: "retry" } | { kind: "web" }>
  | { kind: "mes"; categoria?: string };

export function spendingDestination(place: SpendingPlace): SpendingDestination {
  switch (place) {
    case "LOANS":
      return { kind: "mes", categoria: LOANS_CATEGORY };
    case "LOAN_BILLS":
      return { kind: "tab", tab: "bills", ver: "LOANS" };
    case "SUBSCRIPTIONS":
      return { kind: "tab", tab: "bills", ver: "SUBSCRIPTIONS" };
    case "MONTH":
      return { kind: "mes" };
  }
}

export function homeSections(view: HomeView, conGasto = false): HomeSection[] {
  if (view.kind === "loading") return [{ kind: "skeleton" }];
  const head: HomeSection = { kind: "head", monthTitle: view.monthTitle, day: view.day };
  if (view.kind === "empty") {
    return [
      head,
      {
        kind: "state",
        icon: "upload_file",
        alert: false,
        title: view.title,
        text: view.text,
        cause: null,
        actions: view.actions.map((a) => ({ label: a.label, target: targetOf(a.href) })),
      },
    ];
  }
  if (view.kind === "error") {
    return [
      head,
      {
        kind: "state",
        icon: "cloud_off",
        alert: true,
        title: view.title,
        text: view.text,
        cause: view.cause,
        actions: [{ label: view.retry, target: { kind: "retry" } }],
      },
    ];
  }
  return [
    head,
    { kind: "hero" },
    ...(conGasto ? CARD_ORDER : CARD_ORDER_SIN_GASTO).map(
      (card): HomeSection => ({ kind: "card", card }),
    ),
  ];
}
