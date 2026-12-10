import type { IconName } from "@finanzas/panel";
import type { ReactNode } from "react";
import { Icono } from "./Icono";

/**
 * Vacío o error: icono, frase y, si hay, el siguiente paso (píldoras). Con `alerta`, el lector de
 * pantalla lo anuncia (los errores).
 */
export function EstadoCentro({
  icono,
  titulo,
  alerta = false,
  acciones,
  className,
  children,
}: {
  icono: IconName;
  titulo?: string;
  alerta?: boolean;
  acciones?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={["estado-centro", className].filter(Boolean).join(" ")}>
      <span className="ico">
        <Icono name={icono} size={26} />
      </span>
      {titulo && <h3>{titulo}</h3>}
      <p role={alerta ? "alert" : undefined}>{children}</p>
      {acciones && <div className="acciones">{acciones}</div>}
    </div>
  );
}
