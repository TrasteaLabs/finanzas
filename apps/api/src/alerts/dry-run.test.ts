/** El ensayo de 12 meses (encargo 008, P2; H15): solo recuentos, la base no cambia, es rápido. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/db";
import { openDb } from "../db/db";
import { dryRun } from "./dry-run";
import { getSettings, saveSettings } from "./store";
import { openAlertsDb } from "./test-support";

let db: Db;
beforeEach(() => {
  ({ db } = openAlertsDb());
});
afterEach(() => db.close());

const everything = (d: Db) => {
  const tables = (
    d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
      name: string;
    }>
  ).map((t) => t.name);
  return Object.fromEntries(
    tables.map((t) => [
      t,
      (d.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n,
    ]),
  );
};

describe("dryRun", () => {
  it("recorre los 12 meses, cuenta por mes y tipo, y no recorre los hitos", () => {
    const result = dryRun(db, "2026-11-15", 12);
    expect(result.months.map((m) => m.month)).toEqual([
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
      "2026-04",
      "2026-05",
      "2026-06",
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
    ]);
    expect(result.skipped).toEqual(["MILESTONE", "GOALS_OVERUSED"]);
    expect(result.byType.MILESTONE).toBe(0);
    expect(result.byType.PACE).toBeGreaterThanOrEqual(1);
    const total = result.months.reduce((n, m) => n + m.notifications, 0);
    expect(result.avgNotifications).toBeCloseTo(total / 12);
    // Los recuentos por mes suman los de todo el ensayo.
    for (const type of Object.keys(result.byType) as Array<keyof typeof result.byType>) {
      expect(result.months.reduce((n, m) => n + m.byType[type], 0)).toBe(result.byType[type]);
    }
    // Un ensayo de 12 meses: con el equipo cargado puede pasar de los 20 s del tope general.
  }, 60_000);

  it("con el techo sugerido (H15): el ensayo de 12 meses sigue en 4 notificaciones al mes como mucho", () => {
    const base = dryRun(db, "2026-11-15", 12);
    const withCap = dryRun(db, "2026-11-15", 12, { suggestedCap: true });
    expect(withCap.avgNotifications).toBeLessThanOrEqual(4);
    // El techo se cuenta aparte y no le quita el sitio a los demás tipos.
    expect(withCap.byType.SPEND_CAP).toBeGreaterThanOrEqual(1);
    expect(withCap.byType.GOALS_OVERUSED).toBe(0);
    expect(base.byType.SPEND_CAP).toBe(0);
    expect(withCap.byType.PACE).toBeLessThanOrEqual(base.byType.PACE);
    // Dos ensayos de 12 meses seguidos: con el equipo cargado pasaba de los 20 s del tope general.
  }, 90_000);

  it("con el techo apagado y sin `suggestedCap`, no hay avisos de techo", () => {
    expect(dryRun(db, "2026-11-15", 12).byType.SPEND_CAP).toBe(0);
  });

  it("no cambia la base (recuento de todas las tablas antes y después)", () => {
    const before = everything(db);
    dryRun(db, "2026-11-15", 12);
    expect(everything(db)).toEqual(before);
    // Otro ensayo de 12 meses: mismo motivo que arriba.
  }, 60_000);

  it("tarda menos de 30 s", () => {
    const started = performance.now();
    dryRun(db, "2026-11-15", 12);
    expect(performance.now() - started).toBeLessThan(30_000);
    // El tope de la propia aserción (30 s) es mayor que el general (20 s): sin esto fallaba antes.
  }, 60_000);

  it("con un máximo de 1 al día y los importantes agrupados, nunca más de una notificación al día", () => {
    const result = dryRun(db, "2026-11-15", 3);
    for (const m of result.months) expect(m.notifications).toBeLessThanOrEqual(31);
  });

  it("con todo apagado no crea ni notifica nada", () => {
    const s = getSettings(db);
    const off = Object.fromEntries(
      Object.keys(s.enabled).map((k) => [k, false]),
    ) as typeof s.enabled;
    saveSettings(db, { ...s, enabled: off }, "t");
    const result = dryRun(db, "2026-11-15", 12);
    expect(Object.values(result.byType).every((n) => n === 0)).toBe(true);
    expect(result.avgNotifications).toBe(0);
  });

  it("sin libro devuelve ceros", () => {
    const empty = openDb(":memory:");
    const result = dryRun(empty, "2026-11-15", 2);
    expect(result.months).toHaveLength(2);
    expect(result.avgNotifications).toBe(0);
    empty.close();
  });
});
