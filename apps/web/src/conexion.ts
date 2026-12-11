/**
 * Sin servidor (encargo 019), en la web: el estado de la conexión que comparten las pantallas, la
 * caja de últimas respuestas guardada en IndexedDB y la vigilancia del servidor mientras no
 * contesta. Las reglas (qué se guarda, cuándo se sirve, el tope, la huella) están en
 * `@finanzas/panel` (`caja.ts`); aquí solo se guardan y se avisan.
 */
import {
  type Caja,
  crearCaja,
  crearConexion,
  type EstadoConexion,
  huellaDe,
} from "@finanzas/panel";
import { useSyncExternalStore } from "react";

// --- Estado de la conexión ------------------------------------------------------------------

/** El de toda la web: sin conexión se vigila el servidor; al volver, cada pantalla vuelve a pedir. */
export const conexion = crearConexion((e) => (e.offline ? vigilar() : dejarDeVigilar()));

/** El estado de la conexión, para pintar la banda y apagar lo que escribe. */
export function useConexion(): EstadoConexion {
  return useSyncExternalStore(conexion.subscribe, conexion.get, conexion.get);
}

/** `true` si ahora no se puede escribir (sin servidor). */
export function useSinServidor(): boolean {
  return useConexion().offline;
}

// --- Vigilar el servidor mientras no contesta --------------------------------------------------

/** Cada cuánto se pregunta a `/health` mientras no hay conexión. */
export const VIGILANCIA_MS = 15_000;
let timer: ReturnType<typeof setInterval> | null = null;

/**
 * Pregunta a `/health` (sin token): si contesta, se vuelve a estar en línea. Con 5 s de tope: con el
 * PC dormido la pregunta se quedaría colgada en vez de fallar.
 */
export async function comprobarServidor(fetchFn: typeof fetch = fetch): Promise<boolean> {
  const corte = new AbortController();
  const timer = setTimeout(() => corte.abort(), 5_000);
  try {
    const res = await fetchFn("/health", { cache: "no-store", signal: corte.signal });
    if (res.ok) {
      conexion.enLinea();
      return true;
    }
  } catch {
    // Sigue sin contestar.
  } finally {
    clearTimeout(timer);
  }
  return false;
}

function vigilar() {
  if (timer !== null || typeof window === "undefined") return;
  timer = setInterval(() => void comprobarServidor(), VIGILANCIA_MS);
  window.addEventListener("online", alRecuperarRed);
}

function dejarDeVigilar() {
  if (timer !== null) clearInterval(timer);
  timer = null;
  if (typeof window !== "undefined") window.removeEventListener("online", alRecuperarRed);
}

const alRecuperarRed = () => void comprobarServidor();

// --- La caja, en IndexedDB ------------------------------------------------------------------

const DB = "finanzas";
const STORE = "caja";
const KEY = "ultimas-respuestas";

function idb(): IDBFactory | null {
  return typeof indexedDB === "undefined" ? null : indexedDB;
}

function abrir(): Promise<IDBDatabase | null> {
  const factory = idb();
  if (factory === null) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = factory.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function leerTexto(): Promise<string | null> {
  const db = await abrir();
  if (db === null) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function escribirTexto(texto: string | null): Promise<void> {
  const db = await abrir();
  if (db === null) return;
  try {
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    if (texto === null) store.delete(KEY);
    else store.put(texto, KEY);
  } catch {
    // Sin sitio o sin permiso: la caja sigue en memoria.
  }
}

/**
 * Escribir en cada respuesta sería mucho: se junta lo de medio segundo. Un borrado (cerrar sesión)
 * va enseguida y anula lo que estuviera esperando.
 */
function persistirJuntando(): (texto: (() => string) | null) => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  return (texto) => {
    if (t !== null) clearTimeout(t);
    t = null;
    if (texto === null) {
      void escribirTexto(null);
      return;
    }
    // El texto se saca al escribir, una vez por cada medio segundo, no en cada respuesta.
    t = setTimeout(() => {
      t = null;
      void escribirTexto(texto());
    }, 500);
  };
}

let caja: Promise<Caja | null> | null = null;

/**
 * La caja de este navegador para `token` (de este servidor, que es el origen de la página). `null`
 * sin IndexedDB (las pruebas): entonces no se guarda nada.
 */
export function cajaWeb(token: string): Promise<Caja | null> {
  if (idb() === null || typeof location === "undefined") return Promise.resolve(null);
  const owner = huellaDe(location.origin, token);
  if (caja === null) {
    caja = leerTexto().then((texto) => crearCaja({ owner, texto, persistir: persistirJuntando() }));
  }
  return caja.then((c) => {
    c?.cambiarDueno(owner);
    return c;
  });
}

/** Al cerrar sesión o cambiar de token: lo guardado se borra del navegador. */
export async function vaciarCajaWeb(): Promise<void> {
  const c = await caja;
  if (c) c.vaciar();
  else await escribirTexto(null);
}
