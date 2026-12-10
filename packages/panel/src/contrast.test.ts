import { describe, expect, it } from "vitest";
import {
  contrast,
  type Mode,
  over,
  parseColor,
  sceneSamples,
  TOKENS,
  worstContrast,
} from "./index";

const c = (s: string) => {
  const v = parseColor(s);
  if (!v) throw new Error(`color: ${s}`);
  return v;
};

describe("parseColor y over", () => {
  it("lee #rgb, #rrggbb, #rrggbbaa, rgb() y rgba()", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#0A1F1A")).toEqual({ r: 10, g: 31, b: 26, a: 1 });
    expect(parseColor("#00000080")?.a).toBeCloseTo(0.5, 2);
    expect(parseColor("rgb(1, 2, 3)")).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(parseColor("rgba(255,255,255,.5)")).toEqual({ r: 255, g: 255, b: 255, a: 0.5 });
  });

  it("un color que no entiende en el cálculo es un fallo, no un contraste inventado", () => {
    expect(() => worstContrast("dark", "azul", "glass")).toThrow("azul");
  });

  it("no entiende otra cosa", () => {
    expect(parseColor("azul")).toBeNull();
    expect(parseColor("rgb(1,2)")).toBeNull();
    expect(parseColor("rgb(a,b,c)")).toBeNull();
  });

  it("pinta un color encima de otro como el navegador", () => {
    expect(over(c("rgba(255,255,255,.5)"), c("#000"))).toEqual({
      r: 127.5,
      g: 127.5,
      b: 127.5,
      a: 1,
    });
    expect(over(c("rgba(0,0,0,0)"), c("rgba(0,0,0,0)"))).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });

  it("contraste WCAG: blanco sobre negro 21, y un fondo transparente se pone sobre blanco", () => {
    expect(contrast(c("#fff"), c("#000"))).toBeCloseTo(21, 5);
    expect(contrast(c("#000"), c("rgba(0,0,0,0)"))).toBeCloseTo(21, 5);
    expect(contrast(c("#777"), c("#777"))).toBeCloseTo(1, 5);
  });
});

describe("contraste de Cristal (H9)", () => {
  const modes: Mode[] = ["dark", "light"];

  it.each(modes)(
    "%s: la escena tiene puntos de muestra fuera de la zona fuerte de la luz jade",
    (mode) => {
      const samples = sceneSamples(mode);
      expect(samples.length).toBeGreaterThanOrEqual(4);
      for (const s of samples) expect(s.a).toBe(1);
    },
  );

  it.each(modes)(
    "%s: todo el texto pasa de 4,5:1 sobre el cristal, en cualquier punto de la escena",
    (mode) => {
      const t = TOKENS[mode];
      for (const ink of [t.ink, t.ink2, t.ink3, t.jade]) {
        expect(worstContrast(mode, ink, "glass")).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it.each(modes)(
    "%s: el texto sobre el cristal con su halo (jade o canela) en el punto más fuerte (013)",
    (mode) => {
      const t = TOKENS[mode];
      for (const surface of ["glassHalo", "glassHaloToday"] as const) {
        for (const ink of [t.ink, t.ink2, t.ink3, t.jade]) {
          expect(worstContrast(mode, ink, surface), `${surface} ${ink}`).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }
    },
  );

  it("el halo cuenta: pintarlo baja el contraste frente a su relleno solo", () => {
    // Si el cálculo no pintase el halo, los dos números serían iguales.
    for (const mode of modes) {
      const t = TOKENS[mode];
      const sinHalo = Math.min(
        ...sceneSamples(mode).flatMap((s) =>
          t.haloFill.map((f) => contrast(c(t.ink3), over(c(f), s))),
        ),
      );
      expect(worstContrast(mode, t.ink3, "glassHalo")).toBeLessThan(sinHalo);
    }
  });

  it.each(modes)("%s: el texto que va sobre la escena, sin cristal, también", (mode) => {
    const t = TOKENS[mode];
    for (const ink of [t.ink, t.ink2, t.ink3]) {
      expect(worstContrast(mode, ink, "scene")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(modes)("%s: el texto blanco del cristal oscuro (hojas y avisos) también", (mode) => {
    const d = TOKENS.dark;
    for (const ink of [d.ink, d.ink2, d.ink3, d.jade]) {
      expect(worstContrast(mode, ink, "glassDark")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("el aviso amarillo y la píldora principal", () => {
    const d = TOKENS.dark;
    const l = TOKENS.light;
    expect(contrast(c(d.warningInk), c(d.warning))).toBeGreaterThanOrEqual(10);
    expect(contrast(c(d.primaryInk), c(d.primary))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c(l.primaryInk), c(l.primary))).toBeGreaterThanOrEqual(4.5);
  });

  it("el cristal opaco (para cuando no hay desenfoque) también", () => {
    for (const mode of modes) {
      const t = TOKENS[mode];
      for (const ink of [t.ink, t.ink2, t.ink3, t.jade])
        expect(contrast(c(ink), c(t.opaque))).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("contraste sobre el fondo real de las hojas (012)", () => {
  // `OSCURO_OPACO` del móvil y `.cristal-osc` de la web: dentro van las tintas del tema oscuro.
  const HOJA = "#0f2520";
  it.each(["ink", "ink2", "ink3", "jade"] as const)("%s ≥ 4,5:1 sobre #0f2520", (tinta) => {
    expect(contrast(c(TOKENS.dark[tinta]), c(HOJA))).toBeGreaterThanOrEqual(4.5);
  });
});
