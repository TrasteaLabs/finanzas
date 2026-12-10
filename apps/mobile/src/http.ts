import { ApiError } from "@finanzas/schema/api";
import { normalizeBaseUrl } from "./sync/connection";

/** Lo único que se necesita de un esquema de zod (así el móvil no depende de `zod` directamente). */
export type Schema<T> = {
  safeParse(data: unknown): { success: true; data: T } | { success: false };
};

export type Failure = {
  /**
   * `OFFLINE`: sin red o sin respuesta. `UNAUTHORIZED`: el servidor no acepta el token.
   * `REJECTED`: el servidor dijo que no (400/404/409…), con su frase. `INVALID`: respuesta que no
   * cumple el esquema. `NOT_CONFIGURED`: falta la dirección o el token.
   */
  kind: "OFFLINE" | "UNAUTHORIZED" | "REJECTED" | "INVALID" | "NOT_CONFIGURED";
  message: string;
  status?: number;
};

export type Result<T> = { ok: true; data: T } | { ok: false; error: Failure };

export type ClientConfig = {
  baseUrl: string;
  token: string;
  fetch: typeof fetch;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 15_000;

export type Caller = <T>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  schema: Schema<T>,
  options?: { query?: Record<string, string | undefined>; body?: unknown },
) => Promise<Result<T>>;

/** Llamada al servidor con el token, tiempo máximo y la respuesta validada contra su esquema. */
export function createCaller(config: ClientConfig): Caller {
  const baseUrl = normalizeBaseUrl(config.baseUrl);

  return async function call<T>(
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    schema: Schema<T>,
    options: { query?: Record<string, string | undefined>; body?: unknown } = {},
  ): Promise<Result<T>> {
    if (!baseUrl || !config.token) {
      return {
        ok: false,
        error: {
          kind: "NOT_CONFIGURED",
          message: "Falta la dirección del servidor o el token. Ajústalo en «Ajustes».",
        },
      };
    }
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined && value !== "") qs.set(key, value);
    }
    const query = qs.toString();
    const headers: Record<string, string> = { authorization: `Bearer ${config.token}` };
    if (options.body !== undefined) headers["content-type"] = "application/json";

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    let response: Response;
    try {
      response = await config.fetch(`${baseUrl}${path}${query ? `?${query}` : ""}`, {
        method,
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        signal: controller.signal,
      });
    } catch {
      return {
        ok: false,
        error: {
          kind: "OFFLINE",
          message: "No llego al servidor. ¿Está Tailscale conectado y el PC encendido?",
        },
      };
    } finally {
      clearTimeout(timer);
    }

    const data: unknown = await response.json().catch(() => null);
    if (response.status === 401) {
      return {
        ok: false,
        error: {
          kind: "UNAUTHORIZED",
          message: "El servidor no acepta el token. Escríbelo otra vez en «Ajustes».",
          status: 401,
        },
      };
    }
    if (!response.ok) {
      const parsed = ApiError.safeParse(data);
      return {
        ok: false,
        error: {
          kind: "REJECTED",
          message: parsed.success ? parsed.data.error : `Error ${response.status} del servidor.`,
          status: response.status,
        },
      };
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      return {
        ok: false,
        error: {
          kind: "INVALID",
          message: "La respuesta del servidor no tiene el formato esperado.",
          status: response.status,
        },
      };
    }
    return { ok: true, data: parsed.data };
  };
}
