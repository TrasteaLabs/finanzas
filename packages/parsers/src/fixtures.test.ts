import { readFileSync } from "node:fs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { detect, fingerprints, parseStatementDetailed } from "./index";

const DIR = new URL("../../../fixtures/inventados/", import.meta.url);
const read = (name: string) => new Uint8Array(readFileSync(new URL(name, DIR)));

const CASES = [
  {
    file: "Movimientos cuenta personal ES0099990001000000000001.xlsx",
    parser: "bbva-cuenta",
    count: 834,
    sum: 295819,
    first: {
      date: "2025-08-18",
      valueDate: "2025-08-17",
      amountCents: -6825,
      description: "Moda urbana · Pago con tarjeta",
      balanceAfterCents: 378385,
    },
    last: {
      date: "2026-10-30",
      valueDate: "2026-10-30",
      amountCents: 2485,
      description: "Bizum · Solicitud recibida: gasto fruteria la huerta villanueva es",
      balanceAfterCents: 681029,
    },
  },
  {
    file: "Movimientos cuenta ahorro compartida ES0099990001000000000002.xlsx",
    parser: "bbva-cuenta",
    count: 59,
    sum: 245037,
    first: {
      date: "2024-09-06",
      valueDate: "2024-09-06",
      amountCents: 6500,
      description: "Traspaso desde cuenta · Ahorro",
      balanceAfterCents: 67750,
    },
    last: {
      date: "2026-10-17",
      valueDate: "2026-10-17",
      amountCents: 5500,
      description: "Transferencia recibida · Ahorro",
      balanceAfterCents: 306287,
    },
  },
  {
    file: "Movimientos PIAS Ahorro.xlsx",
    parser: "bbva-pias",
    count: 8,
    sum: 60000,
    first: { date: "2026-02-16", amountCents: 7500, description: "APORT. PERIOD." },
    last: { date: "2026-09-15", amountCents: 7500, description: "APORT. PERIOD." },
  },
  {
    file: "Movimientos Mi Cuenta MyInvestor ES0099990002000000000003.csv",
    parser: "myinvestor",
    count: 64,
    sum: 52602,
    first: {
      date: "2025-10-08",
      valueDate: "2025-10-08",
      amountCents: 15000,
      description: "INVERSION",
    },
    last: {
      date: "2026-10-26",
      valueDate: "2026-10-25",
      amountCents: 8,
      description: "PERIODO 25/09/2026 25/10/2026",
    },
  },
];

describe.each(CASES)("fixture $file", (c) => {
  const bytes = read(c.file);
  const result = parseStatementDetailed(bytes);

  it("se detecta con el parser esperado", () => {
    expect(detect(bytes)).toBe(c.parser);
    expect(result.parserId).toBe(c.parser);
    expect(parseStatementDetailed(bytes, c.parser).movements).toEqual(result.movements);
  });
  it("número de movimientos, primero, último y suma total", () => {
    expect(result.movements).toHaveLength(c.count);
    expect(result.movements[0]).toEqual(c.first);
    expect(result.movements.at(-1)).toEqual(c.last);
    expect(result.movements.reduce((s, m) => s + m.amountCents, 0)).toBe(c.sum);
    expect(result.warnings).toEqual([]);
  });
  it("va en orden cronológico y, si trae saldo, la cadena de saldos cuadra al céntimo", () => {
    const m = result.movements;
    for (let i = 1; i < m.length; i++) {
      const prev = m[i - 1]?.balanceAfterCents;
      const cur = m[i];
      if (prev !== undefined && cur?.balanceAfterCents !== undefined) {
        expect(cur.balanceAfterCents).toBe(prev + cur.amountCents);
      }
    }
  });
  it("las huellas son únicas y estables", () => {
    const fps = fingerprints("acc", result.movements);
    expect(new Set(fps).size).toBe(fps.length);
    expect(fingerprints("acc", result.movements)).toEqual(fps);
  });
});

describe("BBVA descargado por fechas (cabecera «Fecha valor» en vez de «F.Valor»)", () => {
  const original = read("Movimientos cuenta personal ES0099990001000000000001.xlsx");
  const parts = unzipSync(original);
  const renamed: Record<string, Uint8Array> = {};
  for (const [name, data] of Object.entries(parts)) {
    renamed[name] = name.endsWith(".xml")
      ? strToU8(strFromU8(data).replaceAll(">F.Valor<", ">Fecha valor<"))
      : data;
  }
  const bytes = zipSync(renamed);

  it("se lee como cuenta de BBVA, con fecha valor y saldo, y no como el PIAS", () => {
    expect(detect(bytes)).toBe("bbva-cuenta-fecha-valor");
    expect(parseStatementDetailed(bytes).movements).toEqual(
      parseStatementDetailed(original).movements,
    );
  });
  it("da las mismas huellas aunque cambie el texto: reimportar no duplica", () => {
    const moved = parseStatementDetailed(bytes).movements.map((m) => ({
      ...m,
      description: `${m.description} (otro texto)`,
    }));
    expect(fingerprints("acc", moved)).toEqual(
      fingerprints("acc", parseStatementDetailed(original).movements),
    );
  });
});

describe("saldos.json", () => {
  it("el saldo del último movimiento coincide con el de las cuentas BBVA", () => {
    const saldos = JSON.parse(readFileSync(new URL("saldos.json", DIR), "utf8")) as Record<
      string,
      { saldoCents: number }
    >;
    for (const c of CASES.filter((x) => x.parser === "bbva-cuenta")) {
      expect(c.last.balanceAfterCents).toBe(saldos[c.file]?.saldoCents);
    }
  });
});
