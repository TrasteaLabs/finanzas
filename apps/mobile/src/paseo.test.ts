import { NO_ENTRY_FILTERS } from "@finanzas/panel";
import { describe, expect, it } from "vitest";
import {
  abrirFicha,
  apuntar,
  atras,
  irA,
  type Lugar,
  PASEO,
  type Paseo,
  tocarPestana,
} from "./paseo";

const CUENTA: Lugar = {
  tab: "entries",
  movs: { filtros: { ...NO_ENTRY_FILTERS, accountId: "nomina" } },
};
const vuelta = (p: Paseo): Paseo => {
  const q = atras(p);
  if (q === null) throw new Error("sale de la app");
  return q;
};

describe("por dónde se anda en la app (023)", () => {
  it("«Atrás» desde cada pestaña del menú vuelve a Inicio, y desde Inicio sale", () => {
    for (const tab of ["entries", "bills", "worth", "settings"] as const) {
      const p = vuelta(tocarPestana(PASEO, tab));
      expect(p.lugar).toEqual({ tab: "home" });
      expect(atras(p)).toBeNull();
    }
  });

  it("desde un enlace, vuelve a donde se estaba con lo que tenía abierto", () => {
    const mes = { mes: "2026-10", categoria: "ocio" };
    const enMes = apuntar(PASEO, "home", { mes });
    expect(vuelta(irA(enMes, CUENTA)).lugar).toEqual({ tab: "home", mes });

    const patrimonio = irA(enMes, { tab: "worth" });
    const cuenta = irA(patrimonio, CUENTA);
    expect(vuelta(cuenta).lugar).toEqual({ tab: "worth" });
    expect(vuelta(vuelta(cuenta)).lugar).toEqual({ tab: "home", mes });
  });

  it("por el menú se olvida de dónde se venía", () => {
    const p = tocarPestana(irA(tocarPestana(PASEO, "worth"), CUENTA), "bills");
    expect(p.lugar).toEqual({ tab: "bills" });
    expect(vuelta(p).lugar).toEqual({ tab: "home" });
  });

  it("la ficha de un préstamo se cierra antes de cambiar de sitio", () => {
    const p = vuelta(abrirFicha(tocarPestana(PASEO, "worth"), "reforma"));
    expect(p.ficha).toBeNull();
    expect(p.lugar).toEqual({ tab: "worth" });
  });

  it("tocar la pestaña que ya se ve cierra lo abierto sin montarla otra vez", () => {
    const antes = abrirFicha(irA(PASEO, CUENTA), "reforma");
    const p = tocarPestana(antes, "entries");
    expect(p).toMatchObject({ lugar: { tab: "entries" }, ficha: null, detras: [] });
    expect(p.lugar.movs).toBeUndefined();
    expect(p.toque).toBe(antes.toque + 1);
    expect(p.vez).toBe(antes.vez);
  });

  it("ir a otra cosa de la misma pestaña la monta de nuevo y no se vuelve a ella misma", () => {
    const ajustes = tocarPestana(PASEO, "settings");
    const p = irA(ajustes, { tab: "settings", abrir: "bancos" });
    expect(p.vez).toBe(ajustes.vez + 1);
    expect(vuelta(p).lugar).toEqual({ tab: "home" });
  });

  it("una pantalla que se está apagando no cambia el sitio nuevo", () => {
    const p = tocarPestana(PASEO, "bills");
    expect(apuntar(p, "home", { mes: { mes: "2026-10", categoria: null } })).toBe(p);
  });
});
