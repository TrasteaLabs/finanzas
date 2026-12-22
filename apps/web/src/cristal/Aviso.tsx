import { AVISO_M3, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import { useEffect, useState } from "react";
import { useSinServidor } from "../conexion";

/** Lo que dura un aviso flotante (diseno.md). */
export const AVISO_MS = 4200;
/** Con un botón («Deshacer») dura más: hay que leerlo y llegar a tocarlo (023). */
export const AVISO_CON_ACCION_MS = 8000;

/**
 * Mensaje flotante en cristal oscuro, abajo. Es el aviso de M3 (D23): entra con fundido y escala de
 * 0,8 a 1 en 150 ms y sale con un fundido de 75 ms, que se espera antes de quitarlo. Se va solo a
 * los 4,2 s (8 con botón), pero no mientras el ratón está encima o tiene el foco (WCAG 2.2.1): al salir vuelve a
 * contar. Con `accion`, un botón («Deshacer»). `className` se suma (p. ej. «ok» para un resultado
 * bueno).
 */
export function Aviso({
  texto,
  onClose,
  accion,
  className,
}: {
  texto: string;
  onClose: () => void;
  accion?: { label: string; onClick: () => void };
  className?: string;
}) {
  const sinServidor = useSinServidor();
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [sale, setSale] = useState(false);
  const paused = hover || focus;
  const dura = accion ? AVISO_CON_ACCION_MS : AVISO_MS;
  // biome-ignore lint/correctness/useExhaustiveDependencies: un texto nuevo vuelve a contar los 4,2 s.
  useEffect(() => {
    setSale(false);
    if (paused) return;
    let fuera: ReturnType<typeof setTimeout> | undefined;
    const t = setTimeout(() => {
      setSale(true);
      fuera = setTimeout(onClose, AVISO_M3.saleMs);
    }, dura);
    return () => {
      clearTimeout(t);
      clearTimeout(fuera);
    };
  }, [onClose, texto, paused, dura]);
  return (
    <div
      role="status"
      className={["toast on osc cristal-osc", sale && "sale", className].filter(Boolean).join(" ")}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={() => setFocus(false)}
    >
      <span>{texto}</span>
      {accion && (
        // La acción de un aviso deshace algo en el servidor: sin él, apagada (019).
        <button
          type="button"
          onClick={accion.onClick}
          disabled={sinServidor}
          title={sinServidor ? SIN_CONEXION_ESCRIBIR : undefined}
        >
          {accion.label}
        </button>
      )}
    </div>
  );
}
