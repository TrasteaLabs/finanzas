/**
 * Sincronización diaria (fase 4d) dentro del proceso de la API, sin cron externo:
 * - a las 07:00 de Madrid (horario de verano incluido), cada día;
 * - al arrancar, si desde la última buena ya pasaron unas 07:00 (PC o Docker apagados a esa hora).
 * Sin Enable Banking configurado o sin conexión no hace nada ni deja filas.
 */
import type { BankSync } from "./sync";

export const SYNC_HOUR = 7;
export const SYNC_TIME_ZONE = "Europe/Madrid";
const DAY_MS = 86_400_000;

const zoneFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: SYNC_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** Diferencia (ms) entre la hora de Madrid y UTC en ese instante (+1 h en invierno, +2 h en verano). */
function madridOffsetMs(ms: number): number {
  const parts = Object.fromEntries(
    zoneFormat.formatToParts(new Date(ms)).map((p) => [p.type, Number(p.value)]),
  );
  const asUtc = Date.UTC(
    parts.year as number,
    (parts.month as number) - 1,
    parts.day as number,
    parts.hour as number,
    parts.minute as number,
    parts.second as number,
  );
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** La fecha, la hora (`HH:MM`) y el día de la semana (1 = lunes … 7 = domingo) de un instante en Madrid. */
export function madridClock(nowMs: number): { date: string; time: string; weekday: number } {
  const p = Object.fromEntries(
    zoneFormat.formatToParts(new Date(nowMs)).map((x) => [x.type, Number(x.value)]),
  ) as Record<string, number>;
  const two = (n: number | undefined) => String(n).padStart(2, "0");
  const dow = new Date(
    Date.UTC(p.year as number, (p.month as number) - 1, p.day as number),
  ).getUTCDay();
  return {
    date: `${p.year}-${two(p.month)}-${two(p.day)}`,
    time: `${two(p.hour)}:${two(p.minute)}`,
    weekday: dow === 0 ? 7 : dow,
  };
}

/** Siguiente instante (ms) en que son las `hour`:00 en Madrid, estrictamente después de `nowMs`. */
export function nextDailyRun(nowMs: number, hour = SYNC_HOUR): number {
  const localDay = Math.floor((nowMs + madridOffsetMs(nowMs)) / DAY_MS) * DAY_MS;
  for (let k = 0; k < 3; k++) {
    const local = localDay + k * DAY_MS + hour * 3_600_000;
    // Primero con el desfase de ahora; luego con el de ese instante (por si cambia la hora).
    const at = local - madridOffsetMs(local - madridOffsetMs(nowMs));
    if (at > nowMs) return at;
  }
  /* c8 ignore next -- siempre hay una 07:00 en los próximos dos días */
  return nowMs + DAY_MS;
}

/** Último instante (ms) en que fueron las `hour`:00 en Madrid, en `nowMs` o antes. */
export function previousDailyRun(nowMs: number, hour = SYNC_HOUR): number {
  const localDay = Math.floor((nowMs + madridOffsetMs(nowMs)) / DAY_MS) * DAY_MS;
  for (let k = 0; k > -3; k--) {
    const local = localDay + k * DAY_MS + hour * 3_600_000;
    const at = local - madridOffsetMs(local - madridOffsetMs(nowMs));
    if (at <= nowMs) return at;
  }
  /* c8 ignore next -- siempre hubo unas 07:00 en los dos días anteriores */
  return nowMs - DAY_MS;
}

export interface SchedulerDeps {
  sync: BankSync;
  nowMs: () => number;
  log: (line: string) => void;
  setTimer?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearTimer?: ((handle: unknown) => void) | undefined;
}

export interface Scheduler {
  /** La de al arrancar (si tocaba); se resuelve al terminar. */
  startup: Promise<void>;
  stop(): void;
}

export function startBankScheduler(deps: SchedulerDeps): Scheduler {
  const setTimer =
    deps.setTimer ??
    ((fn: () => void, ms: number) => {
      const handle = setTimeout(fn, ms);
      // Que el temporizador no impida cerrar el proceso.
      handle.unref();
      return handle;
    });
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
  let timer: unknown;
  let stopped = false;

  const runOnce = async (trigger: "SCHEDULED" | "STARTUP") => {
    try {
      if (trigger === "STARTUP" ? deps.sync.dueAtStartup() : deps.sync.ready) {
        await deps.sync.run(trigger);
      }
    } catch (error) {
      deps.log(`no se pudo sincronizar con el banco: ${(error as Error).message}`);
    }
  };

  const schedule = () => {
    if (stopped) return;
    const now = deps.nowMs();
    timer = setTimer(() => {
      void runOnce("SCHEDULED").then(schedule);
    }, nextDailyRun(now) - now);
  };

  const startup = runOnce("STARTUP");
  schedule();
  return {
    startup,
    stop() {
      stopped = true;
      if (timer !== undefined) clearTimer(timer);
    },
  };
}
