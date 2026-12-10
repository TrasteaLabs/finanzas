import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { vozProhibida } from "@finanzas/panel";
import { describe, expect, it } from "vitest";

// Cristal §14.1 (encargo 016): ningún texto de la web dice lo que la voz de la casa prohíbe
// («Cargando…», «¡Ups!», «¿Estás seguro?», «pronto», el «nosotros» de empresa). Se lee el código
// sin comentarios de la web y de @finanzas/panel, que tiene los textos compartidos con el móvil.

const RAIZ = resolve(import.meta.dirname, "../../..");

function ficheros(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : ficheros(p);
    if (!/\.(tsx?|css|html)$/.test(e.name) || /\.test\.tsx?$/.test(e.name)) return [];
    // La lista de lo prohibido no se juzga a sí misma.
    return p.endsWith(join("panel", "src", "voz.ts")) ? [] : [p];
  });
}

describe("la voz de la casa en la web (§9)", () => {
  const todos = [
    ...ficheros(resolve(RAIZ, "apps/web/src")),
    ...ficheros(resolve(RAIZ, "packages/panel/src")),
  ];

  it("lee la web y los textos compartidos", () => {
    expect(todos.length).toBeGreaterThan(50);
  });

  it("ningún texto lleva lo prohibido", () => {
    const fallos = todos.flatMap((f) =>
      vozProhibida(readFileSync(f, "utf8")).map((l) => `${relative(RAIZ, f)}:${l}`),
    );
    expect(fallos).toEqual([]);
  });
});
