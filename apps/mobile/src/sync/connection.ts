import { IngestStatusResponse } from "@finanzas/schema/api";

/** Deja la dirección en `https://host` sin barra final. `null` si no es una dirección. */
export function normalizeBaseUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!url.hostname) return null;
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
}

/** El token no se enseña entero: «abcd••••wxyz». */
export function maskToken(token: string): string {
  if (token.length <= 8) return "•".repeat(token.length);
  return `${token.slice(0, 4)}${"•".repeat(4)}${token.slice(-4)}`;
}

export type ConnectionResult =
  | { ok: true; hiddenContentLast30Days: number; devices: number }
  | {
      ok: false;
      reason: "NO_ADDRESS" | "UNREACHABLE" | "UNAUTHORIZED" | "UNEXPECTED";
      message: string;
    };

/** El estado de verdad de la conexión, en una línea, para la portada de Ajustes (023). */
export function connectionState(result: ConnectionResult): string {
  if (result.ok) return "Conectado";
  switch (result.reason) {
    case "NO_ADDRESS":
      return "Falta la dirección";
    case "UNREACHABLE":
      return "No contesta";
    case "UNAUTHORIZED":
      return "Contesta, pero no acepta el token";
    case "UNEXPECTED":
      return "Contesta algo que no entiendo";
  }
}

/** «Probar conexión»: `/health` (sin token) y `GET /api/ingest/status` (con token). */
export async function testConnection(deps: {
  baseUrl: string;
  token: string;
  fetch: typeof fetch;
  timeoutMs?: number;
}): Promise<ConnectionResult> {
  const baseUrl = normalizeBaseUrl(deps.baseUrl);
  if (!baseUrl)
    return { ok: false, reason: "NO_ADDRESS", message: "La dirección del servidor no es válida." };

  const call = async (path: string, token?: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 10_000);
    try {
      return await deps.fetch(`${baseUrl}${path}`, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let health: Response;
  try {
    health = await call("/health");
  } catch {
    return {
      ok: false,
      reason: "UNREACHABLE",
      message: "No llego al servidor. ¿Está Tailscale conectado y el PC encendido?",
    };
  }
  if (!health.ok) {
    return {
      ok: false,
      reason: "UNEXPECTED",
      message: `El servidor contestó ${health.status} en /health.`,
    };
  }

  let status: Response;
  try {
    status = await call("/api/ingest/status", deps.token);
  } catch {
    return { ok: false, reason: "UNREACHABLE", message: "Se cortó la conexión con el servidor." };
  }
  if (status.status === 401) {
    return {
      ok: false,
      reason: "UNAUTHORIZED",
      message: "El servidor responde, pero no acepta el token.",
    };
  }
  if (!status.ok) {
    return {
      ok: false,
      reason: "UNEXPECTED",
      message: `El servidor contestó ${status.status} en el estado de la ingesta.`,
    };
  }
  const parsed = IngestStatusResponse.safeParse(await status.json().catch(() => null));
  if (!parsed.success) {
    return {
      ok: false,
      reason: "UNEXPECTED",
      message: "La respuesta del servidor no es la esperada.",
    };
  }
  return {
    ok: true,
    hiddenContentLast30Days: parsed.data.hiddenContentLast30Days,
    devices: parsed.data.devices.length,
  };
}
