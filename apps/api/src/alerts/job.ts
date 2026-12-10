/**
 * El trabajo de avisos (encargo 008, P2): una pasada tras la sincronización, tras importar, al
 * arrancar si hoy no se hizo y a las 07:30 de Madrid. Un `AlertJob` por base, como el escritor de la
 * frase del mes: espera al clasificador, no hace dos pasadas a la vez y, si le llegan avisos
 * mientras trabaja, hace una más detrás (no una por cada uno).
 */
import { madridClock, nextDailyRun } from "../bank/schedule";
import type { Db } from "../db/db";
import type { Manifest } from "../import/manifest";
import { runAlerts } from "./compute";
import { hasRunOn } from "./store";

export interface AlertJobDeps {
  db: Db;
  /** Instante actual (ISO). En e2e, el reloj fijo. */
  now: () => string;
  /** Se resuelve cuando el clasificador no tiene nada en marcha. */
  whenIdle: () => Promise<void>;
  manifest?: Manifest | undefined;
  log: (line: string) => void;
}

export class AlertJob {
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;

  constructor(private readonly deps: AlertJobDeps) {}

  /** ¿Falta la pasada de hoy (Madrid)? */
  dueAtStartup(): boolean {
    return !hasRunOn(this.deps.db, madridClock(Date.parse(this.deps.now())).date);
  }

  /** Despierta el trabajo; si ya hay una pasada en marcha, hará otra al acabar. No espera. */
  kick(): void {
    if (this.stopped) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.loop().finally(() => {
      this.running = null;
    });
  }

  /** Se resuelve cuando no queda ninguna pasada en marcha (tests y cierre). */
  async idle(): Promise<void> {
    while (this.running) await this.running;
  }

  stop(): void {
    this.stopped = true;
  }

  private async loop(): Promise<void> {
    // Empieza después de lo que esté haciendo quien despierta (p. ej. responder a la importación).
    await Promise.resolve();
    do {
      this.again = false;
      await this.pass();
    } while (this.again && !this.stopped);
  }

  /** Una pasada. Nunca lanza: solo anota el tipo de error (nada del libro). */
  private async pass(): Promise<void> {
    try {
      await this.deps.whenIdle();
      if (this.stopped) return;
      const result = runAlerts(this.deps.db, this.deps.now(), { manifest: this.deps.manifest });
      this.deps.log(`avisos: ${result.created} nuevos, ${result.resolved} cerrados`);
    } catch (error) {
      this.deps.log(`avisos: fallo inesperado (${(error as Error).name})`);
    }
  }
}

// Un trabajo por base: la importación y la sincronización lo despiertan sin conocerlo.
const registry = new WeakMap<Db, AlertJob>();

export function registerAlertJob(db: Db, job: AlertJob): void {
  registry.set(db, job);
}

/** Despierta el trabajo de esta base, si hay. En la CLI no hay ninguno: no hace nada. */
export function kickAlerts(db: Db): void {
  registry.get(db)?.kick();
}

export const ALERT_RUN_HOUR = 7;
const HALF_HOUR_MS = 30 * 60_000;

/** El siguiente 07:30 de Madrid, estrictamente después de `nowMs`. */
export function nextAlertRun(nowMs: number): number {
  return nextDailyRun(nowMs - HALF_HOUR_MS, ALERT_RUN_HOUR) + HALF_HOUR_MS;
}

export interface AlertSchedulerDeps {
  job: AlertJob;
  nowMs: () => number;
  setTimer?: ((fn: () => void, ms: number) => unknown) | undefined;
  clearTimer?: ((handle: unknown) => void) | undefined;
}

/** Al arrancar (si hoy falta la pasada) y cada día a las 07:30 de Madrid. */
export function startAlertScheduler(deps: AlertSchedulerDeps): { stop(): void } {
  const setTimer =
    deps.setTimer ??
    ((fn: () => void, ms: number) => {
      const handle = setTimeout(fn, ms);
      handle.unref();
      return handle;
    });
  const clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
  let timer: unknown;
  let stopped = false;

  const schedule = () => {
    if (stopped) return;
    const now = deps.nowMs();
    timer = setTimer(() => {
      deps.job.kick();
      schedule();
    }, nextAlertRun(now) - now);
  };

  if (deps.job.dueAtStartup()) deps.job.kick();
  schedule();
  return {
    stop() {
      stopped = true;
      if (timer !== undefined) clearTimer(timer);
    },
  };
}
