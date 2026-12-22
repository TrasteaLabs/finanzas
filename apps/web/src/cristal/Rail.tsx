import type { IconName } from "@finanzas/panel";
import { Icono, Marca } from "./Icono";

export interface RailItem {
  path: string;
  label: string;
  icono: IconName;
  /** Número de la insignia (lo que hay por decidir, avisos de Inicio); sin número, no sale. */
  insignia?: number;
  /** Lo que lee el lector de pantalla si es más que el nombre («Inicio, 2 avisos importantes»). */
  etiqueta?: string;
}

/**
 * Raíl lateral de 232 px: la marca, las secciones y, abajo, Salir. Desde D23 la elegida lleva una
 * píldora de cristal quieta (se pinta con CSS desde `aria-current`) en lugar del indicador que
 * viajaba (diseno.md, «Navegación»).
 */
export function Rail({
  items,
  current,
  onSalir,
}: {
  items: readonly RailItem[];
  current: string;
  onSalir: () => void;
}) {
  return (
    <nav className="rail" aria-label="Secciones">
      <div className="marca">
        <Marca />
        <h1>Finanzas</h1>
      </div>
      {items.map((r) => {
        const on = r.path === current;
        return (
          <a
            key={r.path}
            className="item t"
            href={`#/${r.path}`}
            aria-current={on ? "page" : undefined}
          >
            <Icono name={r.icono} filled={on} />
            <span className="item-n">{r.label}</span>
            {/* El nombre empieza por lo que se ve («Inicio») y sigue con la etiqueta en palabras;
                el número se ve pero no se lee dos veces (axe, label-content-name-mismatch). */}
            {r.etiqueta?.startsWith(r.label) && r.etiqueta !== r.label && (
              <span className="sr-only">{r.etiqueta.slice(r.label.length)}</span>
            )}
            {r.insignia ? (
              <span className="insignia" aria-hidden={r.etiqueta ? true : undefined}>
                {r.insignia}
              </span>
            ) : null}
          </a>
        );
      })}
      <div className="abajo" />
      <button type="button" className="item t salir" onClick={onSalir}>
        <Icono name="logout" />
        <span className="item-n">Salir</span>
      </button>
    </nav>
  );
}
