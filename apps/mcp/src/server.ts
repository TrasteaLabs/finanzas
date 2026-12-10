/**
 * Servidor MCP de finanzas por stdio (encargo 001, P3; regla 6: el que razona es Claude, el
 * servidor expone datos y propuestas). Se conecta a la API con `FINANZAS_API_URL` y
 * `FINANZAS_MCP_TOKEN`. Instrucciones para conectarlo: `docs/setup.md`.
 *
 * Por stdio, la salida estándar es el protocolo: los avisos van a la salida de errores.
 */
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { type ApiClient, createApiClient } from "./api-client";
import { registerTools } from "./tools/index";

export const DEFAULT_API_URL = "http://127.0.0.1:8787";

/** Lo que Claude lee al conectar (encargo 009, H11): corto y sin datos; el perfil va en `get_profile`. */
export const INSTRUCTIONS = `Finanzas personales de un solo usuario (euros). Importes en céntimos enteros, con su texto («…Text») ya formateado.
Al empezar a hablar de finanzas, llama primero a get_profile: dice quién es el usuario y qué tiene, sin cifras.
Para las cifras prefiere get_results, get_net_worth, get_loans, get_investments, list_bills y list_alerts antes que list_movements: ya vienen resumidas y son las mismas que enseña la web. Para el gasto por categoría, spending_by_category.
Di siempre el periodo y la fecha de las cifras que das.
No recomiendes comprar ni vender productos concretos.
Proponer una categoría, una regla o que se revise un movimiento es lo único que escribes: la propuesta queda pendiente y solo el usuario la acepta. No puedes cambiar asientos ni saldos.`;

export function createMcpServer(api: ApiClient): McpServer {
  const server = new McpServer(
    { name: "finanzas", version: "0.1.0" },
    { instructions: INSTRUCTIONS },
  );
  registerTools(server, api);
  return server;
}

export class McpConfigError extends Error {}

/** Lee la configuración del entorno. El token nunca va a ningún mensaje. */
export function loadMcpConfig(env: Record<string, string | undefined>): {
  baseUrl: string;
  token: string;
} {
  const token = env.FINANZAS_MCP_TOKEN?.trim();
  if (!token) {
    throw new McpConfigError(
      "Falta FINANZAS_MCP_TOKEN: es el token del asistente (solo lee y propone). Mira docs/setup.md.",
    );
  }
  const baseUrl = env.FINANZAS_API_URL?.trim() || DEFAULT_API_URL;
  if (!/^https?:\/\/[^\s]+$/.test(baseUrl)) {
    throw new McpConfigError(`FINANZAS_API_URL no es una URL http(s) válida: "${baseUrl}"`);
  }
  return { baseUrl, token };
}

async function main(): Promise<void> {
  const config = loadMcpConfig(process.env);
  const server = createMcpServer(createApiClient(config));
  await server.connect(new StdioServerTransport());
  console.error(`finanzas mcp: conectado por stdio a ${config.baseUrl}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error: unknown) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  });
}
