/**
 * La caja de últimas respuestas del móvil (encargo 019): un fichero en la carpeta privada de la
 * app (fuera de las copias de Android: `allowBackup` es `false`). El fichero lo pone la app al
 * arrancar (`usarAlmacen`, en `fichero.ts`); sin él (las pruebas, la tarea en segundo plano) no se
 * guarda nada. Nunca lleva el token: solo una huella suya para saber de quién es.
 */
import { type Caja, crearCaja, huellaDe } from "@finanzas/panel";

/** Dónde se guarda el texto de la caja. */
export interface Almacen {
  leer(): Promise<string | null>;
  /** `null` para borrarlo. */
  escribir(texto: string | null): Promise<void>;
}

let almacen: Almacen | null = null;
let caja: Promise<Caja | null> | null = null;
/** De quién es la caja ahora (huella del servidor y el token en uso); `null` hasta la primera lectura. */
let vigente: string | null = null;

/** Pone (o quita) el almacén y empieza con la caja por leer. */
export function usarAlmacen(a: Almacen | null) {
  almacen = a;
  caja = null;
  vigente = null;
}

/** Escribir en cada respuesta sería mucho: se junta lo de medio segundo; un borrado va enseguida. */
function persistirJuntando(a: Almacen): (texto: (() => string) | null) => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  return (texto) => {
    if (t !== null) clearTimeout(t);
    t = null;
    if (texto === null) {
      void a.escribir(null).catch(() => undefined);
      return;
    }
    t = setTimeout(() => {
      t = null;
      // El texto se saca aquí, una vez por cada medio segundo, no en cada respuesta.
      void a.escribir(texto()).catch(() => undefined);
    }, 500);
  };
}

/**
 * La caja para este servidor y este token. Si cambia cualquiera de los dos (otro servidor, token
 * nuevo, cerrar la conexión en Ajustes), lo guardado se borra y se empieza vacía.
 */
export function cajaMovil(baseUrl: string, token: string): Promise<Caja | null> {
  const a = almacen;
  if (a === null) return Promise.resolve(null);
  const owner = huellaDe(baseUrl, token);
  vigente ??= owner;
  // Una lectura de la conexión de antes que acaba ahora (se cambió en Ajustes): ni lee ni guarda.
  if (owner !== vigente) return Promise.resolve(null);
  if (caja === null) {
    caja = a
      .leer()
      .catch(() => null)
      .then((texto) => crearCaja({ owner, texto, persistir: persistirJuntando(a) }));
  }
  return caja.then((c) => {
    c?.cambiarDueno(owner);
    return c;
  });
}

/**
 * Al guardar la conexión en Ajustes: la caja pasa a ser de la nueva y, si es otra (otro servidor,
 * otro token o ninguno), lo guardado se borra en el acto. Lo que aún llegue de la de antes no entra.
 */
export function cambiarConexionCaja(baseUrl: string, token: string): Promise<Caja | null> {
  vigente = almacen === null ? null : huellaDe(baseUrl, token);
  return cajaMovil(baseUrl, token);
}
