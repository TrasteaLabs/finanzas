import { describe, expect, it } from "vitest";
import { AmountFormat, CsvImportConfig, DateFormat } from "./import-config";

const myinvestor = {
  id: "csv-myinvestor",
  bank: "MyInvestor",
  delimiter: ";",
  encoding: "utf-8",
  headerRow: 0,
  columns: {
    date: "Fecha de operación",
    valueDate: "Fecha de valor",
    description: "Concepto",
    amount: "Importe",
    currency: "Divisa",
  },
  dateFormat: "DD/MM/YYYY",
  amountFormat: { decimalSeparator: ",", thousandsSeparator: "." },
};

describe("CsvImportConfig", () => {
  it("acepta una configuración de banco con columnas por nombre", () => {
    const c = CsvImportConfig.parse(myinvestor);
    expect(c.amountFormat.negate).toBe(false);
    expect(c.columns.description).toBe("Concepto");
  });

  it("acepta columnas por índice y descripción repartida en varias columnas", () => {
    const c = CsvImportConfig.parse({
      ...myinvestor,
      delimiter: "\t",
      encoding: "latin1",
      headerRow: 3,
      columns: { date: 0, description: [2, "Observaciones"], amount: 4, balance: 5 },
    });
    expect(c.columns.description).toEqual([2, "Observaciones"]);
  });

  it("acepta debe y haber en columnas separadas en lugar de importe", () => {
    const { amount: _amount, ...columns } = myinvestor.columns;
    const c = CsvImportConfig.safeParse({
      ...myinvestor,
      columns: { ...columns, debit: "Cargo", credit: "Abono" },
    });
    expect(c.success).toBe(true);
  });

  it("exige exactamente una forma de leer el importe", () => {
    const { amount: _amount, ...columns } = myinvestor.columns;
    expect(CsvImportConfig.safeParse({ ...myinvestor, columns }).success).toBe(false);
    expect(
      CsvImportConfig.safeParse({
        ...myinvestor,
        columns: { ...myinvestor.columns, debit: "Cargo", credit: "Abono" },
      }).success,
    ).toBe(false);
    expect(
      CsvImportConfig.safeParse({ ...myinvestor, columns: { ...columns, debit: "Cargo" } }).success,
    ).toBe(false);
  });

  it("rechaza separadores, codificaciones y filas de cabecera inválidos", () => {
    expect(CsvImportConfig.safeParse({ ...myinvestor, delimiter: ";;" }).success).toBe(false);
    expect(CsvImportConfig.safeParse({ ...myinvestor, encoding: "utf-16" }).success).toBe(false);
    expect(CsvImportConfig.safeParse({ ...myinvestor, headerRow: -1 }).success).toBe(false);
    expect(CsvImportConfig.safeParse({ ...myinvestor, id: "" }).success).toBe(false);
  });

  it("acepta un libro xlsx localizado por columnas requeridas, y rellena los valores por defecto", () => {
    const { delimiter: _d, headerRow: _h, ...rest } = myinvestor;
    const c = CsvImportConfig.parse({
      ...rest,
      format: "xlsx",
      requiredColumns: ["Fecha", "Concepto", "Importe"],
      order: "newest-first",
    });
    expect(c.format).toBe("xlsx");
    expect(c.requiredColumns).toEqual(["Fecha", "Concepto", "Importe"]);
    expect(c.currency).toBe("EUR");
    expect(CsvImportConfig.parse(myinvestor).format).toBe("csv");
    expect(CsvImportConfig.parse(myinvestor).order).toBe("oldest-first");
  });

  it("un CSV necesita delimitador y toda configuración, una forma de hallar la cabecera", () => {
    const { delimiter: _d, ...noDelimiter } = myinvestor;
    expect(CsvImportConfig.safeParse(noDelimiter).success).toBe(false);
    const { headerRow: _h, ...noHeader } = myinvestor;
    expect(CsvImportConfig.safeParse(noHeader).success).toBe(false);
    expect(CsvImportConfig.safeParse({ ...noHeader, requiredColumns: [] }).success).toBe(false);
  });

  it("rechaza claves desconocidas para cazar erratas en los JSON", () => {
    expect(CsvImportConfig.safeParse({ ...myinvestor, delimitter: ";" }).success).toBe(false);
  });
});

describe("AmountFormat", () => {
  it("no admite el mismo separador para decimales y miles", () => {
    expect(AmountFormat.safeParse({ decimalSeparator: ",", thousandsSeparator: "," }).success).toBe(
      false,
    );
    expect(AmountFormat.parse({ decimalSeparator: "." }).thousandsSeparator).toBe("");
  });
});

describe("DateFormat", () => {
  it("enumera los formatos admitidos", () => {
    expect(DateFormat.safeParse("YYYY-MM-DD").success).toBe(true);
    expect(DateFormat.safeParse("MM/DD/YYYY").success).toBe(false);
  });
});
