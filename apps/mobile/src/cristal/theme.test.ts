import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { maxEscala, PESOS, type RolTipo, TIPO, TOKENS } from "@finanzas/panel";
import { describe, expect, it } from "vitest";
import * as tematico from "./theme";
import {
  BARRA_ALTO,
  campo,
  FONT_WEIGHTS,
  fontFamily,
  MODES,
  PILDORA_NAV,
  tema,
  texto,
} from "./theme";

const mobile = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** Qué rol de M3 (y qué peso, si no es el del rol) lleva cada estilo (plan.md, «Letra»). */
const ROLES: Record<keyof ReturnType<typeof texto>, [RolTipo, number?]> = {
  cifra: ["displayLarge"],
  pantalla: ["headlineMedium"],
  titulo: ["titleMedium"],
  cuerpo: ["bodyLarge"],
  fuerte: ["bodyLarge", 500],
  boton: ["labelLarge"],
  sub: ["bodyMedium"],
  pie: ["bodySmall"],
  etiqueta: ["labelMedium"],
  tituloHoja: ["titleLarge"],
  frase: ["titleLarge", 400],
  insignia: ["labelSmall"],
};

describe("tema de Cristal en el móvil", () => {
  it.each(MODES)("usa los tokens de @finanzas/panel en %s", (mode) => {
    const t = tema(mode);
    expect(t.mode).toBe(mode);
    expect(t.c).toBe(TOKENS[mode]);
  });

  it("claro y oscuro son temas distintos, con la barra de pestañas oscura en los dos", () => {
    expect(tema("light").c.base).not.toBe(tema("dark").c.base);
    expect(tema("light").c.glassDark).toEqual(tema("dark").c.glassDark);
    expect(tema("dark").statusBar).toBe("light");
    expect(tema("light").statusBar).toBe("dark");
  });

  it("los pesos de la letra son los de PESOS (D23)", () => {
    expect([...FONT_WEIGHTS]).toEqual([...PESOS]);
    expect([...FONT_WEIGHTS]).toEqual([300, 400, 500, 600, 700]);
  });

  it("app.json lista justo esos ficheros, y existen", () => {
    const app = JSON.parse(readFileSync(join(mobile, "app.json"), "utf8")) as {
      expo: { plugins: unknown[] };
    };
    const plugin = app.expo.plugins.find(
      (p): p is [string, { fonts: string[] }] => Array.isArray(p) && p[0] === "expo-font",
    );
    expect(plugin?.[1].fonts).toEqual(
      FONT_WEIGHTS.map((w) => `./assets/fonts/${fontFamily(w)}.ttf`),
    );
    for (const f of plugin?.[1].fonts ?? []) expect(existsSync(join(mobile, f)), f).toBe(true);
  });

  it("en assets/fonts no sobra ninguna instancia", () => {
    const sobran = ["250", "450", "510", "590"].filter((w) =>
      existsSync(join(mobile, `assets/fonts/GoogleSansFlex-${w}.ttf`)),
    );
    expect(sobran).toEqual([]);
  });

  it("la licencia de la letra va con ella", () => {
    expect(existsSync(join(mobile, "assets/fonts/google-sans-flex.LICENSE.txt"))).toBe(true);
  });

  it.each(MODES)(
    "cada estilo de texto es un rol de TIPO, con peso de PESOS, espaciado 0 y su tope de escala (%s)",
    (mode) => {
      const t = tema(mode);
      const estilos = texto(t);
      expect(Object.keys(estilos).sort()).toEqual(Object.keys(ROLES).sort());
      for (const [name, [rol, peso]] of Object.entries(ROLES)) {
        const style = estilos[name as keyof typeof estilos];
        const r = TIPO[rol];
        expect(style.fontSize, name).toBe(r.size);
        expect(style.lineHeight, name).toBe(r.line);
        expect(style.fontFamily, name).toBe(fontFamily((peso ?? r.weight) as never));
        expect(PESOS as readonly number[], name).toContain(peso ?? r.weight);
        expect(style.letterSpacing, name).toBe(0);
        expect(style.maxFontSizeMultiplier, name).toBe(maxEscala(r.size));
        expect([t.c.ink, t.c.ink2, t.c.ink3], name).toContain(style.color);
      }
    },
  );

  it("las tintas: sub y etiqueta en la secundaria, pie en la terciaria", () => {
    const t = tema("dark");
    expect(texto(t).sub.color).toBe(t.c.ink2);
    expect(texto(t).etiqueta.color).toBe(t.c.ink2);
    expect(texto(t).pie.color).toBe(t.c.ink3);
    expect(texto(t).cifra.color).toBe(t.c.ink);
  });

  it.each(MODES)("campo(t) va a 16 o más (%s)", (mode) => {
    const { style } = campo(tema(mode));
    expect(style.fontSize).toBeGreaterThanOrEqual(16);
    // El tope de la letra del sistema es una propiedad de TextInput, no del estilo.
    expect(campo(tema(mode)).maxFontSizeMultiplier).toBe(maxEscala(16));
  });

  it("la barra de navegación: 80 dp más el hueco del gesto, y píldora neutra", () => {
    expect(BARRA_ALTO).toBe(80 + 22);
    expect(PILDORA_NAV).toBe("rgba(255,255,255,.16)");
  });

  it("ya no se exporta CURVA (las curvas son CURVAS, de @finanzas/panel)", () => {
    expect("CURVA" in tematico).toBe(false);
  });
});

describe("fondo de las hojas (012)", () => {
  it("el cristal oscuro opaco es el que mide la prueba de contraste (#0f2520)", () => {
    const fuente = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "CristalOscuro.tsx"),
      "utf8",
    );
    expect(fuente).toContain('OSCURO_OPACO = "#0f2520"');
  });
});
