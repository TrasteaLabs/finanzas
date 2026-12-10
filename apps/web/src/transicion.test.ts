// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { type Sitio, transicion } from "./App";

const inicio: Sitio = { ruta: "inicio", nivel: 0, seccion: "inicio" };
const mes: Sitio = { ruta: "mes", nivel: 1, seccion: "inicio" };
const patrimonio: Sitio = { ruta: "patrimonio", nivel: 0, seccion: "patrimonio" };
const prestamo: Sitio = { ruta: "prestamo/h1", nivel: 1, seccion: "patrimonio" };
const inversion: Sitio = { ruta: "patrimonio/inversion", nivel: 1, seccion: "patrimonio" };

describe("cómo entra la vista (016)", () => {
  it("de una sección a lo que cuelga de ella: eje X de ida", () => {
    expect(transicion(inicio, mes)).toBe("ida");
    expect(transicion(patrimonio, prestamo)).toBe("ida");
    expect(transicion(inversion, prestamo)).toBe("ida");
  });

  it("de vuelta a su sección: eje X al revés", () => {
    expect(transicion(mes, inicio)).toBe("vuelta");
    expect(transicion(prestamo, patrimonio)).toBe("vuelta");
  });

  it("entre secciones, la primera vez o sin cambiar de ruta: fade through", () => {
    expect(transicion(inicio, patrimonio)).toBe("pestana");
    expect(transicion(mes, patrimonio)).toBe("pestana");
    expect(transicion(mes, prestamo)).toBe("pestana");
    expect(transicion(null, mes)).toBe("pestana");
    expect(transicion(mes, mes)).toBe("pestana");
  });

  it("el CSS del eje mueve 30 px con fundido y la curva estándar", () => {
    const css = readFileSync(resolve(import.meta.dirname, "theme/cristal.css"), "utf8");
    expect(css).toMatch(
      /\.vista\.eje-x \{\s*--eje: 30px;\s*animation: ejeX 0\.3s var\(--curva-estandar\);/,
    );
    expect(css).toMatch(/\.vista\.eje-x\.vuelta \{\s*--eje: -30px;/);
    expect(css).toMatch(
      /@keyframes ejeX \{\s*from \{\s*opacity: 0;\s*transform: translateX\(var\(--eje\)\);/,
    );
  });
});
