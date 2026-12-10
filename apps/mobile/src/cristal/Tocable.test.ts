import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { TOKENS } from "@finanzas/panel";
import { describe, expect, it } from "vitest";

const src = join(dirname(fileURLToPath(import.meta.url)), "..");

function ficheros(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = join(dir, e.name);
    if (e.isDirectory()) return ficheros(ruta);
    return /\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [ruta] : [];
  });
}

const FICHEROS = ficheros(src).map((ruta) => ({
  nombre: relative(src, ruta).replaceAll("\\", "/"),
  texto: readFileSync(ruta, "utf8"),
}));

// La palabra va partida para que este fichero no se cuente a sí mismo.
const ANTIGUA = ["Luz", "Contacto"].join("");
const tocable = readFileSync(join(src, "cristal/Tocable.tsx"), "utf8");

/** «#11201A» o «rgba(255,255,255,.94)» → «r,g,b». */
function rgb(color: string): string {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (hex) return [hex[1], hex[2], hex[3]].map((h) => Number.parseInt(h as string, 16)).join(",");
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  if (rgba) return `${rgba[1]},${rgba[2]},${rgba[3]}`;
  throw new Error(`color que no sé leer: ${color}`);
}

describe("Tocable (lo que se toca es la onda de Android)", () => {
  it("el componente de la luz que seguía al dedo ya no existe en ningún fichero de apps/mobile/src", () => {
    expect(FICHEROS.filter((f) => f.texto.includes(ANTIGUA)).map((f) => f.nombre)).toEqual([]);
    expect(FICHEROS.map((f) => f.nombre)).not.toContain(`cristal/${ANTIGUA}.tsx`);
  });

  it("solo Tocable.tsx importa Pressable", () => {
    const quienes = FICHEROS.filter((f) => /\bPressable\b/.test(f.texto)).map((f) => f.nombre);
    expect(quienes.sort()).toEqual(["cristal/Tocable.tsx"]);
  });

  it("Tocable.tsx lleva android_ripple recortada (sin borderless) y se exporta", () => {
    expect(tocable).toContain("android_ripple");
    expect(tocable).toMatch(/borderless:\s*false/);
    expect(tocable).toMatch(/foreground:\s*fondo/);
    expect(readFileSync(join(src, "cristal/index.ts"), "utf8")).toMatch(
      /export \{ Tocable \} from "\.\/Tocable"/,
    );
  });

  it("el color de la onda es la tinta del tema de cada modo al 10 %", () => {
    for (const modo of ["dark", "light"] as const) {
      const [r, g, b] = rgb(TOKENS[modo].ink).split(",");
      expect(tocable).toContain(`${modo}: "rgba(${r}, ${g}, ${b}, 0.10)"`);
    }
  });
});
