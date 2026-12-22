/** Movimientos en CSV (encargo 010, P4; H17) con un libro inventado. */
import { JournalEntry } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { movement, openBillsDb, SAVINGS } from "../bills/test-support";
import type { Db } from "../db/db";
import { saveEntry } from "../import/ledger";
import { BANK } from "../loans/test-support";
import { CSV_HEADER, csvAmount, entriesCsv, textField } from "./csv";

let db: Db;
beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

const rows = (csv: string) => csv.slice(1).split("\r\n").slice(0, -1);

describe("csvAmount", () => {
  it("coma decimal, sin miles y con signo", () => {
    expect(csvAmount(-1250)).toBe("-12,50");
    expect(csvAmount(5)).toBe("0,05");
    expect(csvAmount(123_456_789)).toBe("1234567,89");
    expect(csvAmount(0)).toBe("0,00");
  });
});

describe("textField (011, H5)", () => {
  it("pone un apóstrofo delante de =, +, - y @", () => {
    expect(textField("=SUMA(A1)")).toBe("'=SUMA(A1)");
    expect(textField("+34 600")).toBe("'+34 600");
    expect(textField("-cmd")).toBe("'-cmd");
    expect(textField("@usuario")).toBe("'@usuario");
    expect(textField("-")).toBe("'-");
  });

  it("no toca lo demás y sigue entrecomillando", () => {
    expect(textField("Café")).toBe("Café");
    expect(textField("")).toBe("");
    expect(textField('=A;"B"')).toBe(`"'=A;""B"""`);
  });
});

describe("entriesCsv", () => {
  it("BOM, cabecera exacta, \r\n y una fila por movimiento con tilde y negativo", () => {
    movement(db, "2026-11-05", -1250, "Café del rincón", { category: "supermercado" });
    const csv = entriesCsv(db, {});
    expect(csv.startsWith("﻿")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    const lines = rows(csv);
    expect(lines[0]).toBe(CSV_HEADER.join(";"));
    expect(CSV_HEADER.join(";")).toBe("Fecha;Cuenta;Concepto;Categoría;Importe;Estado");
    expect(lines[1]).toBe(
      "2026-11-05;Cuenta del banco;Café del rincón;Supermercado;-12,50;Confirmado",
    );
  });

  it("un concepto con «;» o con comillas va entre comillas dobles", () => {
    movement(db, "2026-11-05", -100, "A;B");
    movement(db, "2026-11-06", -200, 'Dijo "hola"');
    const lines = rows(entriesCsv(db, {}));
    expect(lines).toContain('2026-11-06;Cuenta del banco;"Dijo ""hola""";;-2,00;Confirmado');
    expect(lines).toContain('2026-11-05;Cuenta del banco;"A;B";;-1,00;Confirmado');
  });

  it("los conceptos con =, +, - o @ delante llevan apóstrofo; el importe negativo no", () => {
    movement(db, "2026-11-01", -100, "=1+1");
    movement(db, "2026-11-02", -1234, "+34 600");
    movement(db, "2026-11-03", -300, "-");
    movement(db, "2026-11-04", -400, "@alguien");
    movement(db, "2026-11-05", -500, '=A;"B"');
    const lines = rows(entriesCsv(db, {}));
    expect(lines).toContain("2026-11-01;Cuenta del banco;'=1+1;;-1,00;Confirmado");
    expect(lines).toContain("2026-11-02;Cuenta del banco;'+34 600;;-12,34;Confirmado");
    expect(lines).toContain("2026-11-03;Cuenta del banco;'-;;-3,00;Confirmado");
    expect(lines).toContain("2026-11-04;Cuenta del banco;'@alguien;;-4,00;Confirmado");
    expect(lines).toContain(`2026-11-05;Cuenta del banco;"'=A;""B""";;-5,00;Confirmado`);
  });

  it("la categoría y la cuenta también llevan apóstrofo", () => {
    movement(db, "2026-11-01", -100, "Algo", { category: "supermercado" });
    db.exec("UPDATE categories SET name = '=Super' WHERE id = 'supermercado'");
    db.exec(`UPDATE accounts SET name = '+Banco' WHERE id = '${BANK}'`);
    expect(rows(entriesCsv(db, {}))[1]).toBe("2026-11-01;'+Banco;Algo;'=Super;-1,00;Confirmado");
  });

  it("periodo vacío: solo la cabecera", () => {
    expect(rows(entriesCsv(db, { from: "2030-01-01", to: "2030-01-31" }))).toEqual([
      CSV_HEADER.join(";"),
    ]);
  });

  it("respeta periodo, cuenta, categoría, estado y texto", () => {
    movement(db, "2026-10-05", -100, "Octubre uno");
    movement(db, "2026-11-05", -200, "Noviembre súper", { category: "supermercado" });
    movement(db, "2026-11-06", -300, "Noviembre otra", { account: SAVINGS });
    expect(rows(entriesCsv(db, { from: "2026-11-01", to: "2026-11-30" }))).toHaveLength(3);
    expect(rows(entriesCsv(db, { accountId: SAVINGS }))).toHaveLength(2);
    expect(rows(entriesCsv(db, { categoryId: "supermercado" }))).toHaveLength(2);
    expect(rows(entriesCsv(db, { categoryId: "none" }))).toHaveLength(3);
    expect(rows(entriesCsv(db, { status: "POSTED" }))).toHaveLength(4);
    expect(rows(entriesCsv(db, { status: "RECONCILED" }))).toHaveLength(1);
    expect(rows(entriesCsv(db, { q: "SUPER" }))[1]).toContain("Noviembre súper");
  });

  it("la categoría sale con su nombre; una desconocida, con su id", () => {
    movement(db, "2026-11-05", -200, "X", { category: "supermercado" });
    const line = rows(entriesCsv(db, {}))[1] ?? "";
    expect(line.split(";")[3]).toBe("Supermercado");
    expect(line.split(";")[3]).not.toBe("supermercado");
  });

  it("no salen los asientos internos de los préstamos (contra loan-equity)", () => {
    saveEntry(
      db,
      JournalEntry.parse({
        id: "int-1",
        type: "WITHDRAWAL",
        status: "POSTED",
        occurredAt: "2026-11-05T10:00:00.000Z",
        settledDate: "2026-11-05",
        description: "Apertura interna",
        splits: [
          { accountId: BANK, amountCents: -500 },
          { accountId: "loan-equity", amountCents: 500 },
        ],
      }),
    );
    movement(db, "2026-11-05", -100, "Normal");
    const lines = rows(entriesCsv(db, {}));
    expect(lines).toHaveLength(2);
    expect(lines.join("")).not.toContain("Apertura interna");
  });

  it("más de 100 movimientos: salen todos, sin paginar", () => {
    for (let i = 0; i < 130; i++) movement(db, "2026-11-05", -100, `M${i}`);
    expect(rows(entriesCsv(db, {}))).toHaveLength(131);
  });
});
