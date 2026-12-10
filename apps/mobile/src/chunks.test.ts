import { describe, expect, it } from "vitest";
import { chunkText, joinChunks } from "./chunks";

const bytes = (text: string) => new TextEncoder().encode(text).length;

describe("troceado del almacén", () => {
  it("ida y vuelta, con trozos que caben en 2 KB", () => {
    const items = Array.from({ length: 300 }, (_, i) => ({
      id: `c${i}`,
      name: `Categoría ñ ${i}`,
    }));
    const text = JSON.stringify(items);
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => bytes(c) <= 2000)).toBe(true);
    expect(joinChunks(chunks)).toBe(text);
  });

  it("texto vacío: ningún trozo, y vuelve vacío", () => {
    expect(chunkText("")).toEqual([]);
    expect(joinChunks(chunkText(""))).toBe("");
  });

  it("justo en el tamaño cabe en un trozo; uno más abre otro", () => {
    expect(chunkText("a".repeat(600))).toEqual(["a".repeat(600)]);
    expect(chunkText("a".repeat(601))).toEqual(["a".repeat(600), "a"]);
    expect(chunkText("abcde", 2)).toEqual(["ab", "cd", "e"]);
  });

  it("con caracteres de varios bytes, cada trozo sigue por debajo de 2 KB", () => {
    const text = "€ñá".repeat(500);
    const chunks = chunkText(text);
    expect(chunks.length).toBe(3);
    expect(chunks.every((c) => bytes(c) <= 1800)).toBe(true);
    expect(joinChunks(chunks)).toBe(text);
  });
});
