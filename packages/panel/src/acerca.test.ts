import { describe, expect, it } from "vitest";
import { SELLO, VERSION_APP, versionTexto } from "./acerca";

describe("acerca de", () => {
  it("la versión es el número del encargo, con tres cifras", () => {
    expect(VERSION_APP).toMatch(/^\d{3}$/);
    expect(versionTexto()).toBe(`Finanzas · versión ${VERSION_APP}`);
    expect(versionTexto("017")).toBe("Finanzas · versión 017");
  });

  it("el sello es el de la casa", () => {
    expect(SELLO).toBe("Hecho en casa por Álvaro · Córdoba, 2026");
  });
});
