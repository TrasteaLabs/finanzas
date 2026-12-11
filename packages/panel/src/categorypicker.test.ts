import { describe, expect, it } from "vitest";
import {
  categorySections,
  flatOptions,
  PICKER_TEXTS,
  type PickerCategory,
  plainSections,
  refundCategoryNote,
} from "./index";

const CATS: PickerCategory[] = [
  { id: "comida", name: "Comida", kind: "EXPENSE" },
  { id: "super", name: "Supermercado", kind: "EXPENSE", parentId: "comida" },
  { id: "restaurantes", name: "Restaurantes", kind: "EXPENSE", parentId: "comida" },
  { id: "transporte", name: "Transporte", kind: "EXPENSE", parentId: null },
  { id: "vieja", name: "Vieja", kind: "EXPENSE", archived: true },
  { id: "nomina", name: "Nómina", kind: "INCOME" },
  { id: "otros-ingresos", name: "Otros ingresos", kind: "INCOME" },
  { id: "huerfana", name: "Huérfana", kind: "EXPENSE", parentId: "no-existe" },
];

describe("categorySections", () => {
  it("un gasto: solo las de gasto, cada grupo con sus detalles, sin archivadas", () => {
    const sections = categorySections(CATS, -1000);
    expect(sections).toHaveLength(1);
    expect(sections[0]?.title).toBeNull();
    expect(flatOptions(sections).map((o) => [o.label, o.depth])).toEqual([
      ["Comida", 0],
      ["Comida › Supermercado", 1],
      ["Comida › Restaurantes", 1],
      ["Transporte", 0],
      ["Huérfana", 0],
    ]);
  });

  it("un ingreso: primero las de ingreso y, aparte, las de gasto como devolución", () => {
    const sections = categorySections(CATS, 1000);
    expect(sections.map((s) => s.title)).toEqual([PICKER_TEXTS.income, PICKER_TEXTS.refund]);
    expect(sections[0]?.options.map((o) => o.id)).toEqual(["nomina", "otros-ingresos"]);
    expect(sections[1]?.options.map((o) => o.id)).toContain("restaurantes");
  });

  it("escribir acorta la lista sin acentos ni mayúsculas; una sección vacía no sale", () => {
    expect(flatOptions(categorySections(CATS, 1000, "NOMINA")).map((o) => o.id)).toEqual([
      "nomina",
    ]);
    const byGroup = categorySections(CATS, 1000, "comida");
    expect(byGroup.map((s) => s.title)).toEqual([PICKER_TEXTS.refund]);
    expect(flatOptions(byGroup)).toHaveLength(3);
    expect(categorySections(CATS, -1, "zzz")).toEqual([]);
    expect(categorySections(CATS, -1, "  ")).toHaveLength(1);
  });

  it("sin movimiento: gasto y luego ingreso, en una sección; filtrar igual", () => {
    expect(flatOptions(plainSections(CATS)).map((o) => o.id)).toEqual([
      "comida",
      "super",
      "restaurantes",
      "transporte",
      "huerfana",
      "nomina",
      "otros-ingresos",
    ]);
    expect(flatOptions(plainSections(CATS, "otros")).map((o) => o.id)).toEqual(["otros-ingresos"]);
    expect(plainSections(CATS, "zzz")).toEqual([]);
  });

  it("la frase de un ingreso con categoría de gasto", () => {
    expect(refundCategoryNote(125, { kind: "EXPENSE", name: "Transporte" })).toBe(
      "Resta del gasto en «Transporte».",
    );
    expect(refundCategoryNote(125, { kind: "INCOME", name: "Nómina" })).toBeNull();
    expect(refundCategoryNote(-125, { kind: "EXPENSE", name: "Transporte" })).toBeNull();
    expect(refundCategoryNote(125, undefined)).toBeNull();
  });
});
