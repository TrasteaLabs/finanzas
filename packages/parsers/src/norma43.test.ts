import { describe, expect, it } from "vitest";
import {
  detect,
  Norma43Error,
  parseNorma43Accounts,
  parseStatement,
  parseStatementDetailed,
} from "./index";

// Ficheros sintéticos construidos según el estándar AEB (registros de 80 caracteres).
const pad = (s: string, n: number) => s.padEnd(n, " ").slice(0, n);
const num = (n: number, w: number) => String(n).padStart(w, "0");
const key = (cents: number) => (cents < 0 ? "1" : "2");

const h11 = (acc: string, initial: number, from = "260101", to = "260131") =>
  pad(`11${acc}${from}${to}${key(initial)}${num(Math.abs(initial), 14)}978 SINTETICO`, 80);

const r22 = (date: string, value: string, cents: number, common = "01", own = "002") =>
  pad(
    `22    0001${date}${value}${common}${own}${key(cents)}${num(Math.abs(cents), 14)}0000000001`,
    80,
  );

const r23 = (n: string, a: string, b = "") => pad(`23${n}${pad(a, 38)}${pad(b, 38)}`, 80);

interface Totals {
  debitCount: number;
  debit: number;
  creditCount: number;
  credit: number;
  final: number;
}
const f33 = (acc: string, t: Totals) =>
  pad(
    `33${acc}${num(t.debitCount, 5)}${num(t.debit, 14)}${num(t.creditCount, 5)}${num(t.credit, 14)}${key(t.final)}${num(Math.abs(t.final), 14)}978`,
    80,
  );
const end88 = (n: number) => pad(`88${"9".repeat(16)}${num(n, 6)}`, 80);

const ACC1 = "999900011111111111"; // banco 9999, oficina 0001, cuenta 1111111111
const ACC2 = "999900022222222222";
const GOOD: Totals = { debitCount: 2, debit: 5100, creditCount: 1, credit: 150000, final: 244900 };

const SINGLE = [
  h11(ACC1, 100000),
  r22("260105", "260106", -2550),
  r23("01", "COMPRA MERCADONA", "MADRID"),
  r23("02", "TARJETA 1234"),
  r22("260110", "260110", 150000),
  r22("260110", "260110", -2550),
  f33(ACC1, GOOD),
  end88(7),
];
const join = (lines: string[], eol = "\r\n") => lines.join(eol) + eol;
const replaceLine = (i: number, line: string) => {
  const lines = [...SINGLE];
  lines[i] = line;
  return join(lines);
};
const closed = (t: Totals) => join([h11(ACC1, 0), r22("260102", "260102", 0), f33(ACC1, t)]);

describe("Norma 43", () => {
  it("lee cuenta, movimientos con signo, fechas AAMMDD y conceptos 23 concatenados", () => {
    const [account] = parseNorma43Accounts(join(SINGLE));
    expect(account?.ref).toBe("9999-0001-1111111111");
    expect(account?.initialBalanceCents).toBe(100000);
    expect(account?.finalBalanceCents).toBe(244900);
    const ref = "9999-0001-1111111111";
    expect(account?.movements).toEqual([
      {
        date: "2026-01-05",
        valueDate: "2026-01-06",
        amountCents: -2550,
        description: "COMPRA MERCADONA MADRID TARJETA 1234",
        accountRef: ref,
      },
      {
        date: "2026-01-10",
        valueDate: "2026-01-10",
        amountCents: 150000,
        description: "Concepto 01-002",
        accountRef: ref,
      },
      {
        date: "2026-01-10",
        valueDate: "2026-01-10",
        amountCents: -2550,
        description: "Concepto 01-002",
        accountRef: ref,
      },
    ]);
  });

  it("se detecta y se parsea desde bytes latin1 (acentos y eñes) con saltos LF", () => {
    const lines = [...SINGLE];
    lines[2] = r23("01", "COMPRA PEÑÍSCOLA ÁRBOL");
    const bytes = Uint8Array.from(Buffer.from(join(lines, "\n"), "latin1"));
    expect(detect(bytes)).toBe("n43");
    expect(parseStatement(bytes)[0]?.description).toBe("COMPRA PEÑÍSCOLA ÁRBOL TARJETA 1234");
  });

  it("varias cuentas en un fichero: cada una con su saldo, sus movimientos y su referencia", () => {
    const text = join([
      h11(ACC1, 1000),
      r22("260102", "260102", 500),
      f33(ACC1, { debitCount: 0, debit: 0, creditCount: 1, credit: 500, final: 1500 }),
      h11(ACC2, -300),
      r22("260103", "260103", -200),
      f33(ACC2, { debitCount: 1, debit: 200, creditCount: 0, credit: 0, final: -500 }),
      end88(6),
    ]);
    const accounts = parseNorma43Accounts(text);
    expect(accounts.map((a) => [a.ref, a.initialBalanceCents, a.finalBalanceCents])).toEqual([
      ["9999-0001-1111111111", 1000, 1500],
      ["9999-0002-2222222222", -300, -500],
    ]);
    expect(parseStatement(text).map((m) => [m.accountRef, m.amountCents])).toEqual([
      ["9999-0001-1111111111", 500],
      ["9999-0002-2222222222", -200],
    ]);
  });

  it("descarta con aviso un movimiento de importe 0", () => {
    const text = join([
      h11(ACC1, 0),
      r22("260102", "260102", 0),
      r22("260102", "260102", 100),
      f33(ACC1, { debitCount: 0, debit: 0, creditCount: 2, credit: 100, final: 100 }),
      end88(5),
    ]);
    const result = parseStatementDetailed(text);
    expect(result.movements).toHaveLength(1);
    expect(result.warnings).toHaveLength(1);
  });

  describe("validación del registro 33", () => {
    const withTotals = (patch: Partial<Totals>) => replaceLine(6, f33(ACC1, { ...GOOD, ...patch }));

    it("acepta el fichero íntegro", () => {
      expect(() => parseNorma43Accounts(withTotals({}))).not.toThrow();
    });
    it("lanza si el total al haber está manipulado", () => {
      expect(() => parseNorma43Accounts(withTotals({ credit: 150001 }))).toThrow(Norma43Error);
      expect(() => parseNorma43Accounts(withTotals({ credit: 150001 }))).toThrow(/total al haber/);
    });
    it("lanza si el total al debe, o el número de apuntes, no cuadra", () => {
      expect(() => parseNorma43Accounts(withTotals({ debit: 5000 }))).toThrow(/total al debe/);
      expect(() => parseNorma43Accounts(withTotals({ debitCount: 3 }))).toThrow(/al debe/);
      expect(() => parseNorma43Accounts(withTotals({ creditCount: 2 }))).toThrow(/al haber/);
    });
    it("lanza si el saldo final no sale de saldo inicial + haber - debe", () => {
      expect(() => parseNorma43Accounts(withTotals({ final: 244901 }))).toThrow(/saldo final/);
    });
    it("lanza si falta un movimiento respecto a lo declarado", () => {
      expect(() => parseNorma43Accounts(join(SINGLE.filter((_, i) => i !== 5)))).toThrow(
        /no cuadran/,
      );
    });
    it("un apunte de importe 0 con clave debe cuenta como debe, sin dar -0", () => {
      const zeroDebit = `${r22("260102", "260102", 0).slice(0, 27)}1${"0".repeat(14)}${"0".repeat(10)}`;
      const text = join([
        h11(ACC1, 0),
        pad(zeroDebit, 80),
        f33(ACC1, { debitCount: 1, debit: 0, creditCount: 0, credit: 0, final: 0 }),
      ]);
      const [account] = parseNorma43Accounts(text);
      expect(Object.is(account?.movements[0]?.amountCents, 0)).toBe(true);
      expect(Object.is(account?.initialBalanceCents, 0)).toBe(true);
      expect(parseStatementDetailed(text).warnings).toHaveLength(1);
    });
  });

  describe("ficheros mal formados", () => {
    it("rechaza divisas que no sean EUR", () => {
      expect(() =>
        parseNorma43Accounts(replaceLine(0, h11(ACC1, 100000).replace("978", "840"))),
      ).toThrow(/EUR/);
    });
    it("rechaza clave debe/haber, importes y fechas inválidos", () => {
      const line = r22("260105", "260106", -1);
      expect(() =>
        parseNorma43Accounts(replaceLine(1, `${line.slice(0, 27)}3${line.slice(28)}`)),
      ).toThrow(/clave debe\/haber/);
      expect(() =>
        parseNorma43Accounts(replaceLine(1, pad(`${line.slice(0, 28)}ABCDEFGHIJKLMN`, 80))),
      ).toThrow(/importe/);
      expect(() => parseNorma43Accounts(replaceLine(1, r22("261305", "260106", -1)))).toThrow(
        /fecha de operación inexistente/,
      );
      expect(() => parseNorma43Accounts(replaceLine(1, r22("26AB05", "260106", -1)))).toThrow(
        /línea 2/,
      );
    });
    it("un saldo inicial no numérico lanza con el número de línea", () => {
      const bad = h11(ACC1, 5).replace("00000000000005", "0000000000000X");
      expect(() => parseNorma43Accounts(replaceLine(0, bad))).toThrow(/línea 1/);
    });
    it("rechaza registros fuera de sitio o desconocidos", () => {
      const empty: Totals = { debitCount: 0, debit: 0, creditCount: 0, credit: 0, final: 0 };
      expect(() => parseNorma43Accounts(join([r22("260105", "260106", 1)]))).toThrow(/fuera de/);
      expect(() => parseNorma43Accounts(join([h11(ACC1, 0), r23("01", "x")]))).toThrow(/sin un/);
      expect(() => parseNorma43Accounts(join([r23("01", "x")]))).toThrow(/sin un/);
      expect(() => parseNorma43Accounts(join([f33(ACC1, empty)]))).toThrow(/sin cuenta/);
      expect(() => parseNorma43Accounts(join([h11(ACC1, 0), h11(ACC2, 0)]))).toThrow(/sin cerrar/);
      expect(() => parseNorma43Accounts(join([h11(ACC1, 0), end88(2)]))).toThrow(/sin cerrar/);
      expect(() => parseNorma43Accounts(join([...SINGLE, SINGLE[1] as string]))).toThrow(
        /después del registro 88/,
      );
      expect(() => parseNorma43Accounts(replaceLine(1, "77 raro"))).toThrow(/desconocido/);
    });
    it("rechaza un 33 de otra cuenta, un fichero truncado y uno sin cuentas", () => {
      expect(() => parseNorma43Accounts(replaceLine(6, f33(ACC2, GOOD)))).toThrow(/se abrió/);
      expect(() => parseNorma43Accounts(join(SINGLE.slice(0, 3)))).toThrow(/termina sin/);
      expect(() => parseNorma43Accounts("")).toThrow(/ninguna cuenta/);
      expect(() => parseNorma43Accounts(join([end88(1)]))).toThrow(/ninguna cuenta/);
    });
    it("ignora los registros 24 (equivalencia de divisa)", () => {
      const lines = [...SINGLE];
      lines.splice(4, 0, pad("24", 80));
      expect(parseNorma43Accounts(join(lines))[0]?.movements).toHaveLength(3);
    });
    it("rellena con espacios los registros que el editor dejó acortados", () => {
      const lines = SINGLE.map((l) => l.trimEnd());
      expect(parseNorma43Accounts(join(lines))[0]?.movements).toHaveLength(3);
    });
  });

  it("no confunde otros ficheros con un Norma 43", () => {
    expect(detect("Fecha;Importe\n1;2")).toBeUndefined();
    expect(detect(new Uint8Array([1, 2, 3]))).toBeUndefined();
    expect(detect("")).toBeUndefined();
    expect(() => parseStatement("no soy un extracto")).toThrow(/no reconocido/);
    expect(() => parseStatement("x", "inexistente")).toThrow(/desconocido/);
  });
});
