import type { ReactElement } from "react";
import type { IconoName } from "./cristal";
import { ReviewScreen } from "./screens/ReviewScreen";

/**
 * Pestañas de la app, en la barra flotante de Cristal: Inicio (la primera y la de arranque),
 * Recibos (encargo 007), Patrimonio (encargo 006), Revisión (con su número) y Ajustes. «Inicio», «Patrimonio» y «Ajustes»
 * llevan estado de la app y las monta `App.tsx`; «Revisión» sale de aquí con su pantalla. Desde el encargo 004 no hay «Pagos» ni
 * «Efectivo» (están en `reserva/lector-notificaciones/`).
 */
export type TabId = "home" | "bills" | "worth" | "review" | "settings";

export const DEFAULT_TAB: TabId = "home";

export const TABS: ReadonlyArray<{ id: TabId; label: string; icono: IconoName }> = [
  { id: "home", label: "Inicio", icono: "dashboard" },
  { id: "bills", label: "Recibos", icono: "schedule" },
  { id: "worth", label: "Patrimonio", icono: "account_balance" },
  { id: "review", label: "Revisión", icono: "fact_check" },
  { id: "settings", label: "Ajustes", icono: "settings" },
];

/** Las pestañas con el número de Revisión (lo que la cola pide decidir, según el panel). */
export const tabsWith = (pendientes: number) =>
  TABS.map((t) => (t.id === "review" ? { ...t, numero: pendientes } : t));

export const STATIC_SCREENS: Partial<Record<TabId, () => ReactElement>> = {
  review: ReviewScreen,
};
