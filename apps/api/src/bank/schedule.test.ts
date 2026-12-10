/**
 * Trabajo diario de 4d: las 07:00 de Madrid (invierno, verano y el día del cambio de hora), la de
 * al arrancar si el PC estuvo apagado y la diaria con un temporizador falso.
 */
import { describe, expect, it } from "vitest";
import { madridClock, nextDailyRun, previousDailyRun, startBankScheduler } from "./schedule";
import type { BankSync } from "./sync";

const at = (iso: string) => Date.parse(iso);
const iso = (ms: number) => new Date(ms).toISOString();

describe("nextDailyRun: las 07:00 de Madrid", () => {
  it.each([
    // Invierno (UTC+1): las 07:00 son las 06:00 UTC.
    ["2026-11-05T09:00:00.000Z", "2026-11-06T06:00:00.000Z"],
    ["2026-11-05T05:59:00.000Z", "2026-11-05T06:00:00.000Z"],
    ["2026-11-05T06:00:00.000Z", "2026-11-06T06:00:00.000Z"],
    // Tarde en Madrid pero ya otro día en UTC no cambia nada: 23:30 de Madrid = 22:30 UTC.
    ["2026-11-05T22:30:00.000Z", "2026-11-06T06:00:00.000Z"],
    // Verano (UTC+2): las 05:00 UTC.
    ["2026-07-01T04:00:00.000Z", "2026-07-01T05:00:00.000Z"],
    ["2026-07-01T23:30:00.000Z", "2026-07-02T05:00:00.000Z"],
    // Cambio de hora (29 de marzo de 2026, a las 02:00 pasan a ser las 03:00).
    ["2026-03-29T00:30:00.000Z", "2026-03-29T05:00:00.000Z"],
    ["2026-10-25T00:30:00.000Z", "2026-10-25T06:00:00.000Z"],
  ])("%s → %s", (now, next) => {
    expect(iso(nextDailyRun(at(now)))).toBe(next);
  });
});

describe("previousDailyRun: las últimas 07:00 de Madrid que ya pasaron", () => {
  it.each([
    // Invierno (UTC+1).
    ["2026-11-09T11:33:00.000Z", "2026-11-09T06:00:00.000Z"],
    ["2026-11-10T05:59:00.000Z", "2026-11-09T06:00:00.000Z"],
    // Justo a las 07:00 ya cuenta la de hoy.
    ["2026-11-10T06:00:00.000Z", "2026-11-10T06:00:00.000Z"],
    // 23:30 de Madrid = 22:30 UTC: la de ese mismo día.
    ["2026-11-05T22:30:00.000Z", "2026-11-05T06:00:00.000Z"],
    // Verano (UTC+2).
    ["2026-07-01T04:59:00.000Z", "2026-06-30T05:00:00.000Z"],
    // Cambio de hora de octubre (25/10/2026, a las 03:00 vuelven a ser las 02:00).
    ["2026-10-25T05:30:00.000Z", "2026-10-24T05:00:00.000Z"],
    ["2026-10-25T06:00:00.000Z", "2026-10-25T06:00:00.000Z"],
    // Cambio de hora de marzo (29/03/2026).
    ["2026-03-29T04:59:00.000Z", "2026-03-28T06:00:00.000Z"],
    ["2026-03-29T05:00:00.000Z", "2026-03-29T05:00:00.000Z"],
  ])("%s → %s", (now, previous) => {
    expect(iso(previousDailyRun(at(now)))).toBe(previous);
  });
});

/** Sincronización falsa: apunta qué se lanzó. */
function fakeSync(options: { ready?: boolean; due?: boolean; fail?: boolean } = {}) {
  const runs: string[] = [];
  const sync = {
    get ready() {
      return options.ready ?? true;
    },
    dueAtStartup: () => options.due ?? false,
    run: async (trigger: string) => {
      runs.push(trigger);
      if (options.fail) throw new Error("No hay ninguna conexión con el banco");
      return {};
    },
  } as unknown as BankSync;
  return { sync, runs };
}

function fakeTimers() {
  const pending: Array<{ fn: () => void; ms: number; cleared: boolean }> = [];
  return {
    pending,
    setTimer: (fn: () => void, ms: number) => {
      const timer = { fn, ms, cleared: false };
      pending.push(timer);
      return timer;
    },
    clearTimer: (handle: unknown) => {
      (handle as { cleared: boolean }).cleared = true;
    },
  };
}

describe("startBankScheduler", () => {
  it("al arrancar sincroniza si toca y programa la de las 07:00", async () => {
    const { sync, runs } = fakeSync({ due: true });
    const timers = fakeTimers();
    let now = at("2026-11-05T09:00:00.000Z");
    const scheduler = startBankScheduler({ sync, nowMs: () => now, log: () => {}, ...timers });
    await scheduler.startup;
    expect(runs).toEqual(["STARTUP"]);
    expect(timers.pending).toHaveLength(1);
    expect(timers.pending[0]?.ms).toBe(21 * 3_600_000);

    // Llega la hora: sincroniza y programa la del día siguiente.
    now = at("2026-11-06T06:00:00.000Z");
    timers.pending[0]?.fn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runs).toEqual(["STARTUP", "SCHEDULED"]);
    expect(timers.pending).toHaveLength(2);
    expect(timers.pending[1]?.ms).toBe(24 * 3_600_000);

    scheduler.stop();
    expect(timers.pending[1]?.cleared).toBe(true);
  });

  it("si la última buena es reciente, al arrancar no hace nada", async () => {
    const { sync, runs } = fakeSync({ due: false });
    const scheduler = startBankScheduler({
      sync,
      nowMs: () => at("2026-11-05T09:00:00.000Z"),
      log: () => {},
      ...fakeTimers(),
    });
    await scheduler.startup;
    expect(runs).toEqual([]);
    scheduler.stop();
  });

  it("sin conexión la diaria no hace nada, y un fallo se anota sin parar el servidor", async () => {
    const quiet = fakeSync({ ready: false });
    const timers = fakeTimers();
    const s1 = startBankScheduler({
      sync: quiet.sync,
      nowMs: () => at("2026-11-05T09:00:00.000Z"),
      log: () => {},
      ...timers,
    });
    timers.pending[0]?.fn();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(quiet.runs).toEqual([]);
    s1.stop();

    const failing = fakeSync({ due: true, fail: true });
    const logs: string[] = [];
    const s2 = startBankScheduler({
      sync: failing.sync,
      nowMs: () => at("2026-11-05T09:00:00.000Z"),
      log: (line) => logs.push(line),
      ...fakeTimers(),
    });
    await s2.startup;
    expect(logs).toEqual([
      "no se pudo sincronizar con el banco: No hay ninguna conexión con el banco",
    ]);
    s2.stop();
  });

  it("con el temporizador de verdad no deja el proceso colgado", () => {
    const { sync } = fakeSync();
    const scheduler = startBankScheduler({ sync, nowMs: () => Date.now(), log: () => {} });
    scheduler.stop();
  });
});

describe("madridClock (encargo 008): fecha, hora y día de la semana en Madrid", () => {
  it.each([
    // Domingo, invierno (UTC+1).
    ["2026-11-15T10:30:00.000Z", { date: "2026-11-15", time: "11:30", weekday: 7 }],
    // Lunes.
    ["2026-11-16T08:05:00.000Z", { date: "2026-11-16", time: "09:05", weekday: 1 }],
    // 23:30 UTC ya es el día siguiente en Madrid.
    ["2026-11-16T23:30:00.000Z", { date: "2026-11-17", time: "00:30", weekday: 2 }],
    // Nochevieja: 23:59 en Madrid.
    ["2026-12-31T22:59:00.000Z", { date: "2026-12-31", time: "23:59", weekday: 4 }],
    // Cambio de hora de marzo: 00:59 UTC aún es +1 (01:59) y a la 01:00 UTC pasan a ser las 03:00.
    ["2026-03-29T00:59:00.000Z", { date: "2026-03-29", time: "01:59", weekday: 7 }],
    ["2026-03-29T01:00:00.000Z", { date: "2026-03-29", time: "03:00", weekday: 7 }],
    // Cambio de octubre: 00:59 UTC son las 02:59 (+2) y a la 01:00 UTC las 02:00 (+1).
    ["2026-10-25T00:59:00.000Z", { date: "2026-10-25", time: "02:59", weekday: 7 }],
    ["2026-10-25T01:00:00.000Z", { date: "2026-10-25", time: "02:00", weekday: 7 }],
  ])("%s", (now, expected) => {
    expect(madridClock(at(now))).toEqual(expected);
  });
});
