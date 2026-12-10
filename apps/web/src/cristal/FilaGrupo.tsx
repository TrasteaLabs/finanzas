import type { IconName } from "@finanzas/panel";
import { forwardRef, type ReactNode } from "react";
import { Icono } from "./Icono";

/**
 * Icono + nombre + importe y una barra proporcional con la marca de «lo normal en un mes».
 * Es un botón: abre el detalle del grupo, que nace de la fila (diseno.md).
 */
export const FilaGrupo = forwardRef<
  HTMLButtonElement,
  {
    icono: IconName;
    nombre: string;
    valor: ReactNode;
    /** Ancho de la barra y posición de la marca, de 0 a 1. */
    parte: number;
    media: number | null;
    sub?: ReactNode;
    onClick?: () => void;
  }
>(function FilaGrupo({ icono, nombre, valor, parte, media, sub, onClick }, ref) {
  const pct = (v: number) => `${Math.max(0, Math.min(1, v)) * 100}%`;
  return (
    <button ref={ref} type="button" className="grupo t" onClick={onClick}>
      <span className="ico">
        <Icono name={icono} />
      </span>
      <span className="n">{nombre}</span>
      <span className="v">{valor}</span>
      <span className="barra" aria-hidden="true">
        <i style={{ width: pct(parte) }} />
        {media !== null && <span className="m" style={{ left: pct(media) }} />}
      </span>
      {sub !== undefined && <span className="s">{sub}</span>}
    </button>
  );
});
