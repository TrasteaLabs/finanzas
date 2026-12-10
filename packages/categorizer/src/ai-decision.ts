/**
 * Qué se hace con la respuesta de la IA (encargo 001, H1 y H6). No se fía de ella: se valida aquí,
 * fuera del proveedor, y solo con confianza ≥ 0,90 se categoriza sin preguntar (R3).
 */
import { z } from "zod";

export const AI_AUTO_THRESHOLD = 0.9;

export type AiDecision =
  | { kind: "AUTO"; categoryId: string; confidence: number; explanation: string }
  | { kind: "REVIEW"; categoryId: string | null; confidence: number; explanation: string }
  | { kind: "INVALID"; reason: "UNKNOWN_CATEGORY" | "WRONG_KIND" | "MALFORMED" };

const Answer = z.object({
  categoryId: z.string().nullable(),
  confidence: z.number().min(0).max(1),
  explanation: z.string().trim().min(1).max(400),
});

/**
 * `allowed`: las categorías activas. Una archivada o inexistente → `INVALID`; una de gasto para un
 * ingreso (o al revés) → `INVALID`; `categoryId` null («no cuadra ninguna») → `REVIEW`.
 */
export function resolveAiAnswer(
  answer: unknown,
  allowed: readonly { id: string; kind: "EXPENSE" | "INCOME" }[],
  direction: "EXPENSE" | "INCOME",
): AiDecision {
  const parsed = Answer.safeParse(answer);
  if (!parsed.success) return { kind: "INVALID", reason: "MALFORMED" };
  const { categoryId, confidence, explanation } = parsed.data;
  if (categoryId === null) return { kind: "REVIEW", categoryId, confidence, explanation };
  const category = allowed.find((c) => c.id === categoryId);
  if (!category) return { kind: "INVALID", reason: "UNKNOWN_CATEGORY" };
  if (category.kind !== direction) return { kind: "INVALID", reason: "WRONG_KIND" };
  const kind = confidence >= AI_AUTO_THRESHOLD ? "AUTO" : "REVIEW";
  return { kind, categoryId, confidence, explanation };
}
