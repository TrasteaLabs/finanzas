/**
 * La caja de últimas respuestas (encargo 019): lo que la web y el móvil enseñan cuando el servidor
 * no contesta. No es una copia del libro ni un motor de sincronización: es la última respuesta de
 * cada lectura (`GET`), tal cual llegó, con su hora. No se edita ni se calcula nada con ella.
 *
 * Reglas (las mismas en los dos clientes; aquí, puras y probadas):
 * - Se guarda toda lectura que sale bien, por su ruta y su consulta (`claveDe`).
 * - Se sirve lo guardado solo si la siguiente falla por falta de conexión (`sirveLoGuardado`):
 *   nunca con un 401 ni con un error del propio servidor.
 * - Tiene un tope de tamaño (`CAJA_MAX_BYTES`): se borra lo más viejo hasta caber.
 * - Es de un servidor y un token (`huellaDe`): si cambia cualquiera de los dos, se empieza vacía.
 *   El token nunca entra en la caja, solo una huella suya que no permite recuperarlo.
 *
 * Dónde se guarda lo decide cada cliente (un fichero en el móvil, IndexedDB en la web): aquí entra
 * y sale como texto.
 */
import { localParts, monthName, previousDay } from "./format";

/** Una respuesta guardada: cuándo llegó (ISO) y su cuerpo tal cual. */
export interface CajaEntrada {
  savedAt: string;
  body: unknown;
  /** Lo que ocupa su cuerpo en JSON, en caracteres: para el tope. */
  size: number;
}

export interface CajaDatos {
  version: 1;
  /** De quién es: `huellaDe(servidor, token)`. */
  owner: string;
  entries: Record<string, CajaEntrada>;
}

/** Unos 2 MB de JSON: el panel entero de un año cabe muchas veces. */
export const CAJA_MAX_BYTES = 2_000_000;

export const cajaVacia = (owner: string): CajaDatos => ({ version: 1, owner, entries: {} });

/** Orden de textos por sus códigos, igual en todos los móviles y navegadores. */
const orden = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * La clave de una lectura: método, ruta y consulta con las claves ordenadas y sin las vacías, para
 * que `?a=1&b=` y `?a=1` sean la misma.
 */
export function claveDe(path: string, query: Record<string, string | undefined> = {}): string {
  const [base = "", inline = ""] = path.split("?");
  const all = new Map<string, string>();
  for (const [k, v] of new URLSearchParams(inline)) if (v !== "") all.set(k, v);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") all.set(k, v);
  const qs = [...all]
    .sort(([a], [b]) => orden(a, b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  return `GET ${base}${qs ? `?${qs}` : ""}`;
}

/**
 * Huella de un servidor y un token (cyrb53, 53 bits en hexadecimal). Sirve para saber si la caja
 * es de los mismos; no permite sacar el token.
 */
export function huellaDe(baseUrl: string, token: string): string {
  const text = `${baseUrl.replace(/\/+$/, "")}\n${token}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/**
 * Guarda `body` en `key`. Si la caja es de otro dueño, empieza vacía. Si no cabe sola, no se
 * guarda (y se quita la anterior de esa clave, que ya no es la última). Si no cabe con las demás, se
 * borran las más viejas hasta que quepa.
 */
export function guardarEnCaja(
  caja: CajaDatos,
  owner: string,
  key: string,
  body: unknown,
  savedAt: string,
  maxBytes = CAJA_MAX_BYTES,
): CajaDatos {
  const entries = caja.owner === owner ? { ...caja.entries } : {};
  delete entries[key];
  const size = JSON.stringify(body ?? null).length;
  if (size > maxBytes) return { version: 1, owner, entries };
  const oldestFirst = Object.entries(entries).sort(([, a], [, b]) => orden(a.savedAt, b.savedAt));
  let total = oldestFirst.reduce((n, [, e]) => n + e.size, 0);
  for (const [k, e] of oldestFirst) {
    if (total + size <= maxBytes) break;
    delete entries[k];
    total -= e.size;
  }
  entries[key] = { savedAt, body, size };
  return { version: 1, owner, entries };
}

/** Lo guardado para `key`, si la caja es de `owner`. */
export function leerDeCaja(caja: CajaDatos, owner: string, key: string): CajaEntrada | undefined {
  return caja.owner === owner ? caja.entries[key] : undefined;
}

/** La caja leída de su texto. Un texto roto, de otra versión o de otro dueño da una caja vacía. */
export function cajaDeTexto(text: string | null | undefined, owner: string): CajaDatos {
  if (!text) return cajaVacia(owner);
  try {
    const raw = JSON.parse(text) as Partial<CajaDatos> | null;
    if (
      raw === null ||
      typeof raw !== "object" ||
      raw.version !== 1 ||
      raw.owner !== owner ||
      typeof raw.entries !== "object" ||
      raw.entries === null
    ) {
      return cajaVacia(owner);
    }
    const entries: Record<string, CajaEntrada> = {};
    for (const [k, e] of Object.entries(raw.entries)) {
      if (e && typeof e.savedAt === "string" && typeof e.size === "number" && "body" in e) {
        entries[k] = { savedAt: e.savedAt, body: e.body, size: e.size };
      }
    }
    return { version: 1, owner, entries };
  } catch {
    return cajaVacia(owner);
  }
}

/**
 * Cómo acabó una lectura que no salió bien, visto desde la caja. `NETWORK`: no hubo respuesta (sin
 * red, sin Tailscale, se acabó el tiempo). `GATEWAY`: respondió algo que está delante del servidor
 * (502, 503 o 504: el proxy de Tailscale o de desarrollo con el servidor caído). `UNAUTHORIZED`: un
 * 401. `SERVER`: el servidor respondió con un error suyo (400, 404, 500…). `INVALID`: respondió con
 * algo que no cumple el esquema.
 */
export type FalloLectura = "NETWORK" | "GATEWAY" | "UNAUTHORIZED" | "SERVER" | "INVALID";

/**
 * El fallo de una respuesta HTTP que no es 2xx. Un 502/503/504 es de lo que está delante del
 * servidor (Tailscale, un proxy), salvo si trae el `{ error }` de la API: entonces contestó el
 * servidor (un fallo del banco, por ejemplo) y es un error suyo, no falta de conexión.
 */
export function falloDeEstado(status: number, body?: unknown): FalloLectura {
  if (status === 401) return "UNAUTHORIZED";
  if (status === 502 || status === 503 || status === 504)
    return esErrorDeLaApi(body) ? "SERVER" : "GATEWAY";
  return "SERVER";
}

const esErrorDeLaApi = (body: unknown): boolean =>
  typeof body === "object" &&
  body !== null &&
  typeof (body as { error?: unknown }).error === "string";

/** Solo sin conexión con el servidor se enseña lo guardado; con un error suyo, no. */
export const sirveLoGuardado = (fallo: FalloLectura): boolean =>
  fallo === "NETWORK" || fallo === "GATEWAY";

/**
 * La frase de la banda: «Sin conexión con el servidor. Datos del 3 de marzo, 08:30» (hora de
 * Madrid), «Datos de hoy, 08:30», «Datos de ayer, 21:10»; sin nada guardado, solo la primera
 * frase.
 */
export function textoSinConexion(savedAt: string | null, now: Date): string {
  const head = "Sin conexión con el servidor.";
  if (savedAt === null) return head;
  const at = localParts(new Date(savedAt));
  const today = localParts(now).date;
  const day =
    at.date === today
      ? "de hoy"
      : at.date === previousDay(today)
        ? "de ayer"
        : `del ${Number(at.date.slice(8, 10))} de ${monthName(at.date)}${
            at.date.slice(0, 4) === today.slice(0, 4) ? "" : ` de ${at.date.slice(0, 4)}`
          }`;
  return `${head} Datos ${day}, ${at.time}`;
}

/** Lo que dice un botón que escribe cuando no hay servidor. */
export const SIN_CONEXION_ESCRIBIR = "Sin conexión con el servidor: se podrá cuando vuelva.";

/**
 * Estado de la conexión que comparten las pantallas: si se está enseñando algo guardado y de
 * cuándo es lo más viejo que se enseña. Puro; cada cliente lo envuelve en su almacén.
 */
export type EstadoConexion = { offline: false } | { offline: true; desde: string | null };

export const EN_LINEA: EstadoConexion = { offline: false };

/** Al servir algo guardado (o fallar sin nada guardado): sin conexión, con lo más viejo visto. */
export function marcarSinConexion(estado: EstadoConexion, savedAt: string | null): EstadoConexion {
  if (!estado.offline) return { offline: true, desde: savedAt };
  if (savedAt === null) return estado;
  if (estado.desde === null || savedAt < estado.desde) return { offline: true, desde: savedAt };
  return estado;
}

/** La caja en uso de un cliente: guarda, lee y se vacía; cada cambio se pasa a `persistir`. */
export interface Caja {
  guardar(key: string, body: unknown, savedAt: string): void;
  leer(key: string): CajaEntrada | undefined;
  /** Cambia de dueño (otro servidor u otro token): si es otro, la caja se vacía. */
  cambiarDueno(owner: string): void;
  /** Al cerrar sesión: se vacía y se borra lo guardado. */
  vaciar(): void;
}

export function crearCaja(options: {
  owner: string;
  /** Lo que había guardado, como texto (`null` si nada). */
  texto?: string | null;
  /**
   * Guarda la caja: recibe cómo sacar su texto, o `null` para borrarlo. Se pasa sin calcular
   * porque pasar a texto unos 2 MB en cada respuesta pesa: quien guarda lo saca solo al escribir.
   */
  persistir: (texto: (() => string) | null) => void;
  maxBytes?: number;
}): Caja {
  let owner = options.owner;
  let datos = cajaDeTexto(options.texto, owner);
  // Lo guardado de otro servidor u otro token (o roto) se borra al abrir, no al guardar lo siguiente.
  const borrar = () => options.persistir(null);
  if (options.texto && Object.keys(datos.entries).length === 0) borrar();
  const max = options.maxBytes ?? CAJA_MAX_BYTES;
  return {
    guardar(key, body, savedAt) {
      datos = guardarEnCaja(datos, owner, key, body, savedAt, max);
      const ahora = datos;
      options.persistir(() => JSON.stringify(ahora));
    },
    leer: (key) => leerDeCaja(datos, owner, key),
    cambiarDueno(next) {
      if (next === owner) return;
      owner = next;
      datos = cajaVacia(owner);
      borrar();
    },
    vaciar() {
      datos = cajaVacia(owner);
      borrar();
    },
  };
}

/** El estado de la conexión con quien lo escucha (019): puro, sin temporizadores ni red. */
export interface Conexion {
  get(): EstadoConexion;
  subscribe(f: () => void): () => void;
  /** Se enseña algo guardado a `savedAt` (o falló sin nada guardado: `null`). */
  sinConexion(savedAt: string | null): void;
  /** El servidor contestó. */
  enLinea(): void;
  /** Lo que se hace cuando vuelve el servidor (volver a pedir cada pantalla). */
  alVolver(f: () => void): () => void;
  /** Solo para las pruebas: vuelve al principio. */
  reiniciar(): void;
}

/**
 * Un estado de conexión. `alCambiar` se llama en cada cambio (cada cliente empieza o deja de
 * vigilar el servidor ahí); las pantallas que escuchan, también, y las de `alVolver` solo al pasar
 * de sin conexión a en línea. Repetir el mismo estado no avisa a nadie.
 */
export function crearConexion(alCambiar: (estado: EstadoConexion) => void = () => {}): Conexion {
  let estado: EstadoConexion = EN_LINEA;
  const oyentes = new Set<() => void>();
  const vuelta = new Set<() => void>();
  function cambiar(next: EstadoConexion) {
    if (next === estado) return;
    const volvio = estado.offline && !next.offline;
    estado = next;
    for (const f of [...oyentes]) f();
    if (volvio) for (const f of [...vuelta]) f();
    alCambiar(estado);
  }
  return {
    get: () => estado,
    subscribe(f) {
      oyentes.add(f);
      return () => {
        oyentes.delete(f);
      };
    },
    sinConexion: (savedAt) => cambiar(marcarSinConexion(estado, savedAt)),
    enLinea: () => cambiar(EN_LINEA),
    alVolver(f) {
      vuelta.add(f);
      return () => {
        vuelta.delete(f);
      };
    },
    reiniciar() {
      estado = EN_LINEA;
      alCambiar(estado);
    },
  };
}
