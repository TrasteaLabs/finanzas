/** `collapseRepeats` (encargo 011, H2) con conceptos inventados. */
import { describe, expect, it } from "vitest";
import { collapseRepeats } from "./names";

describe("collapseRepeats", () => {
  it("quita un concepto repetido entero", () => {
    expect(collapseRepeats("Seguro hogar seguro hogar")).toBe("Seguro hogar");
  });

  it("quita un repetido parcial: la cola que vuelve a empezar igual", () => {
    expect(collapseRepeats("Cuota gimnasio gimnasio centro")).toBe("Cuota gimnasio centro");
    expect(collapseRepeats("Cuota gimnasio centro gimnasio centro")).toBe("Cuota gimnasio centro");
  });

  it("quita una palabra suelta repetida seguida, varias veces", () => {
    expect(collapseRepeats("Agua agua agua")).toBe("Agua");
  });

  it("no cambia lo que no se repite", () => {
    expect(collapseRepeats("Luz del hogar")).toBe("Luz del hogar");
  });

  it("vacío se queda vacío", () => {
    expect(collapseRepeats("")).toBe("");
    expect(collapseRepeats("   ")).toBe("");
  });

  it("no distingue mayúsculas ni acentos y conserva la primera aparición", () => {
    expect(collapseRepeats("Teléfono TELEFONO móvil")).toBe("Teléfono móvil");
  });

  it("palabras repetidas pero separadas no cambian", () => {
    expect(collapseRepeats("Agua de la casa de la playa")).toBe("Agua de la casa de la playa");
  });

  it("colapsa los espacios dobles", () => {
    expect(collapseRepeats("  Luz   hogar  ")).toBe("Luz hogar");
  });
});
