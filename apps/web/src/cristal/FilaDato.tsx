import type { IconName } from "@finanzas/panel";
import type { ReactNode } from "react";
import { Icono } from "./Icono";

/** Icono + nombre + sub + importe; lo largo se corta con «…», nunca el importe. */
export function FilaDato({
  icono,
  nombre,
  sub,
  valor,
  entra = false,
}: {
  icono: IconName;
  nombre: ReactNode;
  sub?: ReactNode;
  valor: ReactNode;
  /** Dinero que entra: en jade. */
  entra?: boolean;
}) {
  return (
    <div className="fila-d">
      <span className="ico">
        <Icono name={icono} />
      </span>
      <div>
        <div className="n">{nombre}</div>
        {sub !== undefined && <div className="s">{sub}</div>}
      </div>
      <div className={entra ? "v entra" : "v"}>{valor}</div>
    </div>
  );
}
