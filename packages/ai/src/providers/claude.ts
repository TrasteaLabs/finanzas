/**
 * Adaptador de Claude (encargo 001). ÚNICO fichero del repositorio que importa el SDK de Anthropic
 * (H4; lo comprueba `no-sdk-leak.test.ts`).
 *
 * Búsqueda web nativa del proveedor + una herramienta propia `record_category` con `strict: true`
 * y `tool_choice: auto` (Sonnet 5.5 no admite forzar una herramienta: da 400). Si el modelo acaba
 * sin llamarla, `answer` va vacío y el clasificador lo trata como no válido (H6).
 *
 * Encargo 014: Sonnet 5.5 por defecto (`AI_MODEL` lo cambia), con pensamiento adaptativo y
 * esfuerzo `medium`. El pensamiento gasta el mismo `max_tokens` que la respuesta: el tope es
 * holgado (8000) y un corte (`stop_reason: max_tokens`) se devuelve como `stop` para el log. Sin
 * `fallbacks` del servidor: si Sonnet se niega (`refusal`), el comercio se queda en la cola.
 */
import Anthropic from "@anthropic-ai/sdk";
import {
  buildCatalog,
  buildUserMessage,
  RECORD_TOOL_DESCRIPTION,
  RECORD_TOOL_NAME,
  RECORD_TOOL_SCHEMA,
  SYSTEM_PROMPT,
} from "../prompt";
import {
  type AiProvider,
  AiUnavailableError,
  type AiUsage,
  type ClassifyRequest,
  type ClassifyResult,
} from "../provider";

export const DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-5";
/** Tiempo máximo de cada petición a la API. */
export const CLAUDE_TIMEOUT_MS = 90_000;
/** Pensamiento + búsquedas + respuesta: con la salida más larga medida no pasa de ~3000. */
const MAX_TOKENS = 8000;

const WEB_SEARCH: Anthropic.WebSearchTool20260209 = {
  type: "web_search_20260209",
  name: "web_search",
  max_uses: 2,
  user_location: { type: "approximate", country: "ES", timezone: "Europe/Madrid" },
};

const RECORD_TOOL: Anthropic.Tool = {
  name: RECORD_TOOL_NAME,
  description: RECORD_TOOL_DESCRIPTION,
  strict: true,
  input_schema: RECORD_TOOL_SCHEMA as unknown as Anthropic.Tool.InputSchema,
};

export interface ClaudeOptions {
  apiKey: string;
  model?: string;
  /** Para los tests: red simulada. */
  fetch?: typeof fetch;
  /** Reintentos del SDK ante 429, 5xx y errores de red (1 por defecto). */
  maxRetries?: number;
  timeoutMs?: number;
}

/** Traduce un error del SDK por su clase, nunca por el texto del mensaje. */
function toUnavailable(error: unknown): unknown {
  if (error instanceof Anthropic.APIConnectionTimeoutError)
    return new AiUnavailableError("TIMEOUT");
  if (error instanceof Anthropic.APIUserAbortError) return new AiUnavailableError("TIMEOUT");
  if (error instanceof Anthropic.APIConnectionError) return new AiUnavailableError("NETWORK");
  if (error instanceof Anthropic.AuthenticationError) return new AiUnavailableError("AUTH");
  if (error instanceof Anthropic.RateLimitError) return new AiUnavailableError("RATE_LIMIT");
  if (error instanceof Anthropic.InternalServerError) return new AiUnavailableError("SERVER");
  if (error instanceof Anthropic.APIError) {
    return new AiUnavailableError(`HTTP_${error.status ?? 0}`);
  }
  return error;
}

export class ClaudeProvider implements AiProvider {
  readonly id = "claude";
  readonly canSearch = true;
  readonly model: string;
  private readonly client: Anthropic;

  constructor(options: ClaudeOptions) {
    this.model = options.model ?? DEFAULT_CLAUDE_MODEL;
    this.client = new Anthropic({
      apiKey: options.apiKey,
      maxRetries: options.maxRetries ?? 1,
      timeout: options.timeoutMs ?? CLAUDE_TIMEOUT_MS,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  }

  async classify(req: ClassifyRequest, signal: AbortSignal): Promise<ClassifyResult> {
    const allowSearch = req.allowSearch && this.canSearch;
    const messages: Anthropic.MessageParam[] = [
      { role: "user", content: buildUserMessage({ ...req, allowSearch }) },
    ];
    const searches: string[] = [];
    const usage: AiUsage = { inputTokens: 0, outputTokens: 0, searchRequests: 0 };
    let model = this.model;

    // Una pausa del bucle de búsqueda (`pause_turn`) se reanuda una vez; dos, no vale.
    for (let attempt = 0; attempt < 2; attempt++) {
      let response: Anthropic.Message;
      try {
        response = await this.client.messages.create(
          {
            model: this.model,
            max_tokens: MAX_TOKENS,
            system: [
              { type: "text", text: SYSTEM_PROMPT },
              { type: "text", text: buildCatalog(req), cache_control: { type: "ephemeral" } },
            ],
            tools: allowSearch ? [WEB_SEARCH, RECORD_TOOL] : [RECORD_TOOL],
            tool_choice: { type: "auto" },
            thinking: { type: "adaptive" },
            output_config: { effort: "medium" },
            messages,
          },
          { signal },
        );
      } catch (error) {
        throw toUnavailable(error);
      }
      model = response.model;
      const u = response.usage;
      usage.inputTokens +=
        u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
      usage.outputTokens += u.output_tokens;
      usage.searchRequests += u.server_tool_use?.web_search_requests ?? 0;
      for (const block of response.content) {
        if (block.type === "server_tool_use" && block.name === "web_search") {
          const query = (block.input as { query?: unknown }).query;
          if (typeof query === "string") searches.push(query);
        }
      }

      if (response.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: response.content });
        continue;
      }
      const record = response.content.find(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use" && b.name === RECORD_TOOL_NAME,
      );
      const stop =
        response.stop_reason === "max_tokens" || response.stop_reason === "refusal"
          ? { stop: response.stop_reason }
          : {};
      return { answer: record?.input, searches, usage, model, ...stop };
    }
    return { answer: undefined, searches, usage, model };
  }
}
