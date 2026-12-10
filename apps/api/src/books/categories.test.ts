/** Categorías en dos niveles como mucho (encargo 001, H17). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { createCategory, getCategory, updateCategory } from "./categories";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const expense = (name: string, parentId?: string) =>
  createCategory(db, {
    name,
    kind: "EXPENSE",
    color: "#123456",
    ...(parentId === undefined ? {} : { parentId }),
  });

describe("como mucho dos niveles", () => {
  it("se puede crear un detalle dentro de un grupo", () => {
    expect(expense("Gimnasio", "salud")).toMatchObject({ id: "gimnasio", parentId: "salud" });
  });

  it("crear una nieta (dentro de un detalle) da error", () => {
    expect(() => expense("Electricidad", "supermercado")).toThrow(/dos niveles/);
    expect(() => getCategory(db, "electricidad")).toThrow();
  });

  it("mover una categoría dentro de un detalle da error", () => {
    expect(() => updateCategory(db, "transporte", { parentId: "supermercado" })).toThrow(
      /dos niveles/,
    );
    expect(getCategory(db, "transporte").parentId).toBeUndefined();
  });

  it("convertir en hija una categoría que tiene hijas da error", () => {
    expect(() => updateCategory(db, "comida", { parentId: "casa" })).toThrow(
      /tiene categorías dentro/,
    );
    expect(getCategory(db, "comida").parentId).toBeUndefined();
  });

  it("una categoría no puede estar dentro de sí misma", () => {
    expect(() => updateCategory(db, "salud", { parentId: "salud" })).toThrow(/sí misma/);
  });

  it("mover un detalle a otro grupo o sacarlo al primer nivel sí se puede", () => {
    expect(updateCategory(db, "supermercado", { parentId: "casa" }).parentId).toBe("casa");
    expect(updateCategory(db, "supermercado", { parentId: null }).parentId).toBeUndefined();
  });
});
