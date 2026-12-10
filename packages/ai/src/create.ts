/**
 * Elige el proveedor con `AI_PROVIDER` (encargo 001, H4): `claude` (por defecto) o `none`. Añadir
 * Gemini o GPT es escribir su adaptador y una rama aquí, sin tocar el clasificador.
 */
import type { AiProvider } from "./provider";
import { ClaudeProvider } from "./providers/claude";

export type AiProviderId = "claude" | "none";
export const AI_PROVIDER_IDS: readonly AiProviderId[] = ["claude", "none"];

/** `null` si no hay IA: `none`, o `claude` sin `ANTHROPIC_API_KEY`. */
export function createProvider(env: Record<string, string | undefined>): AiProvider | null {
  const id = env.AI_PROVIDER?.trim() || "claude";
  if (id !== "claude") return null;
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!apiKey) return null;
  const model = env.AI_MODEL?.trim();
  return new ClaudeProvider({ apiKey, ...(model ? { model } : {}) });
}
