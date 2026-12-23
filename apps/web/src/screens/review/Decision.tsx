import { createContext, type ReactNode, useContext, useEffect } from "react";
import { createPortal } from "react-dom";
import { Hoja } from "../../cristal";
import { Money } from "../../ui";

/** Qué decisión está abierta (una hoja cada vez) y los avisos, que van dentro de ella. */
export const Decisiones = createContext<{
  abierta: string | null;
  abrir: (clave: string | null) => void;
  avisos: ReactNode;
}>({ abierta: null, abrir: () => undefined, avisos: null });

/**
 * Una fila de «Por decidir» (024): qué se decide, de quién y cuánto; al tocarla, su detalle y sus
 * respuestas, en una hoja. Si la decisión se puede tomar sin abrirla, `accion` lleva su botón. Al
 * resolver lo último que tenía, la fila se va y su hoja con ella.
 */
export function Decision({
  clave,
  titulo,
  sub,
  cents,
  accion,
  testid,
  children,
}: {
  clave: string;
  titulo: string;
  sub: string;
  cents?: number;
  accion?: ReactNode;
  testid?: string;
  children: ReactNode;
}) {
  const { abierta, abrir, avisos } = useContext(Decisiones);
  const on = abierta === clave;
  useEffect(() => {
    if (!on) return;
    return () => abrir(null);
  }, [on, abrir]);
  return (
    <li className="decision" data-testid={testid}>
      <button type="button" className="decision-abrir t" onClick={() => abrir(clave)}>
        <span className="n">{titulo}</span>
        <span className="s">{sub}</span>
        {cents !== undefined && (
          <span className="v">
            <Money cents={cents} />
          </span>
        )}
      </button>
      {accion}
      {on &&
        // En `body`: el desenfoque de la tarjeta haría de marco y la hoja saldría dentro de ella.
        createPortal(
          <Hoja titulo={titulo} onClose={() => abrir(null)}>
            {avisos}
            {children}
          </Hoja>,
          document.body,
        )}
    </li>
  );
}

/** «BAR UNO, BAR DOS y 3 más»: de quién va una decisión, sin abrirla. */
export function nombres(list: readonly string[], max = 3): string {
  const unicos = [...new Set(list)];
  const resto = unicos.length - max;
  if (resto > 0) return `${unicos.slice(0, max).join(", ")} y ${resto} más`;
  return unicos.length < 2
    ? unicos.join("")
    : `${unicos.slice(0, -1).join(", ")} y ${unicos[unicos.length - 1]}`;
}
