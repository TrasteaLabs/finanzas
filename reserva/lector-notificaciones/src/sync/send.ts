import { IngestEvent, IngestResponse } from "@finanzas/schema/api";

/** Una fila pendiente de la cola nativa: `notification` es el JSON de la notificación, como texto. */
export type QueuedEvent = {
  localEventId: string;
  /** Milisegundos desde 1970. */
  capturedAt: number;
  notification: string;
};

/** Lo que el envío necesita de la cola (en el móvil, el módulo nativo). */
export interface SyncQueue {
  getPending(limit: number): QueuedEvent[];
  markSent(localEventIds: string[]): void;
  markFailed(localEventIds: string[], error: string): void;
}

export type SyncConfig = { baseUrl: string; token: string; device: string };

export type SyncOutcome =
  /** No queda nada por enviar (o solo lo apartado por error). */
  | "DONE"
  /** Sin red o el servidor no contesta: nada se ha marcado, se reintenta más tarde. */
  | "OFFLINE"
  /** El servidor no acepta el token: hay que pedirlo otra vez. */
  | "UNAUTHORIZED"
  /** El servidor contestó algo que no se entiende o un error que no es de este lote. */
  | "SERVER_ERROR"
  | "NOT_CONFIGURED";

export type SyncReport = {
  outcome: SyncOutcome;
  /** Eventos que el servidor aceptó en esta pasada (incluidos los que ya tenía). */
  sent: number;
  /** De ellos, los que el servidor ya tenía de un intento anterior. */
  duplicates: number;
  /** Eventos apartados por error en esta pasada. */
  failed: number;
  error?: string;
};

export type SendDeps = {
  queue: SyncQueue;
  config: SyncConfig;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  /** Tamaño del lote; el servidor admite hasta 200. */
  batchSize?: number;
  /** Esperas entre reintentos de un mismo lote (ms); tantos reintentos como valores. */
  backoffMs?: number[];
  timeoutMs?: number;
};

export const MAX_BATCH = 200;
export const DEFAULT_BACKOFF_MS = [1_000, 4_000, 15_000];
const DEFAULT_TIMEOUT_MS = 20_000;

type Attempt =
  | { kind: "OK"; response: IngestResponse }
  | { kind: "UNAUTHORIZED" }
  | { kind: "REJECTED"; error: string }
  | { kind: "RETRY"; error: string }
  | { kind: "FATAL"; error: string };

/** El mensaje de error del servidor, si viene corto y como texto. Nunca el cuerpo que mandamos. */
async function serverMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "error" in body) {
      const { error } = body as { error: unknown };
      if (typeof error === "string") return error.slice(0, 200);
    }
  } catch {
    // Sin cuerpo JSON: vale el código.
  }
  return "";
}

async function post(deps: SendDeps, events: IngestEvent[]): Promise<Attempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const response = await deps.fetch(`${deps.config.baseUrl}/api/ingest/events`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${deps.config.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ device: deps.config.device, events }),
      signal: controller.signal,
    });
    if (response.status === 401) return { kind: "UNAUTHORIZED" };
    if (response.status === 400) {
      const detail = await serverMessage(response);
      return {
        kind: "REJECTED",
        error: `El servidor rechazó el lote (400)${detail ? `: ${detail}` : ""}`,
      };
    }
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      return { kind: "RETRY", error: `El servidor no está disponible (${response.status})` };
    }
    if (!response.ok) {
      return { kind: "FATAL", error: `Respuesta inesperada del servidor (${response.status})` };
    }
    const parsed = IngestResponse.safeParse(await response.json());
    if (!parsed.success)
      return { kind: "FATAL", error: "La respuesta del servidor no cumple el contrato" };
    return { kind: "OK", response: parsed.data };
  } catch {
    // Sin red, DNS, corte a mitad o tiempo agotado: el mensaje del sistema no aporta nada.
    return { kind: "RETRY", error: "Sin conexión con el servidor" };
  } finally {
    clearTimeout(timer);
  }
}

/** Convierte lo que da la cola nativa en eventos del contrato, o explica por qué no se puede. */
export function toIngestEvent(row: QueuedEvent): { event: IngestEvent } | { error: string } {
  let notification: unknown;
  try {
    notification = JSON.parse(row.notification);
  } catch {
    return { error: "La notificación guardada no es JSON" };
  }
  // Los pagos en efectivo (3e) viajan en la misma cola con el evento ya hecho.
  const isCash =
    typeof notification === "object" &&
    notification !== null &&
    (notification as { type?: unknown }).type === "CASH";
  const parsed = IngestEvent.safeParse(
    isCash
      ? notification
      : {
          type: "NOTIFICATION",
          localEventId: row.localEventId,
          capturedAt: new Date(row.capturedAt).toISOString(),
          notification,
        },
  );
  if (parsed.success && parsed.data.localEventId !== row.localEventId) {
    return { error: "No cumple el contrato (localEventId)" };
  }
  if (parsed.success) return { event: parsed.data };
  // Solo las rutas de los campos: el texto de una notificación no va a mensajes de error.
  const paths = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
  return { error: `No cumple el contrato (${paths.join(", ")})` };
}

/**
 * Envía la cola en lotes. Nada se marca hasta que el servidor responde bien; reenviar tras un
 * corte es seguro porque el servidor deduplica por `localEventId` (un `DUPLICATE` cuenta como enviado).
 * No usa el `entryId` de las respuestas: cambia cuando el borrador se funde con el extracto.
 */
export async function sendPending(deps: SendDeps): Promise<SyncReport> {
  const { queue } = deps;
  const batchSize = Math.min(Math.max(1, deps.batchSize ?? MAX_BATCH), MAX_BATCH);
  const backoff = deps.backoffMs ?? DEFAULT_BACKOFF_MS;
  const report: SyncReport = { outcome: "DONE", sent: 0, duplicates: 0, failed: 0 };

  for (;;) {
    const rows = queue.getPending(batchSize);
    if (rows.length === 0) return report;

    const events: IngestEvent[] = [];
    const broken: Array<{ id: string; error: string }> = [];
    for (const row of rows) {
      const converted = toIngestEvent(row);
      if ("event" in converted) events.push(converted.event);
      else broken.push({ id: row.localEventId, error: converted.error });
    }
    for (const { id, error } of broken) queue.markFailed([id], error);
    report.failed += broken.length;
    if (events.length === 0) continue;

    let attempt = await post(deps, events);
    for (const wait of backoff) {
      if (attempt.kind !== "RETRY") break;
      await deps.sleep(wait);
      attempt = await post(deps, events);
    }

    const ids = events.map((event) => event.localEventId);
    switch (attempt.kind) {
      case "OK": {
        const accepted = new Set(ids);
        const confirmed = attempt.response.results.filter((result) =>
          accepted.has(result.localEventId),
        );
        queue.markSent(confirmed.map((result) => result.localEventId));
        report.sent += confirmed.length;
        report.duplicates += confirmed.filter((result) => result.status === "DUPLICATE").length;
        if (confirmed.length === 0) {
          // Sin avance no hay bucle que valga: el servidor contestó pero no por estos eventos.
          return {
            ...report,
            outcome: "SERVER_ERROR",
            error: "El servidor no confirmó ningún evento",
          };
        }
        break;
      }
      case "REJECTED":
        // El lote se aparta y se enseña como error; los siguientes siguen.
        queue.markFailed(ids, attempt.error);
        report.failed += ids.length;
        break;
      case "UNAUTHORIZED":
        return { ...report, outcome: "UNAUTHORIZED", error: "El servidor no acepta el token" };
      case "RETRY":
        return { ...report, outcome: "OFFLINE", error: attempt.error };
      case "FATAL":
        return { ...report, outcome: "SERVER_ERROR", error: attempt.error };
    }
  }
}
