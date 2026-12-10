/**
 * Cliente HTTP de la API de finanzas para el MCP (encargo 001, P3). Va con `FINANZAS_MCP_TOKEN`,
 * que la API limita a leer y proponer (regla 16). Además, este cliente solo sabe hacer `GET` y
 * `POST` a las tres rutas de crear propuestas y a la simulación de un préstamo (sin efectos):
 * cualquier otra escritura falla aquí, antes de salir.
 */
import type { z } from "zod";

/** Las únicas rutas a las que el MCP puede escribir: crear propuestas, nunca resolverlas. */
export const PROPOSAL_PATHS = [
  "/api/proposals/category",
  "/api/proposals/flag",
  "/api/proposals/rule",
] as const;
export type ProposalPath = (typeof PROPOSAL_PATHS)[number];

/** Simular una amortización: un cálculo sin efectos (encargo 009, H6), el único `POST` que no es proponer. */
const SIMULATE_PATH = /^\/api\/loans\/[^/]+\/simulate$/;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export interface ApiClientOptions {
  /** P. ej. `http://127.0.0.1:8787` o la dirección de Tailscale del servidor. */
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export type Query = Record<string, string | number | undefined>;

export interface ApiClient {
  get<S extends z.ZodType>(path: string, schema: S, query?: Query): Promise<z.output<S>>;
  post<S extends z.ZodType>(path: string, body: unknown, schema: S): Promise<z.output<S>>;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export function createApiClient(options: ApiClientOptions): ApiClient {
  const doFetch = options.fetch ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function call<S extends z.ZodType>(
    method: "GET" | "POST",
    path: string,
    schema: S,
    init: { query?: Query | undefined; body?: unknown },
  ): Promise<z.output<S>> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(init.query ?? {})) {
      if (value !== undefined) params.set(key, String(value));
    }
    const qs = params.size > 0 ? `?${params}` : "";
    let res: Response;
    try {
      res = await doFetch(`${base}${path}${qs}`, {
        method,
        headers: {
          authorization: `Bearer ${options.token}`,
          accept: "application/json",
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      // Sin la URL ni el token en el mensaje.
      throw new ApiError(
        0,
        "No se pudo conectar con la API de finanzas: ¿está arrancada y es correcta FINANZAS_API_URL?",
      );
    }
    const payload: unknown = await res.json().catch(() => undefined);
    if (!res.ok) {
      const message =
        typeof payload === "object" && payload !== null && "error" in payload
          ? String((payload as { error: unknown }).error)
          : `La API respondió ${res.status}.`;
      throw new ApiError(res.status, message);
    }
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new ApiError(res.status, "La API devolvió una respuesta inesperada.");
    }
    return parsed.data;
  }

  return {
    get: (path, schema, query) => call("GET", path, schema, { query }),
    post: (path, body, schema) => {
      if (!(PROPOSAL_PATHS as readonly string[]).includes(path) && !SIMULATE_PATH.test(path)) {
        return Promise.reject(
          new ApiError(
            403,
            `El asistente solo puede proponer (${PROPOSAL_PATHS.join(", ")}) y simular una amortización (/api/loans/<id>/simulate): no escribe en el libro.`,
          ),
        );
      }
      return call("POST", path, schema, { body });
    },
  };
}
