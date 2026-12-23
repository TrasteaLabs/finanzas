import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Encargo 012 (Cristal 1.4, §5 y §10): en la web, todo lo que se pulsa mide 40 px de alto como
// mínimo, o conserva su aspecto y un pseudo-elemento transparente amplía la zona hasta 40.

const leer = (nombre: string) => readFileSync(resolve(import.meta.dirname, "..", nombre), "utf8");
const css = leer("theme/cristal.css") + leer("styles.css") + leer("theme/m3.css");

/** Las reglas `selector { … }` (las de `@media` se aplanan). */
function reglas(texto: string): { selectores: string[]; cuerpo: string }[] {
  const limpio = texto.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...limpio.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    // Comas de primer nivel: las de `:where(…)` no separan selectores.
    selectores: (m[1] ?? "").split(/,(?![^(]*\))/).map((s) => s.trim()),
    cuerpo: m[2] ?? "",
  }));
}
const REGLAS = reglas(css);

/** El último valor en px de `prop` para `selector` (gana el último, como en la cascada). */
function px(selector: string, prop: string): number | undefined {
  let valor: number | undefined;
  for (const r of REGLAS.filter((x) => x.selectores.includes(selector))) {
    const m = new RegExp(String.raw`(?:^|[;\s])${prop}:\s*(-?\d+)px`).exec(r.cuerpo);
    if (m) valor = Number(m[1]);
  }
  return valor;
}

/** Lo que el pseudo-elemento `::after` añade arriba y abajo (de `inset: -Npx 0`). */
function zonaExtra(selector: string): number {
  const r = REGLAS.find((x) => x.selectores.includes(`${selector}::after`));
  const m = r && /inset:\s*-(\d+)px\s+0/.exec(r.cuerpo);
  if (!r || !m || !/position:\s*absolute/.test(r.cuerpo)) return 0;
  const relativo = REGLAS.some(
    (x) => x.selectores.includes(selector) && /position:\s*relative/.test(x.cuerpo),
  );
  return relativo ? 2 * Number(m[1]) : 0;
}

const alto = (selector: string) =>
  (px(selector, "height") ?? px(selector, "min-height") ?? 0) + zonaExtra(selector);

describe("zona pulsable ≥ 40 px (Cristal 1.4)", () => {
  it.each([
    ".pildora",
    ".pildora.mini",
    "button:where(:not(.pildora, .item, .grupo, .redondo, .t))",
    ".fila-cat",
    ".decision-abrir",
    ".otra-cosa > summary",
    ".hm-bloque summary",
    ".mas-filtros > summary",
    'input[type="color"]',
    ".picker-op",
    ".picker-abrir",
    "button.enlace",
    ".toast button",
    ".redondo",
    ".ojo",
    ".rail .item",
    ".chip-mes",
  ])("%s", (selector) => {
    expect(alto(selector)).toBeGreaterThanOrEqual(40);
  });

  it("el color de muestra también mide 40 de ancho", () => {
    expect(px('input[type="color"]', "width")).toBeGreaterThanOrEqual(40);
  });

  it("todas las variables de tamaño de letra que se usan existen en m3.css", () => {
    const m3 = leer("theme/m3.css");
    const usadas = new Set([...css.matchAll(/var\((--t-[A-Za-z]+)\)/g)].map((m) => m[1]));
    for (const v of usadas) expect(m3, v).toContain(`${v}:`);
  });
});
