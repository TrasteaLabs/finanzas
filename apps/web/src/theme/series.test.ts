import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseColor, SERIES, type SeriesPalette } from "@finanzas/panel";
import { describe, expect, it } from "vitest";

/**
 * Los colores de la gráfica anual (014) viven en `@finanzas/panel` (`SERIES`, que lee el móvil);
 * la web los copia en `cristal.css`. Este test comprueba que son los mismos en claro y en oscuro.
 */
const css = readFileSync(resolve(import.meta.dirname, "cristal.css"), "utf8");

const norm = (v: string) => {
  const c = parseColor(v.trim());
  return c ? `${c.r},${c.g},${c.b},${Math.round(c.a * 1000) / 1000}` : v.trim();
};

/** Las variables `--serie-*` del primer bloque que las define a partir de `desde`. */
function bloque(desde: number): Record<string, string> {
  const out: Record<string, string> = {};
  const inicio = css.indexOf("--serie-0:", desde);
  const fin = css.indexOf("}", inicio);
  for (const m of css.slice(inicio, fin).matchAll(/(--serie-[a-z0-9]+):\s*([^;]+);/g)) {
    out[m[1] as string] = norm(m[2] as string);
  }
  return out;
}

const esperado = (p: SeriesPalette) => ({
  ...Object.fromEntries(p.slots.map((c, i) => [`--serie-${i}`, norm(c)])),
  "--serie-otras": norm(p.other),
  "--serie-sin": norm(p.none),
});

describe("colores de la gráfica en cristal.css", () => {
  it("claro (fuera del bloque oscuro) y oscuro son los de SERIES", () => {
    const claro = bloque(0);
    const oscuro = bloque(css.indexOf("--serie-0:") + 1);
    expect(claro).toEqual(esperado(SERIES.light));
    expect(oscuro).toEqual(esperado(SERIES.dark));
  });
});
