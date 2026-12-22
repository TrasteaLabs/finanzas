import type { BillTab, EntryFilters } from "@finanzas/panel";
import type { PaginaAjustes } from "./home/sections";
import { DEFAULT_TAB, type TabId } from "./navigation";

/**
 * Por dónde se anda en la app (023): qué pestaña se ve y con qué abierto, de dónde se vino y a dónde
 * vuelve «Atrás». Puro, para probarlo sin el móvil; `App.tsx` lo guarda y pinta lo que diga.
 */

/** El detalle de un mes abierto encima de Inicio, y con qué categoría. */
export interface MesAbierto {
  mes: string;
  categoria: string | null;
}

/** Lo que se ve de Movimientos: sus filtros y si «Por decidir» va abierto. */
export interface MovimientosAbiertos {
  filtros?: EntryFilters;
  decidir?: boolean;
}

/** Una pestaña y con qué se abre. */
export interface Lugar {
  tab: TabId;
  /** Patrimonio en su zona «Debo». */
  zona?: "debo";
  /** Recibos en una de sus pestañas. */
  ver?: BillTab;
  movs?: MovimientosAbiertos;
  /** Ajustes en una de sus páginas. */
  abrir?: PaginaAjustes | undefined;
  /** Inicio con el detalle de un mes. */
  mes?: MesAbierto | undefined;
}

export interface Paseo {
  lugar: Lugar;
  /** La ficha de un préstamo, encima de la pestaña. */
  ficha: string | null;
  /** Los lugares a los que vuelve «Atrás», el último al final. Vacío si se llegó por el menú. */
  detras: readonly Lugar[];
  /** Sube cuando hay que montar otra vez la pestaña que ya se ve, porque se abre con otra cosa. */
  vez: number;
  /** Sube al tocar la pestaña que ya se ve: su pantalla vuelve a su portada. */
  toque: number;
}

export const PASEO: Paseo = {
  lugar: { tab: DEFAULT_TAB },
  ficha: null,
  detras: [],
  vez: 0,
  toque: 0,
};

/** Pone un lugar; si es la pestaña que ya se ve, la pantalla se monta otra vez para abrirse así. */
const poner = (p: Paseo, lugar: Lugar, detras: readonly Lugar[]): Paseo => ({
  ...p,
  lugar,
  detras,
  ficha: null,
  vez: lugar.tab === p.lugar.tab ? p.vez + 1 : p.vez,
});

/** Tocar una pestaña del menú: su portada, sin nada detrás. Con la que ya se ve, cierra lo abierto. */
export function tocarPestana(p: Paseo, tab: TabId): Paseo {
  if (tab !== p.lugar.tab) return poner(p, { tab }, []);
  return { ...p, lugar: { tab }, ficha: null, detras: [], toque: p.toque + 1 };
}

/** Un enlace (una cifra, un aviso, una cuenta): «Atrás» vuelve a donde se estaba. */
export function irA(p: Paseo, lugar: Lugar): Paseo {
  return poner(p, lugar, lugar.tab === p.lugar.tab ? p.detras : [...p.detras, p.lugar]);
}

export const abrirFicha = (p: Paseo, id: string): Paseo => ({ ...p, ficha: id });
export const cerrarFicha = (p: Paseo): Paseo => ({ ...p, ficha: null });

/**
 * «Atrás» de Android cuando la pantalla no tiene nada suyo que cerrar: cierra la ficha, vuelve a
 * donde se estaba o, si se llegó por el menú, a Inicio. `null` en Inicio: Android sale de la app.
 */
export function atras(p: Paseo): Paseo | null {
  if (p.ficha !== null) return cerrarFicha(p);
  const ultimo = p.detras.at(-1);
  if (ultimo) return poner(p, ultimo, p.detras.slice(0, -1));
  return p.lugar.tab === DEFAULT_TAB ? null : poner(p, { tab: DEFAULT_TAB }, []);
}

/**
 * Una pantalla dice qué tiene abierto, para volver a ella igual. Si ya no es la que se ve (se está
 * apagando), no cuenta.
 */
export function apuntar(p: Paseo, tab: TabId, cambio: Partial<Omit<Lugar, "tab">>): Paseo {
  return p.lugar.tab === tab ? { ...p, lugar: { ...p.lugar, ...cambio } } : p;
}
