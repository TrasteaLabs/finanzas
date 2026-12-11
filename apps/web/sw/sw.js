/**
 * El service worker de la web (encargo 019): que la web abra sin servidor. Guarda la web misma
 * (`index.html` y los ficheros de `/assets/`), nunca los datos: las respuestas de `/api` las guarda
 * la propia web en su caja (IndexedDB), con sus reglas.
 *
 * - Cada compilación lleva su versión y su lista (`self.__SW_MANIFEST__`, que antepone el plugin de
 *   `vite.config.ts`): al desplegar cambia este fichero, el navegador instala el nuevo, borra la
 *   versión de antes y el siguiente arranque ya es la web nueva.
 * - Las páginas, de la red primero: con servidor siempre llega la última `index.html`. Sin él (sin
 *   respuesta, un 502/503/504 de lo que está delante o más de 5 s), la guardada.
 * - `/assets/` lleva la huella en el nombre: de la caché si está; si no, de la red y se guarda.
 * - `/api`, `/health` y este fichero no pasan por aquí.
 */
const MANIFEST = self.__SW_MANIFEST__ ?? { version: "dev", precache: [] };
const PREFIX = "finanzas-web-";
const CACHE = `${PREFIX}${MANIFEST.version}`;
const INDEX = "/index.html";
const ESPERA_MS = 5000;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache.addAll([INDEX, ...MANIFEST.precache].map((u) => new Request(u, { cache: "reload" }))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

const sinServidor = (res) => res.status === 502 || res.status === 503 || res.status === 504;

/** La página: de la red; sin servidor, la guardada. */
async function pagina(request) {
  const guardada = () =>
    caches
      .open(CACHE)
      .then((cache) => cache.match(INDEX))
      .then((r) => r ?? Response.error());
  let timer;
  const tarde = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ESPERA_MS);
  });
  try {
    const res = await Promise.race([fetch(request), tarde]);
    if (res === null || sinServidor(res)) return guardada();
    // Solo la portada de la web se guarda: otras páginas del servidor (la vuelta del banco, por
    // ejemplo) no deben pasar por la web guardada.
    const url = new URL(request.url);
    if (res.ok && (url.pathname === "/" || url.pathname === INDEX)) {
      const copia = res.clone();
      void caches.open(CACHE).then((cache) => cache.put(INDEX, copia));
    }
    return res;
  } catch {
    return guardada();
  } finally {
    clearTimeout(timer);
  }
}

/** Un fichero con huella: no cambia nunca. */
async function fichero(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) void cache.put(request, res.clone());
  return res;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/health") return;
  if (request.mode === "navigate") {
    event.respondWith(pagina(request));
    return;
  }
  if (url.pathname.startsWith("/assets/") || MANIFEST.precache.includes(url.pathname)) {
    event.respondWith(fichero(request));
  }
});
