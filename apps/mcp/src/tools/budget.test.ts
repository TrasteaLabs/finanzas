import { describe, expect, it } from "vitest";
import { fitToBudget, MAX_TOOL_CHARS } from "./budget";

const rows = (n: number, width = 40) =>
  Array.from({ length: n }, (_, i) => ({ id: i, text: "x".repeat(width) }));

describe("fitToBudget", () => {
  it("lo que cabe va tal cual, en JSON compacto (sin sangría)", () => {
    expect(fitToBudget({ a: 1, b: [1, 2] })).toBe('{"a":1,"b":[1,2]}');
  });

  it("un texto que cabe va tal cual; uno largo se corta con «…»", () => {
    expect(fitToBudget("hola")).toBe("hola");
    const cut = fitToBudget("y".repeat(MAX_TOOL_CHARS + 500));
    expect(cut).toHaveLength(MAX_TOOL_CHARS);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("un array largo se recorta a la mitad hasta caber y lo dice", () => {
    const text = fitToBudget({ entries: rows(1_000), nextCursor: null });
    const parsed = JSON.parse(text) as { entries: unknown[]; recortado: string };
    expect(text.length).toBeLessThanOrEqual(MAX_TOOL_CHARS);
    expect(parsed.entries.length).toBeGreaterThan(100);
    expect(parsed.entries.length).toBeLessThan(1_000);
    expect(parsed.recortado).toBe(
      `Mostrando ${parsed.entries.length} de 1000 en entries. Pide menos o filtra (limit, cursor, month…).`,
    );
  });

  it("con dos arrays, recorta el más largo primero", () => {
    const small = rows(10);
    const text = fitToBudget({ small, big: rows(900) });
    const parsed = JSON.parse(text) as { small: unknown[]; big: unknown[]; recortado: string };
    expect(parsed.small).toHaveLength(10);
    expect(parsed.big.length).toBeLessThan(900);
    expect(parsed.recortado).toMatch(/en big\./);
    expect(parsed.recortado).not.toMatch(/en small/);
  });

  it("recorta un array anidado y dice su campo", () => {
    const text = fitToBudget({ loan: { rows: rows(2_000) } });
    const parsed = JSON.parse(text) as { loan: { rows: unknown[] }; recortado: string };
    expect(text.length).toBeLessThanOrEqual(MAX_TOOL_CHARS);
    expect(parsed.recortado).toMatch(/^Mostrando \d+ de 2000 en rows\./);
  });

  it("si la raíz es un array, lo envuelve en «datos»", () => {
    const parsed = JSON.parse(fitToBudget(rows(2_000))) as { datos: unknown[]; recortado: string };
    expect(parsed.datos.length).toBeLessThan(2_000);
    expect(parsed.recortado).toMatch(/en datos\./);
  });

  it("un objeto enorme sin arrays se corta como texto y lo dice", () => {
    const text = fitToBudget({ nota: "z".repeat(50_000) });
    expect(text.length).toBeLessThanOrEqual(MAX_TOOL_CHARS);
    expect(text).toMatch(/respuesta cortada/);
  });

  it("arrays que aun vacíos no caben acaban cortados, sin pasar nunca del tope", () => {
    const text = fitToBudget({ lista: [1, 2, 3], nota: "z".repeat(50_000) });
    expect(text.length).toBeLessThanOrEqual(MAX_TOOL_CHARS);
  });

  it("nunca devuelve más del tope, ni con muchos arrays grandes", () => {
    const value = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`l${i}`, rows(500)]));
    expect(fitToBudget(value).length).toBeLessThanOrEqual(MAX_TOOL_CHARS);
  });

  it("undefined se convierte en null", () => {
    expect(fitToBudget(undefined)).toBe("null");
  });
});
