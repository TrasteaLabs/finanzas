import { describe, expect, it } from "vitest";
import { marcaDe, palabrasDe } from "./casar";

describe("palabrasDe", () => {
  it("quita tildes, signos, números y sufijos de empresa", () => {
    expect(palabrasDe("*NETFLIX.COM 12345")).toEqual(["netflix"]);
    expect(palabrasDe("Iberdrola España, S.A.")).toEqual(["iberdrola"]);
    expect(palabrasDe("Mc Donald's SL")).toEqual(["mc", "donalds"]);
  });
});

describe("marcaDe", () => {
  it("casa por la clave, con mayúsculas, tildes y signos", () => {
    expect(marcaDe("Netflix")?.title).toBe("Netflix");
    expect(marcaDe("SPOTIFY AB")?.title).toBe("Spotify");
    expect(marcaDe("*Uber 1234")?.title).toBe("Uber");
    expect(marcaDe("Netflix.com")?.title).toBe("Netflix");
  });

  it("casa si la marca está al principio o en cualquier palabra", () => {
    expect(marcaDe("Movistar Fusión")?.title).toBe("Movistar");
    expect(marcaDe("Pago con tarjeta Lidl Madrid")?.title).toBe("Lidl");
  });

  it("usa los alias de varias palabras", () => {
    expect(marcaDe("Apple TV+")?.title).toBe("Apple TV");
    expect(marcaDe("HBO Max")?.title).toBe("Max");
    expect(marcaDe("Just Eat España")?.title).toBe("Just Eat");
    expect(marcaDe("Paramount Plus")?.title).toBe("Paramount+");
    expect(marcaDe("McDonald's")?.title).toBe("McDonald's");
    expect(marcaDe("Mc Donalds")?.title).toBe("McDonald's");
  });

  it("prefiere la frase más larga a la palabra suelta", () => {
    expect(marcaDe("Apple Music")?.title).toBe("Apple Music");
    expect(marcaDe("Apple Store")?.title).toBe("Apple");
  });

  it("no casa por trozos de palabra (falsos positivos)", () => {
    expect(marcaDe("Máxima")).toBeNull();
    expect(marcaDe("Maximo Dutti")).toBeNull();
    expect(marcaDe("Ingreso nómina")).toBeNull();
    expect(marcaDe("Uberaba")).toBeNull();
    expect(marcaDe("Netflixeando")).toBeNull();
  });

  it("devuelve null si no hay marca o el nombre está vacío", () => {
    expect(marcaDe("Comunidad de propietarios")).toBeNull();
    expect(marcaDe("Alquiler")).toBeNull();
    expect(marcaDe("")).toBeNull();
    expect(marcaDe("1234 SL")).toBeNull();
  });

  it("una frase de varias palabras sin alias no casa pegada", () => {
    expect(marcaDe("net flix")).toBeNull();
  });
});
