import {
  createContext,
  type ReactElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { AppState, RefreshControl, type RefreshControlProps } from "react-native";
import { useTema } from "./cristal";

/** Lo último que se le ha pasado, sin que cambiarlo vuelva a suscribir nada. */
function useUltimo<T>(valor: T) {
  const ref = useRef(valor);
  ref.current = valor;
  return ref;
}

/** Al volver a la app desde segundo plano (023): cada pantalla vuelve a pedir lo suyo sin vaciarse. */
export function useAlVolverALaApp(hacer: () => unknown): void {
  const ultimo = useUltimo(hacer);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") void ultimo.current();
    });
    return () => sub.remove();
  }, [ultimo]);
}

/**
 * Las cifras de una pantalla se ponen al día solas al volver a la app y al tirar de la lista hacia
 * abajo (023). `pedir` no debe vaciar lo que se ve. Devuelve el `refreshControl` de la lista.
 */
export function useRefresco(pedir: () => Promise<unknown>): ReactElement<RefreshControlProps> {
  const t = useTema();
  const ultimo = useUltimo(pedir);
  const [tirando, setTirando] = useState(false);
  const vivo = useRef(true);
  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);
  useAlVolverALaApp(pedir);
  const alTirar = useCallback(() => {
    setTirando(true);
    void ultimo
      .current()
      .catch(() => undefined)
      .then(() => vivo.current && setTirando(false));
  }, [ultimo]);
  return (
    <RefreshControl
      refreshing={tirando}
      onRefresh={alTirar}
      tintColor={t.c.ink}
      colors={[t.c.primaryInk]}
      progressBackgroundColor={t.c.primary}
    />
  );
}

/** Cuántas veces se ha tocado la pestaña que ya se ve (`Paseo.toque`). */
export const ToqueContext = createContext(0);

/** Tocar la pestaña que ya se ve: la pantalla cierra lo que tenga abierto y sube arriba (023). */
export function useAlTocarSuPestana(hacer: () => void): void {
  const toque = useContext(ToqueContext);
  const visto = useRef(toque);
  const ultimo = useUltimo(hacer);
  useEffect(() => {
    if (visto.current === toque) return;
    visto.current = toque;
    ultimo.current();
  }, [toque, ultimo]);
}
