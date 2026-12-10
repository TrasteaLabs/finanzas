/** El trabajo de avisos (encargo 008, P2; H1) con relojes falsos. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/db";
import { openDb } from "../db/db";
import { AlertJob, kickAlerts, nextAlertRun, registerAlertJob, startAlertScheduler } from "./job";
import { hasRunOn, lastRun } from "./store";

let db: Db;
let nowIso = "2026-11-15T10:00:00.000Z";
const logs: string[] = [];
let idleCalls = 0;

const make = (whenIdle: () => Promise<void> = async () => {}) =>
  new AlertJob({
    db,
    now: () => nowIso,
    whenIdle: async () => {
      idleCalls += 1;
      await whenIdle();
    },
    log: (line) => logs.push(line),
  });

beforeEach(() => {
  db = openDb(":memory:");
  nowIso = "2026-11-15T10:00:00.000Z";
  logs.length = 0;
  idleCalls = 0;
});
afterEach(() => db.close());

describe("AlertJob", () => {
  it("al arrancar sin pasada de hoy, corre; con pasada de hoy, no (H1)", async () => {
    const job = make();
    const scheduler = startAlertScheduler({ job, nowMs: () => Date.parse(nowIso) });
    await job.idle();
    scheduler.stop();
    expect(hasRunOn(db, "2026-11-15")).toBe(true);
    expect(job.dueAtStartup()).toBe(false);
    const before = idleCalls;
    const again = startAlertScheduler({ job, nowMs: () => Date.parse(nowIso) });
    await job.idle();
    again.stop();
    expect(idleCalls).toBe(before);
  });

  it("con el PC apagado tres días, al arrancar hay una sola pasada, la de hoy", async () => {
    const job = make();
    nowIso = "2026-11-12T10:00:00.000Z";
    await new Promise<void>((resolve) => {
      job.kick();
      void job.idle().then(resolve);
    });
    nowIso = "2026-11-15T10:00:00.000Z";
    const scheduler = startAlertScheduler({ job, nowMs: () => Date.parse(nowIso) });
    await job.idle();
    scheduler.stop();
    const days = db.prepare("SELECT day FROM alert_runs ORDER BY day").all();
    expect(days).toEqual([{ day: "2026-11-12" }, { day: "2026-11-15" }]);
  });

  it("a las 07:30 de Madrid corre (temporizador falso)", async () => {
    const job = make();
    let fire: (() => void) | undefined;
    let delay = 0;
    // 06:00 Madrid: la siguiente es en una hora y media.
    nowIso = "2026-11-16T05:00:00.000Z";
    const scheduler = startAlertScheduler({
      job,
      nowMs: () => Date.parse(nowIso),
      setTimer: (fn, ms) => {
        fire = fn;
        delay = ms;
        return 1;
      },
      clearTimer: () => {},
    });
    await job.idle();
    expect(delay).toBe(90 * 60_000);
    const runsAtStart = db.prepare("SELECT COUNT(*) AS n FROM alert_runs").get();
    nowIso = "2026-11-16T06:30:00.000Z";
    fire?.();
    await job.idle();
    scheduler.stop();
    expect(runsAtStart).toEqual({ n: 1 });
    expect(lastRun(db)?.ranAt).toBe("2026-11-16T06:30:00.000Z");
  });

  it("nextAlertRun: antes y después de las 07:30, y en el cambio de hora", () => {
    const iso = (ms: number) => new Date(ms).toISOString();
    expect(iso(nextAlertRun(Date.parse("2026-11-16T06:00:00.000Z")))).toBe(
      "2026-11-16T06:30:00.000Z",
    );
    expect(iso(nextAlertRun(Date.parse("2026-11-16T06:30:00.000Z")))).toBe(
      "2026-11-17T06:30:00.000Z",
    );
    expect(iso(nextAlertRun(Date.parse("2026-11-16T06:10:00.000Z")))).toBe(
      "2026-11-16T06:30:00.000Z",
    );
    expect(iso(nextAlertRun(Date.parse("2026-03-29T00:00:00.000Z")))).toBe(
      "2026-03-29T05:30:00.000Z",
    );
  });

  it("los avisos que llegan con una pasada en marcha piden una más, no una por cada uno", async () => {
    let release: (() => void) | undefined;
    const job = make(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    job.kick();
    await Promise.resolve();
    job.kick();
    job.kick();
    job.kick();
    release?.();
    // La segunda pasada también espera al clasificador.
    await new Promise((r) => setTimeout(r, 5));
    release?.();
    await job.idle();
    expect(idleCalls).toBe(2);
  });

  it("un fallo no lanza: anota solo el tipo de error", async () => {
    db.exec("DROP TABLE alert_runs");
    const job = make();
    job.kick();
    await job.idle();
    expect(logs.at(-1)).toMatch(/^avisos: fallo inesperado \(\w+\)$/);
  });

  it("parado, no hace pasadas", async () => {
    const job = make();
    job.stop();
    job.kick();
    await job.idle();
    expect(idleCalls).toBe(0);
  });

  it("kickAlerts despierta al trabajo registrado y, sin ninguno, no hace nada", async () => {
    expect(() => kickAlerts(db)).not.toThrow();
    const job = make();
    registerAlertJob(db, job);
    kickAlerts(db);
    await job.idle();
    expect(hasRunOn(db, "2026-11-15")).toBe(true);
    expect(logs[0]).toMatch(/^avisos: \d+ nuevos, \d+ cerrados$/);
  });

  it("parar el planificador cancela el temporizador", () => {
    const job = make();
    job.stop();
    const cleared: unknown[] = [];
    const scheduler = startAlertScheduler({
      job,
      nowMs: () => Date.parse(nowIso),
      setTimer: () => "t1",
      clearTimer: (h) => cleared.push(h),
    });
    scheduler.stop();
    expect(cleared).toEqual(["t1"]);
  });
});
