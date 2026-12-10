/** Contexto del clasificador (encargo 014). Datos inventados. */
import { describe, expect, it } from "vitest";
import { openDb } from "../db/db";
import { addBank, addMovement } from "../loans/test-support";
import { bookContext, typicalInterval, weekdayOf } from "./context";

describe("typicalInterval", () => {
  it("mediana de los huecos entre días distintos; null con menos de tres", () => {
    expect(typicalInterval(["2026-01-05", "2026-01-05", "2026-02-05"])).toBeNull();
    expect(typicalInterval(["2026-03-05", "2026-01-05", "2026-02-05"])).toBe(30);
    expect(typicalInterval(["2026-01-01", "2026-01-08", "2026-01-15", "2026-03-01"])).toBe(7);
  });
});

describe("weekdayOf", () => {
  it("en español, sin zona horaria", () => {
    expect(weekdayOf("2026-11-19")).toBe("jueves");
    expect(weekdayOf("2026-11-22")).toBe("domingo");
  });
});

describe("bookContext", () => {
  it("ejemplos: sin personas, sin comercios repartidos, solo de su tipo y los frecuentes antes", () => {
    const db = openDb(":memory:");
    addBank(db);
    const add = (id: string, description: string, category: string, cents = -1000) =>
      addMovement(db, { id, date: "2026-10-01", cents, description, manualCategory: category });
    add("a1", "SUPER UNO", "supermercado");
    add("a2", "SUPER UNO", "supermercado");
    add("b1", "BAR DOS", "restaurantes");
    add("p1", "BIZUM A MARTA", "restaurantes");
    add("m1", "TIENDA MIXTA", "compras");
    add("m2", "TIENDA MIXTA", "casa");
    add("i1", "EMPRESA INVENTADA", "nomina", 100000);
    const book = bookContext(db);
    expect(book.examples("EXPENSE")).toEqual([
      { merchant: "SUPER UNO", category: "Comida › Supermercado" },
      { merchant: "BAR DOS", category: "Comida › Restaurantes" },
    ]);
    expect(book.examples("INCOME")).toEqual([
      { merchant: "EMPRESA INVENTADA", category: "Nómina" },
    ]);
    expect(book.forGroup([])).toEqual({});
    db.close();
  });
});
