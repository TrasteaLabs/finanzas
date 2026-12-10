import {
  amountsHidden,
  formatCents,
  formatSignedCents,
  maskText,
  SPOKEN_MASK,
} from "@finanzas/panel";
import type { ReactNode } from "react";
import { Esqueleto, EstadoCentro, Pildora } from "./cristal";
import { BotonOjo } from "./privacy";

/**
 * Un importe. Con `movimiento` (dinero que entra o sale de una cuenta), lo que entra lleva «+» y
 * jade; lo que sale, «−» y tinta (Cristal §5). Saldos y totales, sin `movimiento`: sin «+».
 */
export function Money({ cents, movimiento = false }: { cents: number; movimiento?: boolean }) {
  const hidden = amountsHidden();
  const entra = movimiento && cents > 0;
  return (
    <span
      className={entra ? "money entra" : "money"}
      {...(hidden ? { role: "img", "aria-label": SPOKEN_MASK } : {})}
    >
      {movimiento ? formatSignedCents(cents) : formatCents(cents)}
    </span>
  );
}

/**
 * Los tres estados de una carga: esqueletos mientras llega, la causa y «Reintentar» si falla, y
 * el contenido cuando está.
 */
export function Status<T>({
  s,
  filas,
  children,
}: {
  s: { data: T | null; error: string | null; reload?: () => void };
  /** Filas del esqueleto: las que suele tener la lista. */
  filas?: number;
  children: (d: T) => ReactNode;
}) {
  if (s.error)
    return (
      <EstadoCentro
        icono="cloud_off"
        alerta
        className="error"
        acciones={
          s.reload && (
            <Pildora icono="refresh" onClick={s.reload}>
              Reintentar
            </Pildora>
          )
        }
      >
        {maskText(s.error)}
      </EstadoCentro>
    );
  if (!s.data) return <Esqueleto {...(filas === undefined ? {} : { filas })} />;
  return <>{children(s.data)}</>;
}

/** Vacío: su frase de hoy, con el siguiente paso si lo hay. */
export function Empty({ children, acciones }: { children: ReactNode; acciones?: ReactNode }) {
  return (
    <EstadoCentro icono="inbox" className="empty" acciones={acciones}>
      {children}
    </EstadoCentro>
  );
}

/** Cabecera de una pantalla: su título y, a la derecha, lo que haga falta. */
export function Cabecera({ titulo, children }: { titulo: string; children?: ReactNode }) {
  return (
    <header className="cab">
      <h2>{titulo}</h2>
      <div className="cab-acc">
        {children}
        <BotonOjo />
      </div>
    </header>
  );
}
