/**
 * Encargo 001, H1 y H6: qué se hace con la respuesta de la IA, sin fiarse de ella.
 */
import { describe, expect, it } from "vitest";
import { AI_AUTO_THRESHOLD, resolveAiAnswer } from "./ai-decision";

const allowed = [
  { id: "comida", kind: "EXPENSE" as const },
  { id: "supermercado", kind: "EXPENSE" as const },
  { id: "transporte", kind: "EXPENSE" as const },
  { id: "nomina", kind: "INCOME" as const },
];
const answer = (categoryId: string | null, confidence: number, explanation = "Es un súper.") => ({
  categoryId,
  confidence,
  explanation,
});

describe("resolveAiAnswer", () => {
  it("el umbral es 0,90 (R3)", () => {
    expect(AI_AUTO_THRESHOLD).toBe(0.9);
  });

  it("0,90 justo → AUTO", () => {
    expect(resolveAiAnswer(answer("supermercado", 0.9), allowed, "EXPENSE")).toEqual({
      kind: "AUTO",
      categoryId: "supermercado",
      confidence: 0.9,
      explanation: "Es un súper.",
    });
  });

  it("0,8999 → REVIEW con la categoría propuesta", () => {
    expect(resolveAiAnswer(answer("comida", 0.8999), allowed, "EXPENSE")).toEqual({
      kind: "REVIEW",
      categoryId: "comida",
      confidence: 0.8999,
      explanation: "Es un súper.",
    });
  });

  it("categoryId null («no cuadra ninguna») → REVIEW sin categoría, aunque diga 1,0", () => {
    expect(resolveAiAnswer(answer(null, 1, "No sé qué es."), allowed, "INCOME")).toEqual({
      kind: "REVIEW",
      categoryId: null,
      confidence: 1,
      explanation: "No sé qué es.",
    });
  });

  it("categoría inexistente o archivada (no está en las activas) → INVALID", () => {
    expect(resolveAiAnswer(answer("ocio-archivado", 0.95), allowed, "EXPENSE")).toEqual({
      kind: "INVALID",
      reason: "UNKNOWN_CATEGORY",
    });
  });

  it("categoría de gasto para un ingreso, y al revés → INVALID", () => {
    expect(resolveAiAnswer(answer("supermercado", 0.95), allowed, "INCOME")).toEqual({
      kind: "INVALID",
      reason: "WRONG_KIND",
    });
    expect(resolveAiAnswer(answer("nomina", 0.95), allowed, "EXPENSE")).toEqual({
      kind: "INVALID",
      reason: "WRONG_KIND",
    });
  });

  it.each([
    ["nada", undefined],
    ["texto", "supermercado"],
    ["sin explicación", { categoryId: "comida", confidence: 0.95 }],
    ["explicación vacía", answer("comida", 0.95, "  ")],
    ["explicación de más de 400", answer("comida", 0.95, "x".repeat(401))],
    ["confianza > 1", answer("comida", 1.5)],
    ["confianza < 0", answer("comida", -0.1)],
    ["confianza en texto", { categoryId: "comida", confidence: "0.95", explanation: "x" }],
    ["categoryId numérico", { categoryId: 3, confidence: 0.95, explanation: "x" }],
  ])("respuesta malformada (%s) → INVALID", (_, raw) => {
    expect(resolveAiAnswer(raw, allowed, "EXPENSE")).toEqual({
      kind: "INVALID",
      reason: "MALFORMED",
    });
  });

  it("recorta los espacios de la explicación", () => {
    const d = resolveAiAnswer(answer("comida", 0.95, "  Bar.  "), allowed, "EXPENSE");
    expect(d).toMatchObject({ kind: "AUTO", explanation: "Bar." });
  });
});
