/**
 * Sin servidor (encargo 019), en el móvil: el estado de la conexión que comparten todas las
 * pestañas y la vigilancia del servidor mientras no contesta. Las reglas están en `@finanzas/panel`
 * (`caja.ts`); aquí solo se avisa y se vigila.
 */
import { crearConexion, type EstadoConexion } from "@finanzas/panel";
import { useSyncExternalStore } from "react";

/** Cada cuánto se pregunta al servidor mientras no contesta. */
export const VIGILANCIA_MS = 15_000;

let comprobar: (() => Promise<unknown>) | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function vigilar(estado: EstadoConexion) {
  if (!estado.offline) {
    if (timer !== null) clearInterval(timer);
    timer = null;
    return;
  }
  if (timer !== null || comprobar === null) return;
  const f = comprobar;
  timer = setInterval(() => void f().catch(() => undefined), VIGILANCIA_MS);
}

export const conexion = crearConexion(vigilar);

/**
 * Cómo se pregunta al servidor (la app lo da al arrancar: `GET /health` con la dirección de
 * Ajustes). Si contesta, quien pregunta llama a `conexion.enLinea()`.
 */
export function vigilarCon(f: (() => Promise<unknown>) | null) {
  comprobar = f;
  if (timer !== null) clearInterval(timer);
  timer = null;
  vigilar(conexion.get());
}

/** El estado de la conexión, para pintar la banda y apagar lo que escribe. */
export function useConexion(): EstadoConexion {
  return useSyncExternalStore(conexion.subscribe, conexion.get, conexion.get);
}

/** `true` si ahora no se puede escribir (sin servidor). */
export function useSinServidor(): boolean {
  return useConexion().offline;
}
