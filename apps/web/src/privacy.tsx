import { amountsHidden, setAmountsHidden } from "@finanzas/panel";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { Icono } from "./cristal/Icono";

/** Dónde se recuerda el modo, por dispositivo (nunca en el servidor). */
export const PRIVACY_KEY = "finanzas.privado";

function read(): boolean {
  try {
    return window.localStorage.getItem(PRIVACY_KEY) === "1";
  } catch {
    return false;
  }
}

function write(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(PRIVACY_KEY, "1");
    else window.localStorage.removeItem(PRIVACY_KEY);
  } catch {
    // Sin almacenamiento (ventana privada, bloqueado): el modo vale mientras la pestaña siga abierta.
  }
}

interface Privacy {
  hidden: boolean;
  toggle: () => void;
}

const PrivacyContext = createContext<Privacy>({ hidden: false, toggle: () => {} });

/**
 * Modo privado (010, P1). Lee lo guardado **antes** de pintar el primer importe (síncrono) y vuelve
 * a pintar todo el contenido con otra `key` al cambiarlo, así que ninguna pantalla recibe el modo
 * por propiedades.
 */
export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(() => {
    const on = read();
    setAmountsHidden(on);
    return on;
  });
  const toggle = useCallback(() => {
    const next = !amountsHidden();
    setAmountsHidden(next);
    write(next);
    setHidden(next);
  }, []);
  const value = useMemo(() => ({ hidden, toggle }), [hidden, toggle]);
  return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>;
}

export const usePrivacy = (): Privacy => useContext(PrivacyContext);

/** El ojo de la cabecera: pulsado (relleno) con el modo puesto. */
export function BotonOjo() {
  const { hidden, toggle } = usePrivacy();
  return (
    <button
      type="button"
      className={hidden ? "ojo puesto" : "ojo"}
      aria-pressed={hidden}
      aria-label={hidden ? "Mostrar importes" : "Ocultar importes"}
      onClick={toggle}
    >
      <Icono name={hidden ? "visibility_off" : "visibility"} filled={hidden} size={22} />
    </button>
  );
}
