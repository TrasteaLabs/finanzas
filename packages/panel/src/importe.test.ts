import { describe, expect, it } from "vitest";
import { parseMoney, parsePositiveMoney } from "./importe";

describe("parseMoney", () => {
  it("a la española, con o sin miles, y sin confundir 12.000 con 12,000", () => {
    expect(parseMoney("12000")).toBe(1_200_000);
    expect(parseMoney("12.000")).toBe(1_200_000);
    expect(parseMoney("12.000,50")).toBe(1_200_050);
    expect(parseMoney("12000,5")).toBe(1_200_050);
    expect(parseMoney("1.234.567,89")).toBe(123_456_789);
    expect(parseMoney("12000.50")).toBe(1_200_050);
    expect(parseMoney("0,05")).toBe(5);
  });

  it("sin miles: 50, 50,5 y 50.25", () => {
    expect(parseMoney("50")).toBe(5000);
    expect(parseMoney(" 50,5 ")).toBe(5050);
    expect(parseMoney("50.25")).toBe(5025);
  });

  it("lo que no se entiende no se adivina", () => {
    for (const bad of [
      "",
      "abc",
      "cincuenta",
      "12,000,50",
      "1.2.3",
      "12.0000",
      "12,555",
      "50,555",
      "12.5000,00",
      "-5",
      "1,2,3",
    ]) {
      expect(parseMoney(bad)).toBeNull();
    }
  });
});

describe("parsePositiveMoney", () => {
  it("lee como parseMoney, sin contar los espacios", () => {
    expect(parsePositiveMoney("450")).toBe(45_000);
    expect(parsePositiveMoney(" 450,5 ")).toBe(45_050);
    expect(parsePositiveMoney("1.5")).toBe(150);
    expect(parsePositiveMoney("7.500")).toBe(750_000);
    expect(parsePositiveMoney("1.234")).toBe(123_400);
    expect(parsePositiveMoney("7 500")).toBe(750_000);
  });

  it("cero y lo que no es un importe: null", () => {
    for (const bad of ["", "0", "abc", "1,234", "-3"]) expect(parsePositiveMoney(bad)).toBeNull();
  });
});
