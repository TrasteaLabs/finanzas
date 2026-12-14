import { describe, expect, it } from "vitest";
import {
  ENTRADAS_AJUSTES,
  estadoAvisos,
  estadoBancos,
  estadoCuentas,
  estadoPrivacidad,
  estadoRevision,
  GRUPOS_AJUSTES,
} from "./ajustes";

describe("la portada de Ajustes", () => {
  it("tres grupos y nueve entradas, en este orden y sin repetir", () => {
    expect(GRUPOS_AJUSTES.map((g) => g.titulo)).toEqual(["Tu dinero", "Tus movimientos", "La app"]);
    expect(ENTRADAS_AJUSTES.map((e) => e.titulo)).toEqual([
      "Cuentas",
      "Bancos",
      "Importar un extracto",
      "Movimientos",
      "Categorías y reglas",
      "El mes y el techo",
      "Avisos",
      "Privacidad",
      "Asistente",
    ]);
    expect(new Set(ENTRADAS_AJUSTES.map((e) => e.id)).size).toBe(ENTRADAS_AJUSTES.length);
  });
});

describe("estados de la portada", () => {
  it("cuentas", () => {
    expect(estadoCuentas(0)).toBe("Ninguna todavía");
    expect(estadoCuentas(1)).toBe("1 cuenta");
    expect(estadoCuentas(4)).toBe("4 cuentas");
  });

  it("bancos: cuáles y hasta cuándo", () => {
    expect(estadoBancos([])).toBe("Ninguno conectado");
    expect(
      estadoBancos([
        {
          name: "BBVA",
          label: null,
          status: "ACTIVE",
          validUntil: "2027-02-12T10:00:00.000Z",
        },
        { name: "BBVA", label: "de Noa", status: "EXPIRING", validUntil: "2026-12-20T00:00:00Z" },
        { name: "Caja de Pruebas", label: null, status: "EXPIRED", validUntil: null },
        { name: "Otro", label: null, status: "RARO", validUntil: null },
      ]),
    ).toBe(
      "BBVA hasta el 12 feb · BBVA · de Noa hasta el 20 dic · Caja de Pruebas: caducado · Otro: sin conectar",
    );
  });

  it("revisión, avisos y privacidad", () => {
    expect(estadoRevision(0)).toBe("Nada por revisar");
    expect(estadoRevision(12)).toBe("12 por revisar");
    expect(
      estadoAvisos({
        enabled: { A: true, B: false, C: true },
        window: { from: "09:00", to: "21:00" },
      }),
    ).toBe("2 de 3 encendidos, de 09:00 a 21:00");
    expect(estadoAvisos({ enabled: { A: false }, window: { from: "09:00", to: "21:00" } })).toBe(
      "Todos apagados",
    );
    expect(estadoPrivacidad(true)).toBe("Modo privado encendido");
    expect(estadoPrivacidad(false)).toBe("Modo privado apagado");
  });
});
