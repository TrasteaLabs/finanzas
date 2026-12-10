import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { vozProhibida } from "@finanzas/panel";
import { describe, expect, it } from "vitest";

// Cristal §14.1 (encargo 016): ningún texto del móvil dice lo que la voz de la casa prohíbe
// («Cargando…», «¡Ups!», «¿Estás seguro?», «pronto», el «nosotros» de empresa). Se lee el código
// sin comentarios de la app y del módulo nativo (los textos de los widgets).

const APP = resolve(import.meta.dirname, "..");

function ficheros(dir: string, re: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory())
      return ["node_modules", "build", ".gradle"].includes(e.name) ? [] : ficheros(p, re);
    if (!re.test(e.name) || /\.test\.tsx?$/.test(e.name) || /Test\.kt$/.test(e.name)) return [];
    return [p];
  });
}

describe("la voz de la casa en el móvil (§9)", () => {
  const todos = [
    ...ficheros(join(APP, "src"), /\.tsx?$/),
    ...ficheros(join(APP, "modules"), /\.(kt|xml|tsx?)$/),
  ];

  it("lee la app y el módulo nativo", () => {
    expect(todos.length).toBeGreaterThan(30);
    expect(todos.some((f) => f.endsWith(".kt"))).toBe(true);
  });

  it("ningún texto lleva lo prohibido", () => {
    const fallos = todos.flatMap((f) =>
      vozProhibida(readFileSync(f, "utf8")).map((l) => `${relative(APP, f)}:${l}`),
    );
    expect(fallos).toEqual([]);
  });
});
