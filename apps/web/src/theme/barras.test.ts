import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Encargo 005, P8 (H5, H6): el desenfoque solo vive en la tira de arriba de la ventana estrecha, la
// escena no se anima y ninguna sombra de fuera pasa de 8 px de difuminado.

const leer = (nombre: string) => readFileSync(resolve(import.meta.dirname, "..", nombre), "utf8");
const cristal = leer("theme/cristal.css");
const styles = leer("styles.css");
const tokens = leer("theme/tokens.css");

/** Las reglas `selector { … }` de un CSS sin anidar (las de `@media` se aplanan). */
function reglas(css: string): { selector: string; cuerpo: string }[] {
  const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...sinComentarios.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: (m[1] ?? "").trim(),
    cuerpo: m[2] ?? "",
  }));
}

describe("desenfoque", () => {
  // 013: desenfocan la tira de arriba de la ventana estrecha y las tarjetas quietas (`.cristal`).
  // 016: las tarjetas quietas son un recurso elegido por la app (Cristal §6), apuntado en DESIGN.md;
  // no se permite en ningún otro sitio.
  it("DESIGN.md apunta el desenfoque de las tarjetas quietas como recurso de la app", () => {
    const design = readFileSync(resolve(import.meta.dirname, "../../../../DESIGN.md"), "utf8");
    expect(design).toMatch(/tarjetas quietas[^\n]*§6/i);
  });

  it("solo hay backdrop-filter en la tira estrecha (.rail) y en el cristal de las tarjetas", () => {
    for (const [nombre, css] of [
      ["cristal.css", cristal],
      ["styles.css", styles],
      ["tokens.css", tokens],
    ] as const) {
      const con = reglas(css).filter((r) => desenfoca(r.cuerpo));
      for (const r of con)
        expect([".rail", ".cristal"], `${nombre}: ${r.selector}`).toContain(r.selector);
    }
    const tira = reglas(cristal).filter((r) => desenfoca(r.cuerpo));
    expect(tira.map((r) => r.selector).sort()).toEqual([".cristal", ".rail"]);
    // Y la del raíl está dentro de la ventana estrecha.
    const estrecha = cristal.slice(cristal.indexOf("@media (max-width: 760px)"));
    expect(
      estrecha.slice(0, estrecha.indexOf("/* ---------- Piezas")).includes("backdrop-filter"),
    ).toBe(true);
  });

  it("lo que se mueve (hoja y aviso flotante) no lleva el cristal que desenfoca", () => {
    for (const f of ["cristal/Hoja.tsx", "cristal/Aviso.tsx"]) {
      const clases = [...leer(f).matchAll(/className=(?:"([^"]*)"|\{([^}]*)\})/g)]
        .flatMap((m) => (m[1] ?? m[2] ?? "").split(/[^\w-]+/))
        .filter(Boolean);
      expect(clases.length, f).toBeGreaterThan(0);
      expect(clases, f).not.toContain("cristal");
    }
  });

  it("el cristal oscuro es opaco", () => {
    const osc = reglas(cristal).find((r) => r.selector === ".cristal-osc");
    expect(osc?.cuerpo).toBeDefined();
    expect(osc?.cuerpo).toMatch(/background:\s*#0f2520/i);
  });
});

/** ¿La regla desenfoca? (`backdrop-filter: none` es justo lo contrario). */
const desenfoca = (cuerpo: string) => /(?:^|[;\s])backdrop-filter:(?!\s*none\b)/.test(cuerpo);

/** Los bloques `@media (…) { … }` con su condición y su contenido (un nivel de anidado). */
function medias(css: string): { cond: string; dentro: string }[] {
  const limpio = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...limpio.matchAll(/@media([^{]+)\{((?:[^{}]*\{[^{}]*\})*\s*)\}/g)].map((m) => ({
    cond: (m[1] ?? "").trim(),
    dentro: m[2] ?? "",
  }));
}

describe("preferencias del sistema (012, Cristal 1.4 §10)", () => {
  const todas = [
    ["cristal.css", cristal],
    ["styles.css", styles],
    ["tokens.css", tokens],
  ] as const;

  it("todo backdrop-filter tiene su versión opaca con «reducir transparencia»", () => {
    const opacas = todas.flatMap(([, css]) =>
      medias(css)
        .filter((m) => /prefers-reduced-transparency:\s*reduce/.test(m.cond))
        .flatMap((m) => reglas(m.dentro)),
    );
    expect(opacas.length).toBeGreaterThan(0);
    for (const [nombre, css] of todas) {
      for (const r of reglas(css).filter((x) => desenfoca(x.cuerpo))) {
        const opaca = opacas.find((o) => o.selector === r.selector);
        expect(opaca, `${nombre}: ${r.selector} sin versión opaca`).toBeDefined();
        expect(opaca?.cuerpo).toMatch(/(?:^|[;\s])backdrop-filter:\s*none/);
        expect(opaca?.cuerpo).toMatch(/background:\s*var\(--opaque\)/);
      }
    }
  });

  it("todo backdrop-filter pasa a opaco con borde marcado con «más contraste» (D27)", () => {
    const marcadas = todas.flatMap(([, css]) =>
      medias(css)
        .filter((m) => /prefers-contrast:\s*more/.test(m.cond))
        .flatMap((m) => reglas(m.dentro)),
    );
    expect(marcadas.length).toBeGreaterThan(0);
    for (const [nombre, css] of todas) {
      for (const r of reglas(css).filter((x) => desenfoca(x.cuerpo))) {
        const m = marcadas.find((o) => o.selector === r.selector);
        expect(m, `${nombre}: ${r.selector} sin versión de más contraste`).toBeDefined();
        expect(m?.cuerpo).toMatch(/(?:^|[;\s])backdrop-filter:\s*none/);
        expect(m?.cuerpo).toMatch(/background:\s*var\(--opaque\)/);
        expect(m?.cuerpo).toMatch(/border(?:-bottom)?-color:\s*var\(--ink-3\)/);
      }
    }
  });

  it("existe la regla de «quitar animaciones»", () => {
    const quieta = medias(cristal).find((m) => /prefers-reduced-motion:\s*reduce/.test(m.cond));
    expect(quieta?.dentro).toMatch(/animation-duration:\s*0\.15s/);
  });

  it("la prueba caza un desenfoque sin versión opaca", () => {
    const suelto = ".x { backdrop-filter: blur(4px); }";
    expect(reglas(suelto).filter((r) => desenfoca(r.cuerpo))).toHaveLength(1);
    expect(desenfoca("backdrop-filter: none;")).toBe(false);
    expect(
      medias("@media (prefers-reduced-transparency: reduce) { .x { backdrop-filter: none; } }"),
    ).toHaveLength(1);
  });
});

describe("escena quieta", () => {
  it("ninguna luz de .escena tiene animation y no queda @keyframes templa", () => {
    for (const r of reglas(cristal).filter((x) => x.selector.startsWith(".escena")))
      expect(r.cuerpo, r.selector).not.toMatch(/animation/);
    expect(cristal).not.toContain("@keyframes templa");
    expect(cristal).not.toMatch(/animation:[^;]*templa/);
  });
});

describe("sombras", () => {
  it("ningún box-shadow que no sea inset difumina más de 8 px", () => {
    for (const [nombre, css] of [
      ["cristal.css", cristal],
      ["styles.css", styles],
      ["tokens.css", tokens],
    ] as const) {
      const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
      const valores = [
        ...sinComentarios.matchAll(/(?:box-shadow|--glass-shadow)\s*:([^;]+);/g),
      ].map((m) => m[1] ?? "");
      for (const valor of valores) {
        // Una sombra por tramo, separadas por comas de nivel 0 (los rgba() llevan comas dentro).
        const sombras = valor.split(/,(?![^(]*\))/).map((s) => s.trim());
        for (const s of sombras) {
          if (/^inset\b/.test(s) || s === "none" || /^var\(/.test(s)) continue;
          const px = s
            .replace(/rgba?\([^)]*\)/g, "")
            .match(/-?\d+(?:\.\d+)?(?:px)?/g)
            ?.map(Number.parseFloat);
          // x, y, difuminado (el tercero), extensión.
          const difuminado = px?.[2] ?? 0;
          expect(difuminado, `${nombre}: ${s}`).toBeLessThanOrEqual(8);
        }
      }
    }
  });
});
