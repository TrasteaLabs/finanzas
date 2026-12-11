import { describe, expect, it } from "vitest";
import { marcarBarraVisible, tintaSobreBarra } from "./barraVisible";
import { tema } from "./theme";

describe("la tinta sobre la barra superior", () => {
  it("en claro, con la barra a la vista, el ojo lleva la tinta del oscuro", () => {
    const claro = tema("light");
    expect(tintaSobreBarra(false, claro)).toBe(claro.c.ink);
    expect(tintaSobreBarra(true, claro)).toBe(tema("dark").c.ink);
    expect(tintaSobreBarra(true, claro)).not.toBe(claro.c.ink);
  });

  it("en oscuro es la misma con o sin barra", () => {
    const oscuro = tema("dark");
    expect(tintaSobreBarra(true, oscuro)).toBe(oscuro.c.ink);
    expect(tintaSobreBarra(false, oscuro)).toBe(oscuro.c.ink);
  });

  it("marcar la barra visible se deshace, y una barra oculta no suma", () => {
    const quitar = marcarBarraVisible(true);
    expect(typeof quitar).toBe("function");
    quitar();
    expect(marcarBarraVisible(false)()).toBeUndefined();
  });
});
