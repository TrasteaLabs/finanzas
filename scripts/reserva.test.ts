/**
 * Guardia de la reserva (encargo 013): el código de `reserva/frase-ia/` está guardado, no se
 * compila ni se prueba, y nada de `apps/` ni de `packages/` puede importarlo. Si alguien lo quiere
 * de vuelta, sigue el `LEEME.md` de esa carpeta en vez de importar desde ahí.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SKIP = new Set(["node_modules", "dist", "android", "ios", ".expo", "coverage", "build"]);
const EXT = /\.(ts|tsx|js|jsx|mjs|cjs|json)$/;
/** `from "…reserva/frase-ia…"`, `import("…")`, `require("…")` y `import "…"`. */
const IMPORTS_RESERVA =
  /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'][^"']*reserva\/frase-ia/;

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (EXT.test(name)) out.push(path);
  }
  return out;
}

describe("reserva/frase-ia (encargo 013)", () => {
  it("está guardada con su LEEME", () => {
    expect(existsSync(join(ROOT, "reserva/frase-ia/LEEME.md"))).toBe(true);
    expect(existsSync(join(ROOT, "reserva/frase-ia/apps/api/src/panel/sentence-writer.ts"))).toBe(
      true,
    );
  });

  it("nada de apps/ ni de packages/ importa de ella", () => {
    const files = [...sources(join(ROOT, "apps")), ...sources(join(ROOT, "packages"))];
    expect(files.length).toBeGreaterThan(100);
    const culprits = files
      .filter((f) => IMPORTS_RESERVA.test(readFileSync(f, "utf8")))
      .map((f) => relative(ROOT, f));
    expect(culprits).toEqual([]);
  });

  it("el patrón de la guardia detecta un import a la reserva", () => {
    expect(IMPORTS_RESERVA.test('import { x } from "../../reserva/frase-ia/a/b";')).toBe(true);
    expect(IMPORTS_RESERVA.test('const m = await import("../reserva/frase-ia/a");')).toBe(true);
    expect(IMPORTS_RESERVA.test("// vive en reserva/frase-ia/")).toBe(false);
  });
});
