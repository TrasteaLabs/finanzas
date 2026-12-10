/**
 * Registro de las herramientas en el servidor MCP. La lista es exactamente la del plan (P3).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { type ApiClient, ApiError } from "../api-client";
import { alertTools } from "./alerts";
import { fitToBudget } from "./budget";
import { withEuros } from "./format";
import { goalsTools } from "./goals";
import { profileTools } from "./profile";
import { proposeTools } from "./propose";
import { readTools } from "./read";
import type { ToolSpec } from "./spec";
import { summaryTools } from "./summary";

// Orden del plan: las de lectura de 001/007, las que resumen (009) y, al final, las de propuesta.
export const TOOLS: readonly ToolSpec[] = [
  ...readTools,
  ...summaryTools,
  ...profileTools,
  ...alertTools,
  ...goalsTools,
  ...proposeTools,
];

/** Ejecuta una herramienta y la convierte en respuesta MCP (los errores, en lenguaje llano). */
export async function runTool(
  spec: ToolSpec,
  api: ApiClient,
  args: unknown,
): Promise<CallToolResult> {
  try {
    const result = withEuros(await spec.run(api, args));
    return { content: [{ type: "text", text: fitToBudget(result) }] };
  } catch (error) {
    const message =
      error instanceof ApiError
        ? `Error ${error.status || "de conexión"}: ${error.message}`
        : `Error: ${(error as Error).message}`;
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

export function registerTools(server: McpServer, api: ApiClient): void {
  for (const spec of TOOLS) {
    server.registerTool(
      spec.name,
      {
        title: spec.title,
        description: spec.description,
        inputSchema: spec.input,
        annotations: {
          title: spec.title,
          readOnlyHint: spec.readOnly,
          destructiveHint: false,
          idempotentHint: spec.readOnly,
          openWorldHint: false,
        },
      },
      (args: unknown) => runTool(spec, api, args),
    );
  }
}
