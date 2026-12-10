import { normalizeBaseUrl } from "./connection";
import { type QueueStats, shouldAlertStale } from "./notices";
import { type SendDeps, type SyncQueue, type SyncReport, sendPending } from "./send";

/** Lo que guarda la app entre arranques (en el móvil, `expo-secure-store`). */
export type Settings = {
  serverUrl: string;
  token: string;
  /** Identificador de este móvil para el servidor; se genera una vez. */
  device: string;
  /** Cuándo se mandó la última notificación de «pagos sin enviar». */
  lastStaleAlertAt: number | null;
};

export interface SettingsStore {
  load(): Promise<Settings>;
  saveLastStaleAlertAt(at: number): Promise<void>;
}

export interface StatsQueue extends SyncQueue {
  stats(): QueueStats;
}

export type RunDeps = {
  settings: SettingsStore;
  queue: StatsQueue;
  fetch: typeof fetch;
  sleep: SendDeps["sleep"];
  now: () => number;
  /** Notificación de Android. Solo se llama si toca; `false` = no se pudo avisar (p. ej. sin permiso). */
  notifyStale: (pending: number) => Promise<boolean>;
  backoffMs?: number[];
};

export type RunResult = {
  report: SyncReport;
  stats: QueueStats;
  alerted: boolean;
};

/**
 * Una pasada completa: enviar lo pendiente y, si lo más antiguo lleva más de 24 h sin poder
 * enviarse, avisar (como mucho una vez al día). Es lo que hacen el botón, la apertura de la app y la
 * tarea en segundo plano.
 */
export async function runSync(deps: RunDeps): Promise<RunResult> {
  const settings = await deps.settings.load();
  const baseUrl = normalizeBaseUrl(settings.serverUrl);

  let report: SyncReport;
  if (!baseUrl || !settings.token) {
    report = { outcome: "NOT_CONFIGURED", sent: 0, duplicates: 0, failed: 0 };
  } else {
    report = await sendPending({
      queue: deps.queue,
      config: { baseUrl, token: settings.token, device: settings.device },
      fetch: deps.fetch,
      sleep: deps.sleep,
      ...(deps.backoffMs ? { backoffMs: deps.backoffMs } : {}),
    });
  }

  const stats = deps.queue.stats();
  const now = deps.now();
  let alerted = false;
  if (shouldAlertStale({ stats, now, lastAlertAt: settings.lastStaleAlertAt })) {
    // Un fallo al avisar no tira la pasada, y la marca de «ya avisé» solo se guarda si se avisó:
    // si falta el permiso, se reintenta en la siguiente pasada en vez de esperar otras 24 h.
    alerted = await deps.notifyStale(stats.pending).catch(() => false);
    if (alerted) await deps.settings.saveLastStaleAlertAt(now);
  }
  return { report, stats, alerted };
}
