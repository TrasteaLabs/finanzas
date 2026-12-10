/**
 * Encargo 001 (plan, P3): el SDK de MCP solo se usa en `apps/mcp`. Recorre el código de `apps/` y
 * `packages/` (sin dependencias ni compilados) y falla si aparece fuera, también en un
 * `package.json`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..");
// Partido en dos para que la búsqueda no dependa de este fichero.
const SDK = ["@modelcontextprotocol", "sdk"].join("/");
const SKIP = new Set([
  "node_modules",
  "dist",
  "build",
  "coverage",
  "android",
  "ios",
  ".expo",
  ".gradle",
]);
const SOURCE = /(\.(ts|tsx|js|jsx|mjs|cjs)|^package\.json)$/;

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) yield* sources(join(dir, entry.name));
    } else if (SOURCE.test(entry.name)) {
      yield join(dir, entry.name);
    }
  }
}

describe("el SDK de MCP no sale de apps/mcp", () => {
  it("ningún fichero fuera de apps/mcp lo nombra, y apps/mcp sí lo usa", () => {
    const found: string[] = [];
    for (const top of ["apps", "packages"]) {
      for (const file of sources(join(ROOT, top))) {
        if (readFileSync(file, "utf8").includes(SDK)) {
          found.push(relative(ROOT, file).split(sep).join("/"));
        }
      }
    }
    expect(found.filter((f) => !f.startsWith("apps/mcp/"))).toEqual([]);
    expect(found).toContain("apps/mcp/package.json");
  });
});
