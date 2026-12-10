import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..");

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return ficheros(p);
    return /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
}

const rel = (p: string) => relative(RAIZ, p).split(sep).join("/");

describe("el desenfoque (P3)", () => {
  const todos = ficheros(RAIZ).map((p) => ({ f: rel(p), s: readFileSync(p, "utf8") }));

  it("BlurView solo sale en Cristal.tsx", () => {
    const fuera = todos.filter((x) => /\bBlurView\b/.test(x.s)).map((x) => x.f);
    expect(fuera).toEqual(["cristal/Cristal.tsx"]);
  });

  it("<Desenfoque solo sale en la barra de pestañas y en la tarjeta (013)", () => {
    const fuera = todos.filter((x) => /<Desenfoque\b/.test(x.s)).map((x) => x.f);
    expect(fuera.sort()).toEqual(["cristal/BarraPestanas.tsx", "cristal/Cristal.tsx"]);
  });

  it("solo desenfocan las tarjetas quietas de Inicio: el saldo y las fichas de cuentas (013)", () => {
    const con = todos.filter((x) => /<Cristal\b[^>]*\bdesenfoque\b/.test(x.s)).map((x) => x.f);
    expect(con.every((f) => f.startsWith("home/") || f === "screens/HomeScreen.tsx")).toBe(true);
  });

  it("OSCURO_OPACO es un color sin transparencia y sale de cristal/index.ts", () => {
    // Se lee del fuente: importar el componente arrastraría react-native, que Vitest no procesa.
    const osc = todos.find((x) => x.f === "cristal/CristalOscuro.tsx")?.s ?? "";
    expect(osc).toMatch(/export const OSCURO_OPACO = "#[0-9a-fA-F]{6}"/);
    const idx = todos.find((x) => x.f === "cristal/index.ts")?.s ?? "";
    expect(idx).toMatch(/export \{[^}]*OSCURO_OPACO[^}]*\} from "\.\/CristalOscuro"/);
  });
});
