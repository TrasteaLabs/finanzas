import { describe, expect, it } from "vitest";
import { bajarRol, ESPACIADO, maxEscala, PESOS, type RolTipo, TIPO } from "./type";

/** La tabla de Cristal §4 (cristal.md), escrita aparte: rol → tamaño / línea / peso. */
const MANUAL: Record<RolTipo, [number, number, number]> = {
  displayLarge: [57, 64, 300],
  displayMedium: [45, 52, 400],
  displaySmall: [36, 44, 400],
  headlineLarge: [32, 40, 700],
  headlineMedium: [28, 36, 700],
  headlineSmall: [24, 32, 500],
  titleLarge: [22, 28, 500],
  titleMedium: [16, 24, 600],
  titleSmall: [14, 20, 500],
  bodyLarge: [16, 24, 400],
  bodyMedium: [14, 20, 400],
  bodySmall: [12, 16, 400],
  labelLarge: [14, 20, 500],
  labelMedium: [12, 16, 500],
  labelSmall: [11, 16, 500],
};

describe("TIPO (D23, Cristal §4)", () => {
  it("es la tabla del manual, tal cual, con los 15 roles", () => {
    expect(Object.keys(TIPO)).toHaveLength(15);
    for (const [rol, [size, line, weight]] of Object.entries(MANUAL)) {
      expect(TIPO[rol as RolTipo], rol).toEqual({ size, line, weight });
    }
  });

  it("todos los pesos están en PESOS", () => {
    expect([...PESOS]).toEqual([300, 400, 500, 600, 700]);
    for (const [rol, r] of Object.entries(TIPO)) expect(PESOS, rol).toContain(r.weight);
  });

  it("el espaciado entre letras es 0", () => {
    expect(ESPACIADO).toBe(0);
  });
});

describe("maxEscala", () => {
  it("da 2 en 14 y en 16", () => {
    expect(maxEscala(14)).toBe(2);
    expect(maxEscala(16)).toBe(2);
    expect(maxEscala(11)).toBe(2);
  });

  it("por encima de 16 es (s + 16) / s: crece como mucho 16", () => {
    expect(maxEscala(22)).toBeCloseTo(38 / 22, 10);
    expect(maxEscala(57)).toBeCloseTo(73 / 57, 10);
    expect(22 * maxEscala(22)).toBeCloseTo(38, 10);
  });

  it.each([1, 1.3, 1.5, 2])(
    "con la letra del sistema a %f el orden de la escala no se invierte",
    (escala) => {
      const finales = Object.values(TIPO)
        .map((r) => ({ size: r.size, final: r.size * Math.min(escala, maxEscala(r.size)) }))
        .sort((a, b) => a.size - b.size);
      for (let i = 1; i < finales.length; i += 1) {
        const antes = finales[i - 1];
        const ahora = finales[i];
        expect(
          ahora && antes && ahora.final >= antes.final,
          `${antes?.size} → ${ahora?.size}`,
        ).toBe(true);
      }
    },
  );
});

describe("bajarRol", () => {
  it("va de displayLarge a displayMedium, a displaySmall y a null", () => {
    expect(bajarRol("displayLarge")).toBe("displayMedium");
    expect(bajarRol("displayMedium")).toBe("displaySmall");
    expect(bajarRol("displaySmall")).toBeNull();
  });

  it("un rol que no es display no baja", () => {
    for (const rol of Object.keys(TIPO) as RolTipo[]) {
      if (!rol.startsWith("display")) expect(bajarRol(rol), rol).toBeNull();
    }
  });
});
