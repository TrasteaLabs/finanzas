import { describe, expect, it } from "vitest";
import {
  buscarBancos,
  conexionesDe,
  ESTADO_CONEXION,
  nombreConexion,
  plegar,
  TEXTOS_BANCOS,
} from "./bancos";

const banco = (name: string) => ({ name, country: "ES", beta: false });
const LISTA = [
  "Banco Inventado",
  "Caja Rural de Pruebas",
  "CaixaInventada",
  "Crédito Ñandú",
  "Mock ASPSP",
].map(banco);

describe("buscarBancos", () => {
  it("sin texto, todos", () => {
    expect(buscarBancos(LISTA, "  ")).toHaveLength(5);
  });

  it("sin tildes ni mayúsculas, y cada palabra en cualquier orden", () => {
    expect(buscarBancos(LISTA, "credito").map((b) => b.name)).toEqual(["Crédito Ñandú"]);
    expect(buscarBancos(LISTA, "ÑANDU").map((b) => b.name)).toEqual(["Crédito Ñandú"]);
    expect(buscarBancos(LISTA, "pruebas caja").map((b) => b.name)).toEqual([
      "Caja Rural de Pruebas",
    ]);
  });

  it("con o sin espacio: «caixa inventada» encuentra «CaixaInventada»", () => {
    expect(buscarBancos(LISTA, "caixa inventada").map((b) => b.name)).toEqual(["CaixaInventada"]);
  });

  it("primero los que empiezan por lo escrito", () => {
    expect(buscarBancos(LISTA, "ban").map((b) => b.name)).toEqual(["Banco Inventado"]);
    expect(buscarBancos(LISTA, "inventad").map((b) => b.name)).toEqual([
      "Banco Inventado",
      "CaixaInventada",
    ]);
    expect(buscarBancos(LISTA, "aspsp").map((b) => b.name)).toEqual(["Mock ASPSP"]);
    expect(buscarBancos(LISTA, "rural").map((b) => b.name)).toEqual(["Caja Rural de Pruebas"]);
    expect(buscarBancos(LISTA, "ca").map((b) => b.name)).toEqual([
      "CaixaInventada",
      "Caja Rural de Pruebas",
    ]);
  });

  it("nada que case, lista vacía", () => {
    expect(buscarBancos(LISTA, "zzz")).toEqual([]);
  });

  it("plegar quita lo que no es letra ni número", () => {
    expect(plegar("  Banco-de  España, S.A. ")).toBe("banco de espana s a");
  });
});

describe("conexiones", () => {
  it("nombre con quién y estado en palabras", () => {
    expect(nombreConexion({ name: "BBVA", label: null })).toBe("BBVA");
    expect(nombreConexion({ name: "BBVA", label: "de mi pareja" })).toBe("BBVA · de mi pareja");
    expect(ESTADO_CONEXION.ACTIVE).toBe("Conectado");
    expect(Object.values(ESTADO_CONEXION).every((t) => !/[A-Z]{3}/.test(t))).toBe(true);
  });

  it("dice si ya hay una conexión con ese banco y país", () => {
    const hay = [
      { name: "BBVA", country: "ES", label: null },
      { name: "BBVA", country: "ES", label: "de mi pareja" },
      { name: "BBVA", country: "PT", label: null },
    ];
    expect(conexionesDe(hay, { name: "BBVA", country: "ES" })).toEqual([
      "BBVA",
      "BBVA · de mi pareja",
    ]);
    expect(conexionesDe(hay, { name: "Mock ASPSP", country: "ES" })).toEqual([]);
    expect(TEXTOS_BANCOS.yaConectado(["BBVA"])).toContain("Ya tienes BBVA");
    expect(TEXTOS_BANCOS.listaVieja("5 nov")).toContain("la lista guardada el 5 nov");
  });
});
