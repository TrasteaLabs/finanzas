import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CURVAS, fadeThrough, PESOS, TIPO } from "@finanzas/panel";
import { describe, expect, it } from "vitest";

// Encargo 002, P8 (H14): la letra y el movimiento de la web siguen a Cristal 1.2 (D23).

const leer = (f: string) => readFileSync(resolve(import.meta.dirname, "..", f), "utf8");
const m3 = leer("theme/m3.css");
const hojas = { "cristal.css": leer("theme/cristal.css"), "styles.css": leer("styles.css") };
// El @font-face declara el rango de pesos de la variable (100 900): no es un uso.
const sinFuente = (css: string) => css.replace(/@font-face\s*\{[^}]*\}/g, "");

const variable = (css: string, nombre: string) =>
  new RegExp(String.raw`${nombre}:\s*([^;]+);`).exec(css)?.[1]?.trim();

describe("m3.css", () => {
  it("lleva los 15 roles de TIPO: tamaño, línea y peso", () => {
    const roles = Object.entries(TIPO);
    expect(roles).toHaveLength(15);
    for (const [rol, t] of roles) {
      expect(variable(m3, `--t-${rol}`), rol).toBe(`${t.size}px`);
      expect(variable(m3, `--l-${rol}`), rol).toBe(`${t.line}px`);
      expect(variable(m3, `--w-${rol}`), rol).toBe(String(t.weight));
    }
  });

  it("lleva las curvas de CURVAS", () => {
    const bezier = (c: readonly number[]) => `cubic-bezier(${c.join(", ")})`;
    expect(variable(m3, "--curva-estandar")).toBe(bezier(CURVAS.estandar));
    expect(variable(m3, "--curva-entrada")).toBe(bezier(CURVAS.entrada));
    expect(variable(m3, "--ease-out")).toBe(bezier(CURVAS.salida));
    expect(variable(m3, "--ease-hoja")).toBe(bezier(CURVAS.hoja));
    expect(variable(m3, "--s-display")).toBe("-0.02em");
  });
});

describe.each(Object.entries(hojas))("%s", (_nombre, hoja) => {
  const css = sinFuente(hoja);

  it("todo font-size es una variable --t-* o va en em", () => {
    const tamanos = [...css.matchAll(/(?<![-\w])font-size:\s*([^;}]+)/g)].map((m) => m[1]?.trim());
    expect(tamanos.length).toBeGreaterThan(0);
    for (const t of tamanos) expect(t, `font-size: ${t}`).toMatch(/^(var\(--t-\w+\)|[\d.]+em)$/);
  });

  it("todo peso es una variable --w-* o uno de PESOS", () => {
    const pesos = [...css.matchAll(/(?<![-\w])font-weight:\s*([^;}]+)/g)].map((m) => m[1]?.trim());
    expect(pesos.length).toBeGreaterThan(0);
    for (const p of pesos) {
      const ok = /^var\(--w-\w+\)$/.test(p ?? "") || PESOS.some((x) => String(x) === p);
      expect(ok, `font-weight: ${p}`).toBe(true);
    }
  });

  it("letter-spacing: 0, o el de los display (D27)", () => {
    for (const m of css.matchAll(/letter-spacing:\s*([^;}]+)/g))
      expect(m[1]?.trim(), "letter-spacing").toMatch(/^(0(em|px)?|var\(--s-display\))$/);
  });

  it("todo lo que va en un display lleva −0,02 em (D27)", () => {
    const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const reglas = [...sinComentarios.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
      sel: (m[1] ?? "").trim(),
      cuerpo: m[2] ?? "",
    }));
    const lleva = (c: string) => /letter-spacing:\s*var\(--s-display\)/.test(c);
    let vistas = 0;
    for (const { sel, cuerpo } of reglas) {
      if (!/font-size:\s*var\(--t-display/.test(cuerpo)) continue;
      vistas += 1;
      // `.cifra.displayMedium` o `.mes-v.grande` son la misma pieza que `.cifra` o `.mes-v`.
      const base = /^\.[\w-]+/.exec(sel)?.[0];
      if (base !== sel && reglas.some((r) => r.sel === base && lleva(r.cuerpo))) continue;
      expect(lleva(cuerpo), sel).toBe(true);
    }
    if (hoja === hojas["cristal.css"]) expect(vistas).toBeGreaterThan(3);
  });

  it("no queda la curva de la casa", () => {
    expect(css).not.toContain("--casa");
    expect(css).not.toContain("cubic-bezier(0.32");
  });
});

describe("el fade through de .vista", () => {
  const css = hojas["cristal.css"];
  const nombre = /\.vista\s*\{[^}]*animation:\s*([\w-]+)/.exec(css)?.[1] ?? "";
  const bloque =
    new RegExp(String.raw`@keyframes ${nombre}\s*\{([\s\S]*?\n\})`).exec(css)?.[1] ?? "";

  it(".vista usa unos @keyframes propios", () => {
    expect(nombre).toBeTruthy();
    expect(nombre).not.toBe("funde");
    expect(bloque).not.toBe("");
  });

  it("coinciden con fadeThrough en 0, 0,35 y 1", () => {
    const paso = (p: string) => {
      const b = new RegExp(String.raw`(?:^|\s)${p}%\s*\{([^}]*)\}`).exec(bloque)?.[1] ?? "";
      return {
        opacity: Number(/opacity:\s*([\d.]+)/.exec(b)?.[1]),
        escala: Number(/scale\(([\d.]+)\)/.exec(b)?.[1]),
      };
    };
    for (const [p, u] of [
      ["0", 0],
      ["35", 0.35],
      ["100", 1],
    ] as const) {
      const f = fadeThrough(u);
      expect(paso(p).opacity, `opacidad al ${p} %`).toBeCloseTo(f.entra, 3);
      expect(paso(p).escala, `escala al ${p} %`).toBeCloseTo(f.escala, 3);
    }
  });

  it("dura 300 ms y la que entra, del 35 % al 100 %, va con la curva estándar", () => {
    const vista = /\.vista\s*\{[^}]*animation:\s*([^;]+);/.exec(css)?.[1] ?? "";
    expect(vista).toContain("0.3s");
    expect(
      /(?:^|\s)35%\s*\{[^}]*animation-timing-function:\s*var\(--curva-estandar\)/.test(bloque),
    ).toBe(true);
  });
});
