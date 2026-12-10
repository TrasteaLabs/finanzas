// Lectores puros de las salidas de `adb` para medir fluidez (encargo 005, P1).
// No hacen E/S: reciben el texto y devuelven números. El script que habla con `adb` es
// `medir-movil.ts`.

export interface Tanda {
  total: number;
  lentos: number;
  porcentaje: number;
}

function redondear(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Lee «Total frames rendered» y «Janky frames» de `dumpsys gfxinfo` (no la línea «legacy»).
 * El porcentaje se calcula aquí, a dos decimales. Lanza si falta alguna de las dos líneas.
 */
export function leerGfxinfo(salida: string): Tanda {
  const total = /^\s*Total frames rendered:\s*(\d+)/m.exec(salida);
  if (!total) throw new Error("gfxinfo: falta la línea «Total frames rendered»");
  const lentos = /^\s*Janky frames:\s*(\d+)/m.exec(salida);
  if (!lentos) throw new Error("gfxinfo: falta la línea «Janky frames»");
  const t = Number(total[1]);
  const l = Number(lentos[1]);
  return { total: t, lentos: l, porcentaje: t === 0 ? 0 : redondear((l / t) * 100) };
}

/** «TotalTime» de `am start -W`, en ms. Lanza si no está. */
export function leerArranque(salida: string): number {
  const m = /^\s*TotalTime:\s*(\d+)/m.exec(salida);
  if (!m) throw new Error("am start: falta la línea «TotalTime»");
  return Number(m[1]);
}

export interface Consulta {
  desc?: string | RegExp;
  texto?: string;
}

export interface Punto {
  x: number;
  y: number;
}

function desescapar(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

function atributo(nodo: string, nombre: string): string {
  const m = new RegExp(`[ \t]${nombre}="([^"]*)"`).exec(nodo);
  return m?.[1] !== undefined ? desescapar(m[1]) : "";
}

function coincide(valor: string, q: string | RegExp): boolean {
  return typeof q === "string" ? valor === q : q.test(valor);
}

/** Centros de todos los nodos de un `uiautomator dump` que cumplen la consulta, en orden. */
export function buscarNodos(xml: string, q: Consulta): Punto[] {
  if (q.desc === undefined && q.texto === undefined) return [];
  const encontrados: Punto[] = [];
  for (const m of xml.matchAll(/<node\s[^>]*>/g)) {
    const nodo = m[0];
    if (q.desc !== undefined && !coincide(atributo(nodo, "content-desc"), q.desc)) continue;
    if (q.texto !== undefined && atributo(nodo, "text") !== q.texto) continue;
    const b = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(atributo(nodo, "bounds"));
    if (!b) continue;
    const [x1, y1, x2, y2] = [b[1], b[2], b[3], b[4]].map(Number) as [
      number,
      number,
      number,
      number,
    ];
    encontrados.push({ x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) });
  }
  return encontrados;
}

/** Centro del primer nodo que cumple la consulta, o null. */
export function buscarNodo(xml: string, q: Consulta): Punto | null {
  return buscarNodos(xml, q)[0] ?? null;
}
