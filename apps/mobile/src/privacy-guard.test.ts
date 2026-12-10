/**
 * Guardia del modo privado (010, P1): todo importe de el móvil pasa por los formateadores de
 * `@finanzas/panel`, que son los que saben taparse. Si alguien formatea a mano, el modo privado
 * dejaría un importe a la vista.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Lo que no debe aparecer en el código de producción; devuelve las razones por las que `source` no pasa. */
function violations(source: string): string[] {
  const out: string[] = [];
  if (/import\s*\{[^}]*\bformatCents\b[^}]*\}\s*from\s*"@finanzas\/schema"/.test(source))
    out.push("importa formatCents de @finanzas/schema");
  if (/Intl\.NumberFormat\([^)]*currency/.test(source))
    out.push("usa Intl.NumberFormat con currency");
  if (/\$\{[^}]*(?:cents|Cents)[^}]*\}\s*(?: | | )?€/.test(source))
    out.push("monta «€» con una plantilla");
  return out;
}

const SRC = dirname(fileURLToPath(import.meta.url));
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? files(join(dir, d.name))
      : /\.(ts|tsx)$/.test(d.name) && !/\.test\.tsx?$/.test(d.name)
        ? [join(dir, d.name)]
        : [],
  );
}

describe("guardia del modo privado (móvil)", () => {
  it("caza cada caso de ejemplo", () => {
    expect(violations('import { formatCents } from "@finanzas/schema";')).toHaveLength(1);
    expect(
      violations('import { type Cents, formatCents, x } from "@finanzas/schema";'),
    ).toHaveLength(1);
    expect(
      violations('new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" })'),
    ).toHaveLength(1);
    expect(violations("`${row.totalCents / 100} €`")).toHaveLength(1);
    expect(violations('import { formatCents } from "@finanzas/panel";')).toEqual([]);
    expect(violations('new Intl.NumberFormat("es-ES").format(5)')).toEqual([]);
  });

  it("ningún fichero de apps/mobile/src formatea importes por su cuenta", () => {
    const bad = files(SRC).flatMap((f) =>
      violations(readFileSync(f, "utf8")).map((v) => `${f}: ${v}`),
    );
    expect(bad).toEqual([]);
  });
});
