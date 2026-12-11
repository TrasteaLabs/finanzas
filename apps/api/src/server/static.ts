/**
 * Sirve la web ya construida (`apps/web/dist`). Una ruta que no es un fichero (sin extensión)
 * devuelve `index.html`, para que la web resuelva sus propias rutas.
 *
 * Caché (019, con el service worker): lo de `/assets/` lleva la huella en el nombre y no cambia
 * nunca (un año, `immutable`); todo lo demás (`index.html`, `sw.js`, el manifiesto, los iconos) se
 * pregunta cada vez (`no-cache`), para que un despliegue llegue en el siguiente arranque.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

const INMUTABLE = "public, max-age=31536000, immutable";

function fileResponse(path: string, head: boolean, cache: string): Response {
  const type = CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
  const body = head ? null : new Uint8Array(readFileSync(path));
  return new Response(body, {
    status: 200,
    headers: { "content-type": type, "cache-control": cache },
  });
}

const isFile = (path: string) => existsSync(path) && statSync(path).isFile();

/**
 * Devuelve la respuesta para `pathname` dentro de `root`, o `undefined` si no hay nada que servir
 * (la web no está construida, o un fichero con extensión que no existe).
 */
export function serveWeb(root: string, pathname: string, head = false): Response | undefined {
  const base = resolve(root);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  const target = resolve(join(base, decoded));
  // Nada fuera de la carpeta de la web (`/../`, rutas absolutas…).
  if (target !== base && !target.startsWith(base + sep)) return undefined;

  if (isFile(target)) {
    const assets = join(base, "assets") + sep;
    return fileResponse(target, head, target.startsWith(assets) ? INMUTABLE : "no-cache");
  }
  if (extname(decoded) !== "") return undefined;
  const index = join(base, "index.html");
  return isFile(index) ? fileResponse(index, head, "no-cache") : undefined;
}
