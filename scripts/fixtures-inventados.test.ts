/**
 * Los datos de prueba (017) son los que escribe `fixtures-inventados.ts`, byte a byte: si alguien
 * toca un fichero a mano, o cambia el generador sin volver a escribirlos, este test lo dice.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { validIban } from "./casa";
import { build, IBAN, OUT } from "./fixtures-inventados";

const onDisk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory()
      ? onDisk(path)
      : [relative(OUT, path).replaceAll("\\", "/")];
  });

describe("fixtures/inventados (017)", () => {
  const built = build();

  it("cada fichero es el que escribe el generador", () => {
    for (const [name, data] of Object.entries(built)) {
      const expected = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
      expect(readFileSync(join(OUT, name)).equals(expected), name).toBe(true);
    }
  });

  it("no hay ficheros de más, salvo la evaluación del categorizador", () => {
    expect(onDisk(OUT).sort()).toEqual([...Object.keys(built), "categorizacion/eval.json"].sort());
  });

  it("es determinista y sus IBAN no valen para ninguna cuenta", () => {
    const again = build();
    for (const name of Object.keys(built))
      expect(Buffer.from(again[name] ?? "").equals(Buffer.from(built[name] ?? "")), name).toBe(
        true,
      );
    for (const iban of Object.values(IBAN)) expect(validIban(iban), iban).toBe(false);
  });
});
