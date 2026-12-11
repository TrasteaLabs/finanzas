import { useSyncExternalStore } from "react";
import { type Tema, tema } from "./theme";

/**
 * La tinta de lo que se pinta encima de la barra superior (el ojo): la del tema, salvo con la barra
 * a la vista, que es siempre oscura (también con el sistema en claro) y pide la tinta del oscuro.
 */
export function tintaSobreBarra(sobreBarra: boolean, t: Tema): string {
  return sobreBarra ? tema("dark").c.ink : t.c.ink;
}

/**
 * Si la barra superior (que es siempre de cristal oscuro, también con el sistema en claro) se está
 * viendo. Lo que se pinta encima de ella, como el ojo del modo privado, necesita saberlo para
 * elegir una tinta que contraste con su fondo real y no con el del tema.
 */
let visibles = 0;
const oyentes = new Set<() => void>();

/** Una barra pasa a verse (`true`) o a dejar de verse (`false`). Devuelve cómo deshacerlo. */
export function marcarBarraVisible(visible: boolean): () => void {
  if (!visible) return () => undefined;
  visibles += 1;
  for (const o of oyentes) o();
  return () => {
    visibles -= 1;
    for (const o of oyentes) o();
  };
}

const suscribir = (o: () => void) => {
  oyentes.add(o);
  return () => {
    oyentes.delete(o);
  };
};

/** `true` mientras alguna barra superior se ve. */
export function useBarraVisible(): boolean {
  return useSyncExternalStore(
    suscribir,
    () => visibles > 0,
    () => false,
  );
}
