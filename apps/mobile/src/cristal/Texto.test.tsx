import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { MASKED_AMOUNT } from "@finanzas/panel";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { Texto } from "./Texto";

const props = (el: unknown) => (el as ReactElement<Record<string, unknown>>).props;

describe("Texto con el modo privado (010)", () => {
  it("un texto con la máscara se lee «importe oculto»", () => {
    expect(props(Texto({ children: MASKED_AMOUNT })).accessibilityLabel).toBe("importe oculto");
    expect(props(Texto({ children: `Llevas ${MASKED_AMOUNT} este mes` })).accessibilityLabel).toBe(
      "Llevas importe oculto este mes",
    );
  });

  it("una etiqueta explícita también pasa por spoken, y un texto normal no lleva etiqueta", () => {
    expect(
      props(Texto({ children: "x", accessibilityLabel: `a ${MASKED_AMOUNT}` })).accessibilityLabel,
    ).toBe("a importe oculto");
    expect(props(Texto({ children: "hola" })).accessibilityLabel).toBeUndefined();
  });
});

describe("Texto", () => {
  it("pasa el tope de la letra del estilo como propiedad", () => {
    const p = props(Texto({ style: { fontSize: 22, maxFontSizeMultiplier: 1.7 } as never }));
    expect(p.maxFontSizeMultiplier).toBe(1.7);
    expect(p.style).toEqual({ fontSize: 22, maxFontSizeMultiplier: 1.7 });
  });

  it("lo saca también de una lista de estilos (gana el último)", () => {
    const p = props(
      Texto({
        style: [
          { maxFontSizeMultiplier: 2 },
          { color: "red" },
          { maxFontSizeMultiplier: 1.3 },
        ] as never,
      }),
    );
    expect(p.maxFontSizeMultiplier).toBe(1.3);
  });

  it("una propiedad explícita gana al estilo", () => {
    const p = props(
      Texto({ style: { maxFontSizeMultiplier: 2 } as never, maxFontSizeMultiplier: 1.1 }),
    );
    expect(p.maxFontSizeMultiplier).toBe(1.1);
  });

  it("sin tope en el estilo, no pone ninguno", () => {
    expect("maxFontSizeMultiplier" in props(Texto({ style: { color: "red" } }))).toBe(false);
    expect("maxFontSizeMultiplier" in props(Texto({}))).toBe(false);
    expect("style" in props(Texto({}))).toBe(false);
  });
});

describe("el tope de la letra llega a todos los textos de la app", () => {
  const raiz = join(dirname(fileURLToPath(import.meta.url)), "../..");
  const fuentes = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? fuentes(join(dir, e.name))
        : /\.tsx$/.test(e.name) && !/\.test\./.test(e.name)
          ? [join(dir, e.name)]
          : [],
    );

  it("ningún componente usa el Text de React Native tal cual (perdería el tope de texto(t))", () => {
    const sueltos = [...fuentes(join(raiz, "src")), join(raiz, "App.tsx")]
      .filter((f) => !f.endsWith("Texto.tsx"))
      .filter((f) => {
        const import_ = /import\s*\{([^}]*)\}\s*from "react-native";/.exec(readFileSync(f, "utf8"));
        return import_?.[1]?.split(",").some((n) => n.trim() === "Text") ?? false;
      })
      .map((f) => f.slice(raiz.length + 1));
    expect(sueltos).toEqual([]);
  });
});
