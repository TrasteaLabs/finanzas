import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Encargo 005, P7 (H4): sin luz de contacto; al pasar el ratón y al pulsar cambia el fondo con la
// capa de estado de M3 (8 % y 10 % del color del texto), sin transición. Desde Cristal 1.6 (D27,
// encargo 016), lo que se pulsa además se hunde a 0,97: en la web ya no está prohibido.

const leer = (f: string) => readFileSync(resolve(import.meta.dirname, "..", f), "utf8");
const cristal = leer("theme/cristal.css");
const tokens = leer("theme/tokens.css");
const styles = leer("styles.css");
const todo = { "cristal.css": cristal, "tokens.css": tokens, "styles.css": styles };

/** El cuerpo de la primera regla cuyo selector es exactamente `selector`. */
function regla(css: string, selector: string): string | undefined {
  const esc = selector.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&");
  return new RegExp(String.raw`(?:^|[}/])\s*${esc}\s*\{([^}]*)\}`).exec(css)?.[1];
}

/** Todo el código de la web (sin tests): para buscar la luz de contacto también en el JS. */
function codigo(dir: string): [string, string][] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e): [string, string][] => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return codigo(p);
    if (!/\.(tsx?|css)$/.test(e.name) || /\.test\.tsx?$/.test(e.name)) return [];
    return [[p, readFileSync(p, "utf8")]];
  });
}

describe("lo prohibido (Cristal §14.3)", () => {
  it("no hay luz de contacto: nada pinta donde está el puntero", () => {
    const luz =
      /\.t::after|\.hov\b|\.lit\b|--touch|--mx\b|--my\b|setProperty\(\s*["']--(?:x|y|mx|my|luz)/;
    for (const [nombre, css] of Object.entries(todo)) expect(css, nombre).not.toMatch(luz);
    for (const [f, src] of codigo(resolve(import.meta.dirname, "..")))
      expect(src, f).not.toMatch(luz);
  });

  it("la prueba caza la luz de contacto", () => {
    const luz =
      /\.t::after|\.hov\b|\.lit\b|--touch|--mx\b|--my\b|setProperty\(\s*["']--(?:x|y|mx|my|luz)/;
    expect('el.style.setProperty("--mx", x)').toMatch(luz);
    expect(".t::after { background: radial-gradient(…) }").toMatch(luz);
  });
});

describe("pulsar (Cristal 1.6, D27)", () => {
  const sin = cristal.replace(/\/\*[\s\S]*?\*\//g, "");
  const PIEZAS = ":is(.t, button, a[href], summary)";

  it("lo que se pulsa se hunde a 0,97 en 160 ms con --ease-out", () => {
    expect(sin).toContain(
      `${PIEZAS}:not(.cristal) {\n  transition: transform 160ms var(--ease-out);`,
    );
    expect(sin).toContain(`${PIEZAS}:not(.cristal, :disabled):active {\n  transform: scale(0.97);`);
  });

  it("con «quitar animaciones» no se hunde", () => {
    expect(sin).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*:is\(\.t, button, a\[href\], summary\):not\(\.cristal, :disabled\):active \{\s*transform: none;/,
    );
  });

  it("todo :hover va dentro de @media (hover: hover)", () => {
    for (const [nombre, css] of Object.entries(todo)) {
      const limpio = css.replace(/\/\*[\s\S]*?\*\//g, "");
      // Se quitan los bloques @media (hover: hover) { … } y no debe quedar ningún :hover.
      const fuera = limpio.replace(/@media \(hover: hover\)\s*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "");
      expect(fuera, nombre).not.toMatch(/:hover/);
    }
  });
});

describe("capa de estado", () => {
  it(".t no anima el color de fondo", () => {
    const t = regla(cristal, ".t") ?? "";
    expect(t).not.toBe("");
    expect(t).not.toMatch(/transition/);
  });

  it("el estado de reposo es 0 %, :hover 8 % y :active 10 % del color del texto", () => {
    const t = regla(cristal, ".t.t") ?? "";
    expect(t).toContain("--estado: 0%");
    expect(t).toMatch(/color-mix\(in srgb, currentColor var\(--estado\), transparent\)/);
    expect(cristal).toMatch(/@media \(hover: hover\)\s*\{\s*\.t\.t:hover\s*\{\s*--estado: 8%;/);
    expect(regla(cristal, ".t.t:active")).toContain("--estado: 10%");
  });

  it("los botones sueltos de styles.css usan la misma capa, sin hundido ni transición", () => {
    expect(styles).toContain("var(--estado)");
    expect(styles).toMatch(/:hover[^{]*\{[^}]*--estado: 8%/);
    expect(styles).toMatch(/:active[^{]*\{[^}]*--estado: 10%/);
    expect(styles).not.toMatch(/button:where[^{]*\{[^}]*transition/);
  });
});
