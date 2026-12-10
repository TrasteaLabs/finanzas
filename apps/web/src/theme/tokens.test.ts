import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type CristalTokens, parseColor, TOKENS } from "@finanzas/panel";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(import.meta.dirname, "tokens.css"), "utf8");

/**
 * El mismo valor escrito como lo deja el formateador (minúsculas, «#fff», «0.8»…): cada color se
 * compara por sus números.
 */
const norm = (v: string) =>
  v
    .replace(/#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)/g, (color) => {
      const c = parseColor(color);
      return c ? `rgba(${c.r},${c.g},${c.b},${Math.round(c.a * 1000) / 1000})` : color;
    })
    .replace(/\s+/g, " ")
    .trim();

/** `glassFill` → `--glass-fill-a` y `--glass-fill-b`; `ink2` → `--ink-2`. */
function expected(t: CristalTokens): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(t)) {
    const name = `--${key
      .replace(/([A-Z])/g, "-$1")
      .replace(/(\d)/g, "-$1")
      .toLowerCase()}`;
    if (Array.isArray(value)) {
      out[`${name}-a`] = norm(value[0]);
      out[`${name}-b`] = norm(value[1]);
    } else out[name] = norm(value as string);
  }
  return out;
}

/** Las variables de un bloque `selector { … }` (el primero que empieza así). */
function block(source: string, start: string): Record<string, string> {
  const at = source.indexOf(start);
  if (at < 0) throw new Error(`No está el bloque ${start}`);
  const open = source.indexOf("{", at + start.length - 1);
  const body = source.slice(open + 1, source.indexOf("}", open));
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], norm(m[2] ?? "")]),
  );
}

describe("tokens.css", () => {
  it("el modo claro (por defecto) es TOKENS.light", () => {
    expect(block(css, ":root {")).toEqual(expected(TOKENS.light));
  });

  it("el modo oscuro, si el sistema lo pide, es TOKENS.dark", () => {
    const dark = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"));
    expect(block(dark, ":root {")).toEqual(expected(TOKENS.dark));
  });
});
