import { entriesLabel } from "@finanzas/panel";
import type { IconoName } from "./cristal";

/**
 * Pestañas de la app, en la barra flotante de Cristal, las mismas y en el mismo orden que el raíl de
 * la web (023): Inicio (la primera y la de arranque), Movimientos (con lo que hay por decidir),
 * Recibos, Patrimonio y Ajustes. Todas las monta `App.tsx`.
 */
export type TabId = "home" | "entries" | "bills" | "worth" | "settings";

export const DEFAULT_TAB: TabId = "home";

export const TABS: ReadonlyArray<{ id: TabId; label: string; icono: IconoName }> = [
  { id: "home", label: "Inicio", icono: "dashboard" },
  { id: "entries", label: "Movimientos", icono: "receipt_long" },
  { id: "bills", label: "Recibos", icono: "schedule" },
  { id: "worth", label: "Patrimonio", icono: "account_balance" },
  { id: "settings", label: "Ajustes", icono: "settings" },
];

/** Las pestañas con el número de «Por decidir» en Movimientos (el mismo que dice la web). */
export const tabsWith = (pendientes: number) =>
  TABS.map((t) =>
    t.id === "entries"
      ? { ...t, numero: pendientes, etiqueta: entriesLabel(t.label, pendientes) }
      : t,
  );
