/**
 * Los colores de las series de la gráfica anual del gasto (encargo 014, validados con la skill
 * `dataviz` contra el cristal claro y oscuro): cinco tonos en orden fijo (azul, naranja, violeta,
 * amarillo, magenta), «Otras» en tinta suave y «Sin clasificar» en gris (rayado donde se pueda).
 * Ni verde (es el dinero que entra) ni rojo. La web los copia en `theme/cristal.css`
 * (`--serie-0..4`, `--serie-otras`, `--serie-sin`; un test lo comprueba) y el móvil los lee de aquí.
 */
import type { ChartSlot } from "./spending";
import type { Mode } from "./tokens";

export interface SeriesPalette {
  /** Las categorías con color propio, de `slot` 0 a 4. */
  slots: readonly [string, string, string, string, string];
  /** «Otras». */
  other: string;
  /** «Sin clasificar». */
  none: string;
}

export const SERIES: Readonly<Record<Mode, SeriesPalette>> = {
  light: {
    slots: ["#2a78d6", "#eb6834", "#6250d6", "#eda100", "#e87ba4"],
    other: "rgba(17, 32, 26, 0.42)",
    none: "rgba(17, 32, 26, 0.3)",
  },
  dark: {
    slots: ["#3987e5", "#d95926", "#9085e9", "#c98500", "#d55181"],
    other: "rgba(255, 255, 255, 0.46)",
    none: "rgba(255, 255, 255, 0.32)",
  },
};

/** El color de un tramo de la gráfica (`slot` de `yearChart`) en un modo. */
export function seriesColor(slot: ChartSlot, mode: Mode): string {
  const p = SERIES[mode];
  if (slot === "OTHER") return p.other;
  if (slot === "NONE") return p.none;
  return p.slots[slot] ?? p.other;
}
