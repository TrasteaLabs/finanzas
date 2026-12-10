import { CsvImportConfig } from "@finanzas/schema";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  detect,
  fingerprint,
  fingerprints,
  parseStatement,
  parseStatementDetailed,
} from "../index";
import { isXlsx, readXlsxRows } from "../xlsx";
import { findHeaderRow, makeDateReader, matchScore, parseWithConfig, readRows } from "./generic";

const utf8 = (s: string) => Uint8Array.from(Buffer.from(s, "utf8"));

const MYINVESTOR_HEADER = "Fecha de operación;Fecha de valor;Concepto;Importe;Divisa";
const csv = (...rows: string[]) => `${[MYINVESTOR_HEADER, ...rows].join("\r\n")}\r\n`;

/** Construye un .xlsx mínimo con las filas dadas (texto en inlineStr, números como tales). */
function makeXlsx(rows: Array<Array<string | number>>, shared = false): Uint8Array {
  const strings: string[] = [];
  const cols = "ABCDEFGHIJ";
  const sheetRows = rows
    .map((row, r) => {
      const cells = row
        .map((v, c) => {
          const ref = `${cols[c]}${r + 1}`;
          if (typeof v === "number") return `<c r="${ref}"><v>${v}</v></c>`;
          if (v === "") return `<c r="${ref}" s="1"/>`;
          if (shared) {
            strings.push(v);
            return `<c r="${ref}" t="s"><v>${strings.length - 1}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
  const files: Record<string, Uint8Array> = {
    "xl/worksheets/sheet1.xml": strToU8(
      `<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`,
    ),
  };
  if (shared) {
    files["xl/sharedStrings.xml"] = strToU8(
      `<sst>${strings.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`,
    );
  }
  return zipSync(files);
}

describe("lector de CSV con configuración (MyInvestor)", () => {
  it("lee en orden cronológico, con importes españoles, fechas dd/MM/yyyy y UTF-8", () => {
    const result = parseStatementDetailed(
      utf8(
        csv(
          "02/01/2026;03/01/2026;Café Ñandú;-1.234,50;EUR",
          "01/01/2026;01/01/2026;Nómina;25;EUR",
        ),
      ),
    );
    expect(result.parserId).toBe("myinvestor");
    expect(result.movements).toEqual([
      { date: "2026-01-01", valueDate: "2026-01-01", amountCents: 2500, description: "Nómina" },
      {
        date: "2026-01-02",
        valueDate: "2026-01-03",
        amountCents: -123450,
        description: "Café Ñandú",
      },
    ]);
  });

  it("acepta UTF-8 con y sin BOM, y un string ya decodificado", () => {
    const body = csv("01/01/2026;01/01/2026;Hola;1,00;EUR");
    const withBom = Uint8Array.from(Buffer.from(`﻿${body}`, "utf8"));
    expect(parseStatement(withBom)).toHaveLength(1);
    expect(parseStatement(utf8(body))).toHaveLength(1);
    expect(parseStatement(`﻿${body}`)).toHaveLength(1);
  });

  it("respeta comillas, separadores y saltos de línea dentro de un campo", () => {
    const [m] = parseStatement(csv('01/01/2026;01/01/2026;"Pago; ""raro""\ncon salto";-2,00;EUR'));
    expect(m?.description).toBe('Pago; "raro" con salto');
  });

  it("ignora filas vacías y avisa del importe 0", () => {
    const result = parseStatementDetailed(
      csv("", "01/01/2026;01/01/2026;Cero;0,00;EUR", "01/01/2026;01/01/2026;Uno;1,00;EUR"),
    );
    expect(result.movements.map((m) => m.description)).toEqual(["Uno"]);
    expect(result.warnings).toEqual(["Movimiento de importe 0 ignorado: 2026-01-01 Cero"]);
  });

  it("indica la fila del error: fecha, importe o divisa inválidos", () => {
    expect(() => parseStatement(csv("31/02/2026;01/01/2026;X;1;EUR"), "myinvestor")).toThrow(
      /fila 2.*inexistente/,
    );
    expect(() => parseStatement(csv("01/01/2026;01/01/2026;X;abc;EUR"), "myinvestor")).toThrow(
      /fila 2.*Importe no reconocido/,
    );
    expect(() => parseStatement(csv("01/01/2026;01/01/2026;X;1;USD"), "myinvestor")).toThrow(
      /divisa "USD"/,
    );
    expect(() => parseStatement(csv("2026-01-01;01/01/2026;X;1;EUR"), "myinvestor")).toThrow(
      /Fecha no reconocida/,
    );
  });

  it("no detecta un CSV de otra estructura y no confunde xlsx con csv", () => {
    expect(detect("a;b;c\n1;2;3\n")).toBeUndefined();
    expect(detect(makeXlsx([["x"]]))).toBeUndefined();
    expect(() => parseStatement(makeXlsx([["x"]]), "myinvestor")).toThrow(/no es csv/);
    expect(() => parseStatement("a;b", "myinvestor")).toThrow(/cabecera/);
  });
});

describe("motor definido por configuración", () => {
  const base = CsvImportConfig.parse({
    id: "prueba",
    bank: "Prueba",
    format: "csv",
    delimiter: ",",
    encoding: "latin1",
    requiredColumns: ["fecha", "texto", "cantidad"],
    columns: {
      date: "fecha",
      description: ["texto", "extra"],
      amount: "cantidad",
      balance: "saldo",
      externalId: "ref",
    },
    dateFormat: "DD/MM/YY",
    amountFormat: { decimalSeparator: ".", thousandsSeparator: "," },
    order: "oldest-first",
  });

  it("admite otro separador, otra codificación, otro formato de fecha e importe", () => {
    const text =
      'fecha,texto,extra,cantidad,saldo,ref\n04/03/26,Café,Café,"-1,234.50","10,000.00",R1\n05/03/26,Otro,,2,,\n';
    const bytes = Uint8Array.from(Buffer.from(text, "latin1"));
    expect(parseWithConfig(bytes, base)).toEqual([
      {
        date: "2026-03-04",
        amountCents: -123450,
        description: "Café",
        balanceAfterCents: 1000000,
        externalId: "R1",
      },
      { date: "2026-03-05", amountCents: 200, description: "Otro" },
    ]);
  });

  it("une las columnas de concepto sin repetir ni dejar vacías", () => {
    const text =
      "fecha,texto,extra,cantidad,saldo,ref\n04/03/26,Tienda, TIENDA ,1,,\n04/03/26,Tienda,Pedido  7,1,,\n";
    expect(parseWithConfig(text, base).map((m) => m.description)).toEqual([
      "Tienda",
      "Tienda · Pedido 7",
    ]);
  });

  it("falla con una configuración inconsistente", () => {
    const noCsv = { ...base, delimiter: undefined };
    expect(() => readRows("x", noCsv)).toThrow(/delimiter/);
    expect(matchScore("x", noCsv)).toBe(0);
    expect(() => makeDateReader("dd/MM")).toThrow(/incompleto/);
    expect(() =>
      parseWithConfig("fecha,texto,cantidad\n", {
        ...base,
        columns: { ...base.columns, date: "no" },
      }),
    ).toThrow(/Falta la columna "no"/);
    expect(findHeaderRow([["a"]], base)).toBe(-1);
  });

  it("localiza la cabecera por headerRow, con columnas por índice y cargo/abono separados", () => {
    const config = CsvImportConfig.parse({
      id: "indices",
      bank: "Prueba",
      delimiter: ";",
      encoding: "windows-1252",
      headerRow: 2,
      columns: { date: 0, description: [1, "nota"], debit: 2, credit: 3, balance: 5 },
      dateFormat: "DD/MM/YYYY",
      amountFormat: { decimalSeparator: ",", thousandsSeparator: "." },
    });
    const text = [
      "Extracto de prueba;;;;",
      ";;;;",
      "fecha;concepto;cargo;abono;nota;saldo",
      "01/02/2026;Recibo;12,50;;luz;100,00",
      "02/02/2026;Nómina;;1.500,00;;1.600,00",
      "",
    ].join("\n");
    const bytes = Uint8Array.from(Buffer.from(text, "latin1"));
    expect(matchScore(bytes, config)).toBe(0); // sin requiredColumns no se autodetecta
    expect(parseWithConfig(bytes, config)).toEqual([
      {
        date: "2026-02-01",
        amountCents: -1250,
        description: "Recibo · luz",
        balanceAfterCents: 10000,
      },
      { date: "2026-02-02", amountCents: 150000, description: "Nómina", balanceAfterCents: 160000 },
    ]);
    expect(() => parseWithConfig("solo una fila\n", config)).toThrow(/cabecera/);
  });

  it("cambia el signo cuando el banco da los cargos en positivo", () => {
    const config = CsvImportConfig.parse({
      ...base,
      amountFormat: { decimalSeparator: ".", thousandsSeparator: "", negate: true },
    });
    const text = "fecha,texto,extra,cantidad,saldo,ref\n04/03/26,Café,,3.20,,\n";
    expect(parseWithConfig(text, config)).toEqual([
      { date: "2026-03-04", amountCents: -320, description: "Café" },
    ]);
  });

  it("makeDateReader entiende varios formatos", () => {
    expect(makeDateReader("dd/MM/yyyy")("05/01/2026")).toBe("2026-01-05");
    expect(makeDateReader("yyyy-MM-dd")("2026-01-05")).toBe("2026-01-05");
    expect(makeDateReader("dd.MM.yy")("05.01.26")).toBe("2026-01-05");
  });
});

describe("lector de xlsx", () => {
  it("lee texto compartido, inline, números sin pasar por float, huecos y entidades XML", () => {
    const bytes = makeXlsx(
      [
        ["", "A &amp; B", 1457.5],
        ["x", "", "y"],
      ],
      true,
    );
    expect(isXlsx(bytes)).toBe(true);
    // El número va como texto del XML; el texto compartido se resuelve por índice.
    expect(readXlsxRows(bytes)).toEqual([
      ["", "A & B", "1457.5"],
      ["x", "", "y"],
    ]);
  });

  it("decodifica entidades y une el texto enriquecido, ignorando la fonética", () => {
    const sheet = `<worksheet><sheetData><row r="1"><c r="B1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>&#xE1;&#65;&lt;</t></is></c><c r="D1" t="str"><v>f&apos;x</v></c><c r="E1"/><c r="F1" t="s"><v>9</v></c></row></sheetData></worksheet>`;
    const shared = `<sst><si><r><t>Ho</t></r><r><t xml:space="preserve">la </t></r><rPh><t>x</t></rPh><t/></si></sst>`;
    const bytes = zipSync({
      "xl/worksheets/sheet1.xml": strToU8(sheet),
      "xl/sharedStrings.xml": strToU8(shared),
    });
    expect(readXlsxRows(bytes)).toEqual([["", "Hola ", "áA<", "f'x", "", ""]]);
  });

  it("sin hojas lanza; sin sharedStrings funciona; un string no es xlsx", () => {
    expect(() => readXlsxRows(zipSync({ "otro.txt": strToU8("x") }))).toThrow(/no tiene hojas/);
    expect(readXlsxRows(makeXlsx([["a", 2]]))).toEqual([["a", "2"]]);
    expect(isXlsx(utf8("PK"))).toBe(false);
  });
});

describe("xlsx por configuración (BBVA)", () => {
  const header = [
    "",
    "F.Valor",
    "Fecha",
    "Concepto",
    "Movimiento",
    "Importe",
    "Divisa",
    "Disponible",
  ];
  it("importes numéricos con '.', dos columnas de concepto y orden de más nuevo a más antiguo", () => {
    const bytes = makeXlsx([
      ["", "Informe"],
      header,
      ["", "03/01/2026", "04/01/2026", "Bizum", "Cena", -10.5, "EUR", 989.5],
      ["", "02/01/2026", "02/01/2026", "Nomina", "Nomina", 1000, "EUR", 1000],
    ]);
    expect(detect(bytes)).toBe("bbva-cuenta");
    expect(parseStatement(bytes)).toEqual([
      {
        date: "2026-01-02",
        valueDate: "2026-01-02",
        amountCents: 100000,
        description: "Nomina",
        balanceAfterCents: 100000,
      },
      {
        date: "2026-01-04",
        valueDate: "2026-01-03",
        amountCents: -1050,
        description: "Bizum · Cena",
        balanceAfterCents: 98950,
      },
    ]);
  });

  it("date es la 'Fecha' (liquidación) y valueDate la 'F.Valor', también con la misma Fecha y distinta F.Valor", () => {
    const bytes = makeXlsx([
      header,
      ["", "05/01/2026", "07/01/2026", "Recibo", "Luz", -30, "EUR", 940],
      ["", "06/01/2026", "07/01/2026", "Pago con tarjeta", "Cafe", -30, "EUR", 970],
      ["", "02/01/2026", "02/01/2026", "Nomina", "Nomina", 1000, "EUR", 1000],
    ]);
    const movements = parseStatement(bytes);
    expect(movements.map((m) => [m.date, m.valueDate])).toEqual([
      ["2026-01-02", "2026-01-02"],
      ["2026-01-07", "2026-01-06"],
      ["2026-01-07", "2026-01-05"],
    ]);
    // Mismo día e importe: las huellas siguen siendo distintas.
    const prints = fingerprints("bbva", movements);
    expect(new Set(prints).size).toBe(3);
  });

  it("el PIAS (importe '50,00 €', sin saldo) se atribuye a su configuración, no a la de la cuenta", () => {
    const bytes = makeXlsx([
      ["", "Fecha", "Concepto", "Importe"],
      ["", "05/01/2026", "APORT. PERIOD.", "1.050,00 €"],
    ]);
    expect(detect(bytes)).toBe("bbva-pias");
    expect(parseStatement(bytes)[0]?.amountCents).toBe(105000);
  });

  it("una celda numérica del PIAS (1250.5) no se confunde con miles: sale 125050 céntimos", () => {
    const bytes = makeXlsx([
      ["", "Fecha", "Concepto", "Importe"],
      ["", "05/01/2026", "APORT.", 1250.5],
    ]);
    expect(parseStatement(bytes)[0]?.amountCents).toBe(125050);
  });
});

describe("huellas y movimientos idénticos el mismo día", () => {
  const cafe = { date: "2026-01-10", amountCents: -150, description: "Cafetería Sol" };

  it("la misma operación da la misma huella; cambiar cuenta, fecha o importe la cambia", () => {
    expect(fingerprint("a", cafe)).toBe(
      fingerprint("a", { ...cafe, description: "CAFETERIA  SOL" }),
    );
    expect(fingerprint("a", cafe)).not.toBe(fingerprint("b", cafe));
    expect(fingerprint("a", cafe)).not.toBe(fingerprint("a", { ...cafe, date: "2026-01-11" }));
    expect(fingerprint("a", cafe)).toMatch(/^[0-9a-f]{14}$/);
  });

  it("dos cafés idénticos sin saldo NO son duplicados: los distingue el orden dentro del día", () => {
    const [h1, h2] = fingerprints("a", [cafe, cafe]);
    expect(h1).not.toBe(h2);
    // Reimportar el mismo fichero reproduce las mismas huellas (idempotente).
    expect(fingerprints("a", [cafe, cafe])).toEqual([h1, h2]);
  });

  it("un fichero que se solapa con otro reutiliza las huellas de los días completos", () => {
    const otro = { ...cafe, date: "2026-01-09", description: "Otro" };
    const viejo = fingerprints("a", [otro, cafe, cafe]);
    const nuevo = fingerprints("a", [cafe, cafe, { ...otro, date: "2026-01-12" }]);
    expect(nuevo.slice(0, 2)).toEqual(viejo.slice(1, 3));
  });

  it("con saldo posterior los distingue el saldo", () => {
    const a = { ...cafe, balanceAfterCents: 1000 };
    const b = { ...cafe, balanceAfterCents: 850 };
    expect(fingerprint("x", a)).not.toBe(fingerprint("x", b));
    expect(fingerprints("x", [b, a])).toEqual([fingerprint("x", b), fingerprint("x", a)]);
  });

  it("con saldo, si vuelve al mismo valor el mismo día (-10, +10, -10) no chocan", () => {
    const pago = { date: "2026-01-10", amountCents: -1000, balanceAfterCents: 9000 };
    const day = [
      { ...pago, description: "Bizum enviado" },
      { date: "2026-01-10", amountCents: 1000, balanceAfterCents: 10000, description: "Devuelto" },
      { ...pago, description: "Otro bizum" },
    ];
    const fps = fingerprints("x", day);
    expect(new Set(fps).size).toBe(3);
    expect(fps[0]).toBe(fingerprint("x", day[0] as (typeof day)[0]));
    // Con otro texto (la otra descarga de BBVA) salen las mismas.
    expect(
      fingerprints(
        "x",
        day.map((m) => ({ ...m, description: "X" })),
      ),
    ).toEqual(fps);
  });

  it("con saldo posterior el texto no cuenta: BBVA describe distinto el mismo movimiento", () => {
    const a = { ...cafe, balanceAfterCents: 1000 };
    expect(fingerprint("x", a)).toBe(fingerprint("x", { ...a, description: "Otro concepto" }));
    expect(fingerprint("x", a)).not.toBe(fingerprint("x", { ...a, amountCents: -151 }));
    // Sin saldo, el texto sí distingue.
    expect(fingerprint("x", cafe)).not.toBe(fingerprint("x", { ...cafe, description: "Otro" }));
  });

  it("MyInvestor real: los movimientos repetidos del mismo día conservan huellas distintas", () => {
    const text = csv(
      "09/10/2026;09/10/2026;PROMOCION AMIGO ANF;-4,75;EUR",
      "09/10/2026;09/10/2026;PROMOCION AMIGO ANF;-4,75;EUR",
    );
    const fps = fingerprints("acc", parseStatement(text));
    expect(new Set(fps).size).toBe(2);
  });
});
