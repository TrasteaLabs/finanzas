import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { amortiguacion, MUELLES } from "@finanzas/panel";
import { describe, expect, it, vi } from "vitest";
import { mesDe } from "./Escena";
import { FUNDIDO_MS, muelleNativo } from "./movimiento";

// Lo nativo que no existe en el navegador (Escena lo importa aunque aquí solo se prueba `mesDe`).
vi.mock("expo-blur", () => ({ BlurTargetView: () => null }));
vi.mock("react-native-svg", () => ({ default: () => null }));

const RAIZ = join(__dirname, "..");

function ficheros(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return ficheros(p);
    return /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n) ? [p] : [];
  });
}
const rel = (p: string) => relative(RAIZ, p).split(sep).join("/");

describe("muelleNativo", () => {
  it("da la rigidez del muelle, su amortiguación, masa 1 y el hilo nativo", () => {
    const c = muelleNativo(MUELLES.rapido, 1);
    expect(c).toEqual({
      toValue: 1,
      velocity: 0,
      stiffness: MUELLES.rapido.stiffness,
      damping: amortiguacion(MUELLES.rapido),
      mass: 1,
      useNativeDriver: true,
    });
  });

  it("pasa la velocidad", () => {
    expect(muelleNativo(MUELLES.normal, 0, 2.5).velocity).toBe(2.5);
  });

  it("el fundido de «Quitar animaciones» es de 150 ms", () => {
    expect(FUNDIDO_MS).toBe(150);
  });
});

describe("el movimiento sale de un solo sitio (P4)", () => {
  const todos = ficheros(RAIZ).map((p) => ({ f: rel(p), s: readFileSync(p, "utf8") }));

  it("la escena no tiene Animated.loop", () => {
    const escena = todos.find((x) => x.f === "cristal/Escena.tsx")?.s ?? "";
    expect(escena).not.toMatch(/Animated\.loop/);
  });

  it("stiffness: y damping: con número solo en movimiento.ts", () => {
    const fuera = todos
      .filter((x) => /\b(stiffness|damping):\s*[-\d.]/.test(x.s))
      .map((x) => x.f)
      .filter((f) => f !== "cristal/movimiento.ts");
    expect(fuera).toEqual([]);
  });

  it("todo Animated.spring( recibe muelleNativo(", () => {
    const mal = todos
      .filter((x) => /Animated\.spring\(/.test(x.s))
      .filter((x) => {
        const n = x.s.match(/Animated\.spring\(/g)?.length ?? 0;
        const buenos =
          x.s.match(/Animated\.spring\(\s*[\w.]+,\s*(\{\s*\.\.\.)?muelleNativo\(/g)?.length ?? 0;
        return n !== buenos;
      })
      .map((x) => x.f);
    expect(mal).toEqual([]);
  });
});

describe("mesDe", () => {
  it("el día 1 da 0", () => {
    expect(mesDe(new Date(2026, 10, 1))).toBe(0);
  });
  it("el último día da 1", () => {
    expect(mesDe(new Date(2026, 10, 30))).toBe(1);
  });
  it("la mitad de un mes de 31 días (el 16) da 0,5", () => {
    expect(mesDe(new Date(2026, 9, 16))).toBe(0.5);
  });
  it("febrero bisiesto tiene 29 días", () => {
    expect(mesDe(new Date(2028, 1, 29))).toBe(1);
    expect(mesDe(new Date(2028, 1, 15))).toBe(0.5);
  });
});
