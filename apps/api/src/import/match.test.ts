import { describe, expect, it } from "vitest";
import type { ManifestAccount } from "./manifest";
import { accountForRef, accountForStatement, ibanRef } from "./match";

const account = (over: Partial<ManifestAccount> & { id: string }): ManifestAccount => ({
  name: over.id,
  type: "ASSET",
  openingDate: "2026-01-01",
  openingBalanceCents: 0,
  openingSource: { kind: "independent", note: "prueba" },
  files: [],
  ...over,
});

const BBVA = ["bbva-cuenta", "bbva-cuenta-fecha-valor", "n43"];
const personal = account({
  id: "bbva-personal",
  iban: "ES0099990001000000000001",
  parsers: BBVA,
});
const ahorro = account({ id: "bbva-ahorro", digits: "0002", parsers: BBVA });
const pias = account({ id: "bbva-pias", parsers: ["bbva-pias"] });
const efectivo = account({ id: "efectivo" });
const manifest = (...accounts: ManifestAccount[]) => ({ version: 1 as const, accounts });

describe("ibanRef", () => {
  it("de un IBAN español sale la referencia de Norma 43 (banco-oficina-cuenta)", () => {
    expect(ibanRef("ES0021000418450200051332")).toBe("2100-0418-0200051332");
  });
  it("de otro país, ninguna", () => {
    expect(ibanRef("DE89370400440532013000")).toBeUndefined();
  });
});

describe("accountForStatement: a qué cuenta va un extracto sin elegirla", () => {
  it("la que lista el fichero en el manifiesto manda", () => {
    const m = manifest(account({ id: "x", files: ["a.xlsx"], parsers: BBVA }), personal);
    expect(accountForStatement(m, "a.xlsx", "bbva-cuenta")?.id).toBe("x");
  });

  it("por el IBAN del nombre del fichero, con espacios o sin ellos", () => {
    const m = manifest(personal, ahorro);
    expect(
      accountForStatement(m, "Movimientos cuenta ES0099990001000000000001.xlsx", "bbva-cuenta")?.id,
    ).toBe("bbva-personal");
    expect(accountForStatement(m, "es00 9999 0001 0000 0000 0001.xlsx", "bbva-cuenta")?.id).toBe(
      "bbva-personal",
    );
  });

  it("por los últimos dígitos, si un número del nombre acaba en ellos", () => {
    const m = manifest(personal, ahorro);
    expect(
      accountForStatement(m, "Movimientos ES0099990001000000000002.xlsx", "bbva-cuenta")?.id,
    ).toBe("bbva-ahorro");
    expect(accountForStatement(m, "cuenta 0002.xlsx", "bbva-cuenta")?.id).toBe("bbva-ahorro");
  });

  it("un IBAN que no es de ninguna cuenta no se adivina, aunque el formato sea de una sola", () => {
    const m = manifest(account({ id: "solo", parsers: BBVA }), pias);
    expect(
      accountForStatement(m, "Movimientos ES0099990001000000000009.xlsx", "bbva-cuenta"),
    ).toBeUndefined();
  });

  it("dos cuentas que acaban igual: no se adivina", () => {
    const m = manifest(
      account({ id: "a", digits: "1234", parsers: BBVA }),
      account({ id: "b", digits: "991234", parsers: BBVA }),
    );
    expect(accountForStatement(m, "extracto 0000991234.xlsx", "bbva-cuenta")).toBeUndefined();
  });

  it("sin nada en el nombre, por el formato si solo una cuenta lo admite", () => {
    const m = manifest(personal, ahorro, pias, efectivo);
    expect(accountForStatement(m, "Movimientos PIAS Ahorro.xlsx", "bbva-pias")?.id).toBe(
      "bbva-pias",
    );
    // Dos cuentas de BBVA admiten el formato: hay que elegir.
    expect(accountForStatement(m, "movimientos.xlsx", "bbva-cuenta")).toBeUndefined();
  });

  it("los dígitos se buscan en cada número del nombre por separado", () => {
    const m = manifest(account({ id: "a", digits: "2025", parsers: BBVA }), personal);
    expect(accountForStatement(m, "extracto 2025.xlsx", "bbva-cuenta")?.id).toBe("a");
    expect(accountForStatement(m, "extracto 12-2025.xlsx", "bbva-cuenta")?.id).toBe("a");
    expect(accountForStatement(m, "extracto 20251.xlsx", "bbva-cuenta")).toBeUndefined();
  });

  it("una fecha del nombre no es la cola de una cuenta: solo un número suelto igual o uno de cuenta", () => {
    const m = manifest(account({ id: "a", digits: "1125", parsers: BBVA }), personal);
    expect(accountForStatement(m, "movimientos_20261125.xlsx", "bbva-cuenta")).toBeUndefined();
    expect(accountForStatement(m, "movimientos 0099990001001125.xlsx", "bbva-cuenta")?.id).toBe(
      "a",
    );
  });

  it("un número que no es de nadie (una fecha) no impide reconocerlo por el formato", () => {
    expect(accountForStatement(manifest(pias, efectivo), "PIAS 7777.xlsx", "bbva-pias")?.id).toBe(
      "bbva-pias",
    );
  });
});

describe("accountForRef: la cuenta de un Norma 43", () => {
  const m = manifest(
    account({ id: "manifiesto", accountRef: "0049-0001-0000000001", parsers: ["n43"] }),
    account({ id: "por-iban", iban: "ES0021000418450200051332", parsers: ["n43"] }),
    account({ id: "por-digitos", digits: "7788", parsers: ["n43"] }),
  );
  it("por su referencia del manifiesto, por el IBAN o por los últimos dígitos", () => {
    expect(accountForRef(m, "0049-0001-0000000001")?.id).toBe("manifiesto");
    expect(accountForRef(m, "2100-0418-0200051332")?.id).toBe("por-iban");
    expect(accountForRef(m, "0182-0001-0000007788")?.id).toBe("por-digitos");
    expect(accountForRef(m, "0182-0001-0000009999")).toBeUndefined();
  });
  it("si dos cuentas encajan, ninguna", () => {
    const twice = manifest(
      account({ id: "a", digits: "7788" }),
      account({ id: "b", digits: "07788" }),
    );
    expect(accountForRef(twice, "0182-0001-0000007788")).toBeUndefined();
  });
});
