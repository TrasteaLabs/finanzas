/** Forma común de las herramientas del MCP. */
import type { z } from "zod";
import type { ApiClient } from "../api-client";

export interface ToolSpec {
  name: string;
  title: string;
  description: string;
  /** Esquema de la entrada (zod, tomado de `@finanzas/schema`). */
  input: z.ZodType<Record<string, unknown>>;
  /** `true` = solo lee; `false` = crea una propuesta (nunca escribe en el libro). */
  readOnly: boolean;
  run(api: ApiClient, args: unknown): Promise<unknown>;
}
