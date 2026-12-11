import { useCallback, useEffect, useState } from "react";
import { conexion } from "./conexion";

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** Carga datos al montar y cuando cambia `key`. `reload()` vuelve a pedirlos. */
export function useLoad<T>(fn: () => Promise<T>, key: string): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({
    data: null,
    error: null,
    loading: true,
  });
  const [tick, setTick] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: key y tick son los disparadores; fn cambia en cada render.
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => live && setState({ data, error: null, loading: false }),
      (e: unknown) =>
        live &&
        setState({ data: null, error: e instanceof Error ? e.message : String(e), loading: false }),
    );
    return () => {
      live = false;
    };
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  // Cuando vuelve el servidor (019), cada pantalla vuelve a pedir lo suyo: la banda se va sola y lo
  // que se veía guardado pasa a ser de ahora.
  useEffect(() => conexion.alVolver(reload), [reload]);
  return { ...state, reload };
}
