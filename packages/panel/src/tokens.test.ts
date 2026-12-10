import { describe, expect, it } from "vitest";
import { TOKENS } from "./index";

// Los valores del diseño del cuadro de mandos (y de su maqueta, que manda en lo visual).
describe("TOKENS", () => {
  it("oscuro: verde bosque, tinta blanca al 94/76/68 %, jade de lo que entra y canela de hoy", () => {
    const d = TOKENS.dark;
    expect(d.base).toBe("#0A1F1A");
    expect(d.ink).toBe("rgba(255,255,255,.94)");
    expect(d.ink2).toBe("rgba(255,255,255,.76)");
    expect(d.ink3).toBe("rgba(255,255,255,.68)");
    expect(d.jade).toBe("#83DCC5");
    expect(d.jadeLight).toBe("rgba(111,208,184,.38)");
    expect(d.cinnamon).toBe("#F2A65A");
    expect(d.glassFill).toEqual(["rgba(255,255,255,.12)", "rgba(255,255,255,.07)"]);
  });

  it("claro: cal verdosa con tinta #11201A y jade #16624F", () => {
    const l = TOKENS.light;
    expect(l.base).toBe("#E6EEE9");
    expect(l.ink).toBe("#11201A");
    expect(l.ink2).toBe("rgba(17,32,26,.76)");
    expect(l.ink3).toBe("rgba(17,32,26,.68)");
    expect(l.jade).toBe("#16624F");
    expect(l.cinnamon).toBe("#D9822B");
    expect(l.glassFill).toEqual(["rgba(255,255,255,.72)", "rgba(255,255,255,.58)"]);
  });

  it("cristal oscuro, aviso amarillo y su texto son iguales en los dos modos", () => {
    for (const t of [TOKENS.dark, TOKENS.light]) {
      expect(t.glassDark).toEqual(["rgba(18,46,39,.80)", "rgba(8,26,21,.92)"]);
      expect(t.warning).toBe("#F4C20D");
      expect(t.warningInk).toBe("#2A1804");
    }
  });

  it("los dos modos tienen los mismos nombres", () => {
    expect(Object.keys(TOKENS.light).sort()).toEqual(Object.keys(TOKENS.dark).sort());
  });
});
