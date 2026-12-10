/**
 * Encargo 001, H4: el SDK de Anthropic solo se importa en su adaptador. Recorre el código de
 * `apps/` y `packages/` (sin dependencias ni compilados) y falla si aparece en otro fichero.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const ALLOWED = ["packages", "ai", "src", "providers", "claude.ts"].join("/");
// Partido en dos para que este fichero no se encuentre a sí mismo.
const SDK = ["@anthropic-ai", "sdk"].join("/");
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
const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) yield* sources(join(dir, entry.name));
    } else if (SOURCE.test(entry.name)) {
      yield join(dir, entry.name);
    }
  }
}

describe("el SDK de Anthropic no sale del adaptador", () => {
  it(`solo ${ALLOWED} lo importa`, () => {
    const found: string[] = [];
    for (const top of ["apps", "packages"]) {
      for (const file of sources(join(ROOT, top))) {
        if (readFileSync(file, "utf8").includes(SDK)) {
          found.push(relative(ROOT, file).split(sep).join("/"));
        }
      }
    }
    expect(found).toEqual([ALLOWED]);
  });
});
