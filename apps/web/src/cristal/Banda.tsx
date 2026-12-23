import type { IconName } from "@finanzas/panel";
import type { ReactNode } from "react";
import { Icono } from "./Icono";

/**
 * Aviso en línea con icono, texto y una acción (una píldora). `amarilla` es la del banco
 * (caducidad, conexión caída o descuadre); la otra, en cristal, la de la cola. `discreta` es una
 * línea pequeña sin fondo, para los avisos que salen en todas las pantallas.
 */
export function Banda({
  icono,
  amarilla = false,
  discreta = false,
  accion,
  children,
}: {
  icono: IconName;
  amarilla?: boolean;
  discreta?: boolean;
  accion?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      role="status"
      className={
        discreta
          ? "banda banda-discreta"
          : amarilla
            ? "banda aviso-amarillo bank-banner"
            : "banda cristal"
      }
    >
      <Icono name={icono} />
      <div className="banda-texto">{children}</div>
      {accion}
    </div>
  );
}
