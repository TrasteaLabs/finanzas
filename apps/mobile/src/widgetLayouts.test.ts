import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Encargo 012 (Cristal 1.4): en los widgets ninguna letra baja de 11 sp y el «↻» se toca en 48 dp.
const DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "../modules/finance-widgets/android/src/main/res/layout",
);
const LAYOUTS = readdirSync(DIR)
  .filter((f) => f.endsWith(".xml"))
  .map((f) => ({ nombre: f, xml: readFileSync(join(DIR, f), "utf8") }));

/** Los atributos de la vista con ese id. */
function vista(xml: string, id: string): string {
  const i = xml.indexOf(`android:id="@+id/${id}"`);
  const fin = xml.indexOf("/>", i);
  return i < 0 ? "" : xml.slice(i, fin);
}

describe("widgets: letra y zona táctil (012)", () => {
  it("hay dos widgets", () => {
    expect(LAYOUTS.map((l) => l.nombre).sort()).toEqual([
      "widget_accounts.xml",
      "widget_spend.xml",
    ]);
  });

  it.each(LAYOUTS)("$nombre: ningún textSize por debajo de 11 sp", ({ xml }) => {
    const tamanos = [...xml.matchAll(/android:textSize="(\d+)sp"/g)].map((m) => Number(m[1]));
    expect(tamanos.length).toBeGreaterThan(0);
    expect(Math.min(...tamanos)).toBeGreaterThanOrEqual(11);
  });

  it.each(LAYOUTS)("$nombre: el «↻» mide 48 × 48 dp y dice «Actualizar»", ({ xml }) => {
    const r = vista(xml, "refresh");
    expect(r).toContain('android:layout_width="48dp"');
    expect(r).toContain('android:layout_height="48dp"');
    expect(r).toContain('android:contentDescription="Actualizar"');
    // Android solo entrega el toque dentro del padre: nada de márgenes negativos que lo saquen de él.
    expect(r).not.toMatch(/layout_margin\w*="-/);
  });

  it.each(LAYOUTS)(
    "$nombre: el «↻» es hijo directo de la raíz, que es un FrameLayout",
    ({ xml }) => {
      const raiz = xml.match(/<(\w+)[^>]*android:id="@\+id\/root"/)?.[1];
      expect(raiz).toBe("FrameLayout");
      // Lo último antes del cierre de la raíz es el «↻»: está encima del contenido, no en una fila.
      const final = xml.slice(xml.lastIndexOf("<TextView"));
      expect(final).toContain('android:id="@+id/refresh"');
      expect(final.trim().endsWith("</FrameLayout>")).toBe(true);
    },
  );

  it.each(LAYOUTS)("$nombre: sin «--» en comentarios (rompe mergeResources)", ({ xml }) => {
    for (const c of xml.match(/<!--([\s\S]*?)-->/g) ?? []) {
      expect(c.slice(4, -3)).not.toContain("--");
    }
  });
});
