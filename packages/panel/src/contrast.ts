/**
 * Contraste WCAG componiendo texto, cristal y escena (encargo 002, H9). Puro: sin DOM.
 * La escena se muestrea en sus puntos más extremos fuera de la zona fuerte de la luz jade, que
 * queda por encima de la cabecera (diseno.md, «Contraste»).
 */
import { type Mode, TOKENS } from "./tokens";

/** Un color en sRGB de 0 a 255, con su opacidad de 0 a 1. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

/** Lee `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` y `rgba()`. `null` si no lo entiende. */
export function parseColor(input: string): Rgba | null {
  const s = input.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s)?.[1];
  if (hex !== undefined) {
    const h = hex.length === 3 ? [...hex].map((ch) => ch + ch).join("") : hex;
    const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(s)?.[1];
  if (fn === undefined) return null;
  const [r, g, b, a = "1"] = fn.split(/[\s,/]+/).filter(Boolean);
  if (r === undefined || g === undefined || b === undefined) return null;
  const c = { r: Number(r), g: Number(g), b: Number(b), a: Number(a) };
  return [c.r, c.g, c.b, c.a].every(Number.isFinite) ? c : null;
}

const must = (s: string): Rgba => {
  const c = parseColor(s);
  if (!c) throw new Error(`Color que no entiendo: ${s}`);
  return c;
};

/** Pinta `top` encima de `bottom` (mezcla «normal» en sRGB, como el navegador). */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a + bottom.a * (1 - top.a);
  if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const mix = (t: number, b: number) => (t * top.a + b * bottom.a * (1 - top.a)) / a;
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a };
}

const luminance = (c: Rgba) => {
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
};

/** Contraste WCAG de un texto (con su opacidad) sobre un fondo: de 1 a 21. */
export function contrast(text: Rgba, background: Rgba): number {
  const bg = background.a < 1 ? over(background, WHITE) : background;
  const fg = over(text, bg);
  const hi = Math.max(luminance(fg), luminance(bg));
  const lo = Math.min(luminance(fg), luminance(bg));
  return (hi + 0.05) / (lo + 0.05);
}

const withAlpha = (c: Rgba, k: number): Rgba => ({ ...c, a: c.a * k });

/**
 * Puntos de la escena donde puede caer un texto: la base sola, el centro de la luz canela, el de
 * la luz honda y el borde de la zona fuerte de la luz jade (donde su brillo baja a la mitad). Más
 * adentro de la jade no se pone texto. La canela y la jade no se cruzan: `cristal.css` pone la jade
 * arriba a la izquierda, por encima de la cabecera, y la canela a la derecha y más abajo.
 */
export function sceneSamples(mode: Mode): Rgba[] {
  const t = TOKENS[mode];
  const base = must(t.base);
  const jade = must(t.jadeLight);
  const cinnamon = must(t.cinnamonLight);
  return [
    base,
    over(cinnamon, base),
    over(must(t.deepLight), base),
    over(withAlpha(jade, 0.5), base),
  ];
}

/**
 * Sobre qué va el texto: la escena sin más, el cristal, el cristal con su halo jade o canela en el
 * punto más fuerte (013) o el cristal oscuro. El desenfoque mezcla puntos de la escena, así que el
 * peor punto sin desenfocar sigue siendo el peor con él.
 */
export type Surface = "scene" | "glass" | "glassHalo" | "glassHaloToday" | "glassDark";

function layersOf(mode: Mode, surface: Surface): readonly string[] {
  const t = TOKENS[mode];
  switch (surface) {
    case "scene":
      return [];
    case "glass":
      return t.glassFill;
    case "glassHalo":
      return t.haloFill.map((f) => `${f}|${t.halo}`);
    case "glassHaloToday":
      return t.haloFill.map((f) => `${f}|${t.haloToday}`);
    case "glassDark":
      return t.glassDark;
  }
}

/** El peor contraste de un texto sobre una superficie, en todos los puntos de la escena. */
export function worstContrast(mode: Mode, ink: string, surface: Surface): number {
  const layers = layersOf(mode, surface);
  // Una capa puede ser varias pintadas una encima de otra («relleno|halo»).
  const paint = (stack: string, scene: Rgba) =>
    stack.split("|").reduce((bg, l) => over(must(l), bg), scene);
  const backgrounds = sceneSamples(mode).flatMap((scene) =>
    layers.length === 0 ? [scene] : layers.map((l) => paint(l, scene)),
  );
  return Math.min(...backgrounds.map((bg) => contrast(must(ink), bg)));
}
