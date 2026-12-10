/** Una pasada de avisos (encargo 008, P2; H1-H9, H13, H14) con el libro inventado de Recibos. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { removeBill } from "../bills/actions";
import { movement, openBillsDb } from "../bills/test-support";
import type { Db } from "../db/db";
import { putAppSettings } from "../plan/settings";
import { runAlerts } from "./compute";
import {
  dismissAlert,
  existingAlerts,
  getSettings,
  getWeek,
  lastRun,
  saveRun,
  saveSettings,
} from "./store";
import { at, ledgerCounts, openAlertsDb, rows } from "./test-support";

let db: Db;
let big: string;

beforeEach(() => {
  ({ db, big } = openAlertsDb());
});
afterEach(() => db.close());

const NOON = at("2026-11-15", "12:00");
const types = () => rows(db).map((r) => r.type);

describe("la primera pasada", () => {
  it("crea el ritmo (150), el dinero parado de la cuenta de ahorro y nada de hitos (H3, H8, H9)", () => {
    const result = runAlerts(db, NOON);
    expect(result).toEqual({ day: "2026-11-15", created: expect.any(Number), resolved: 0 });
    const alerts = rows(db);
    expect(alerts.find((a) => a.key === "ritmo:2026-11:150")).toMatchObject({
      type: "PACE",
      state: "OPEN",
    });
    expect(alerts.filter((a) => a.type === "IDLE_MONEY").map((a) => a.key)).toEqual([
      "parado:ahorro:2026-11-15",
      "parado:banco:2026-11-15",
    ]);
    expect(types()).not.toContain("MILESTONE");
    expect(result.created).toBe(alerts.length);
  });

  it("guarda la pasada con la instantánea de patrimonio", () => {
    runAlerts(db, NOON);
    const run = lastRun(db);
    expect(run?.day).toBe("2026-11-15");
    expect(run?.snapshot.netCents).toEqual(expect.any(Number));
  });

  it("no escribe en el libro, la cola ni los recibos (cuentas antes y después)", () => {
    const before = ledgerCounts(db);
    runAlerts(db, NOON);
    runAlerts(db, at("2026-11-16", "09:00"));
    expect(ledgerCounts(db)).toEqual(before);
  });

  it("calcula igual sin Enable Banking ni manifiesto (H1)", () => {
    expect(() => runAlerts(db, NOON, { manifest: undefined })).not.toThrow();
  });
});

describe("H2: nunca se repite", () => {
  it("dos pasadas el mismo día y otra al día siguiente con el mismo hecho no crean nada", () => {
    runAlerts(db, NOON);
    const keys = rows(db).map((r) => r.key);
    expect(runAlerts(db, at("2026-11-15", "18:00")).created).toBe(0);
    expect(runAlerts(db, at("2026-11-16", "09:00")).created).toBe(0);
    expect(rows(db).map((r) => r.key)).toEqual(keys);
  });

  it("descartar un aviso y recalcular no lo vuelve a crear ni lo reabre", () => {
    runAlerts(db, NOON);
    const pace = existingAlerts(db).find((e) => e.key === "ritmo:2026-11:150");
    expect(pace).toBeDefined();
    dismissAlert(db, (pace as { id: number }).id, NOON);
    expect(runAlerts(db, at("2026-11-16", "09:00")).created).toBe(0);
    expect(rows(db).find((r) => r.key === "ritmo:2026-11:150")?.state).toBe("DISMISSED");
  });
});

describe("H3: ritmo", () => {
  it("el día 7 no avisa y el día 8 sí", () => {
    runAlerts(db, at("2026-11-07", "12:00"));
    expect(types()).not.toContain("PACE");
    runAlerts(db, at("2026-11-08", "12:00"));
    expect(types()).toContain("PACE");
  });

  it("recategorizar el gasto grande, de modo que ya no cuenta, lo resuelve", () => {
    runAlerts(db, NOON);
    db.prepare("UPDATE journal_entries SET category_id = NULL WHERE id = ?").run(big);
    const result = runAlerts(db, at("2026-11-16", "09:00"));
    expect(result.resolved).toBeGreaterThanOrEqual(1);
    expect(rows(db).find((r) => r.key === "ritmo:2026-11:150")?.state).toBe("RESOLVED");
  });
});

describe("H4-H6: recibos y nómina", () => {
  const late = at("2026-12-02", "09:00");

  it("un recibo que no llega avisa y, al llegar el cargo, se resuelve", () => {
    runAlerts(db, late);
    const lateAlerts = rows(db).filter((r) => r.type === "BILL_LATE");
    expect(lateAlerts.length).toBeGreaterThan(0);
    expect(lateAlerts.every((r) => r.state === "OPEN")).toBe(true);
    movement(db, "2026-12-01", -3990, "Adeudo MOVITEL TELECOM SLU");
    runAlerts(db, late);
    expect(rows(db).filter((r) => r.type === "BILL_LATE" && r.key.includes("2026-11-26"))).toEqual([
      expect.objectContaining({ state: "RESOLVED" }),
    ]);
  });

  it("borrar un recibo resuelve sus avisos", () => {
    runAlerts(db, late);
    const alert = rows(db).find((r) => r.type === "BILL_LATE");
    const billId = (alert as { key: string }).key.split(":")[1] as string;
    removeBill(db, billId, false, {
      today: "2026-12-02",
      now: late,
      newId: () => "x",
    });
    runAlerts(db, late);
    expect(rows(db).find((r) => r.key === (alert as { key: string }).key)?.state).toBe("RESOLVED");
  });
});

describe("H9: hitos", () => {
  it("un anterior más bajo y un paso pequeño cruzan; sin anterior, no", () => {
    saveSettings(
      db,
      { ...getSettings(db), milestones: { netStepCents: 100_000, loanPcts: [25, 50] } },
      NOON,
    );
    runAlerts(db, NOON);
    expect(types()).not.toContain("MILESTONE");
    // Otro día, con una instantánea anterior muy baja: el patrimonio de hoy ya la supera.
    saveRun(db, {
      day: "2026-11-14",
      ranAt: NOON,
      created: 0,
      resolved: 0,
      snapshot: { netCents: 0, loans: {} },
    });
    db.prepare("DELETE FROM alert_runs WHERE day = '2026-11-15'").run();
    runAlerts(db, at("2026-11-16", "10:00"));
    expect(rows(db).filter((r) => r.type === "MILESTONE")).toEqual([
      expect.objectContaining({ key: expect.stringMatching(/^hito:neto:/) }),
    ]);
  });
});

describe("H14: ajustes", () => {
  it("un tipo apagado no crea", () => {
    const s = getSettings(db);
    saveSettings(db, { ...s, enabled: { ...s.enabled, PACE: false } }, NOON);
    runAlerts(db, NOON);
    expect(types()).not.toContain("PACE");
  });

  it("cambiar el umbral de dinero parado no recrea el que ya hay", () => {
    runAlerts(db, NOON);
    const before = rows(db).filter((r) => r.type === "IDLE_MONEY").length;
    const s = getSettings(db);
    saveSettings(db, { ...s, idle: { ...s.idle, minCents: 100 } }, NOON);
    runAlerts(db, at("2026-11-16", "09:00"));
    expect(rows(db).filter((r) => r.type === "IDLE_MONEY")).toHaveLength(before);
  });
});

describe("H13: resumen de la semana", () => {
  it("el lunes crea el de la semana anterior y una segunda pasada no", () => {
    runAlerts(db, at("2026-11-16", "09:00"));
    const week = getWeek(db, "2026-11-09");
    expect(week?.facts).toMatchObject({ weekStart: "2026-11-09", weekEnd: "2026-11-15" });
    expect(week?.notified).toBe(false);
    runAlerts(db, at("2026-11-16", "18:00"));
    expect(
      db
        .prepare("SELECT COUNT(*) AS n FROM weekly_summaries WHERE week_start = '2026-11-09'")
        .get(),
    ).toEqual({ n: 1 });
  });

  it("si el lunes no hubo pasada, sale el martes (no se pierde)", () => {
    runAlerts(db, at("2026-11-17", "09:00"));
    expect(getWeek(db, "2026-11-09")).toBeDefined();
  });

  it("con el resumen apagado no lo crea", () => {
    const s = getSettings(db);
    saveSettings(db, { ...s, enabled: { ...s.enabled, WEEKLY: false } }, NOON);
    runAlerts(db, at("2026-11-16", "09:00"));
    expect(getWeek(db, "2026-11-09")).toBeUndefined();
  });

  it("sin libro (menos de 7 días) no hay resumen", () => {
    db.prepare("DELETE FROM splits").run();
    db.prepare("DELETE FROM journal_entries").run();
    runAlerts(db, at("2026-11-16", "09:00"));
    expect(getWeek(db, "2026-11-09")).toBeUndefined();
  });
});

describe("avisos del 010 (P3): techo y cuenta común", () => {
  const cap = (cents: number) => putAppSettings(db, { spendCap: { on: true, cents } }, NOON);
  const alertsOf = (type: string) => rows(db).filter((r) => r.type === type);

  it("con el techo apagado no hay SPEND_CAP y el ritmo sale como siempre", () => {
    runAlerts(db, NOON);
    expect(alertsOf("SPEND_CAP")).toEqual([]);
    expect(alertsOf("PACE")).toHaveLength(1);
  });

  it("el 90 % del techo crea el aviso y, con techo y ritmo el mismo día, solo sale el techo", () => {
    cap(50_000); // se llevan 450 €: el 90 %
    runAlerts(db, NOON);
    expect(alertsOf("SPEND_CAP").map((r) => r.key)).toEqual(["techo:2026-11:90"]);
    expect(alertsOf("PACE")).toEqual([]);
  });

  it("pasar el techo crea el del 100 %", () => {
    cap(40_000);
    runAlerts(db, NOON);
    expect(alertsOf("SPEND_CAP").map((r) => r.key)).toEqual(["techo:2026-11:100"]);
  });

  it("el techo apagado en Ajustes (SPEND_CAP) no crea nada y deja pasar el ritmo", () => {
    cap(40_000);
    const s = getSettings(db);
    saveSettings(db, { ...s, enabled: { ...s.enabled, SPEND_CAP: false } }, NOON);
    runAlerts(db, NOON);
    expect(alertsOf("SPEND_CAP")).toEqual([]);
    expect(alertsOf("PACE")).toHaveLength(1);
  });

  it("si el gasto baja (una devolución) por debajo del 90 %, el aviso del techo se resuelve", () => {
    cap(50_000);
    runAlerts(db, NOON);
    movement(db, "2026-11-15", 20_000, "DEVOLUCION", { category: "supermercado" });
    runAlerts(db, at("2026-11-16", "12:00"));
    expect(alertsOf("SPEND_CAP")[0]?.state).toBe("RESOLVED");
  });

  it("GOALS_OVERUSED mientras libre < 0, y se resuelve cuando deja de serlo", () => {
    putAppSettings(db, { sharedAccountId: "ahorro" }, NOON);
    db.prepare(
      `INSERT INTO goals (id, name, target_cents, saved_cents, due_on, created_at, updated_at)
       VALUES ('g1', 'Viaje', 2000000, 1500000, NULL, 'x', 'x')`,
    ).run();
    runAlerts(db, NOON);
    expect(alertsOf("GOALS_OVERUSED")).toEqual([
      { key: "comun:ahorro:2026-11", type: "GOALS_OVERUSED", state: "OPEN" },
    ]);
    db.prepare("UPDATE goals SET saved_cents = 100000 WHERE id = 'g1'").run();
    runAlerts(db, at("2026-11-16", "12:00"));
    expect(alertsOf("GOALS_OVERUSED")[0]?.state).toBe("RESOLVED");
  });

  it("sin cuenta común no hay aviso de lo apartado", () => {
    runAlerts(db, NOON);
    expect(alertsOf("GOALS_OVERUSED")).toEqual([]);
  });
});

describe("H8: el ritmo con el mes de nómina (010)", () => {
  let pdb: Db;
  const NOW12 = at("2026-11-12", "12:00");
  const paceRows = () =>
    pdb
      .prepare("SELECT key, state, facts_json FROM alerts WHERE type = 'PACE' ORDER BY key")
      .all() as unknown as Array<{ key: string; state: string; facts_json: string }>;

  beforeEach(() => {
    pdb = openBillsDb();
    for (const d of ["2026-07-31", "2026-08-31", "2026-09-30", "2026-10-30"]) {
      movement(pdb, d, 200_000, "TRANSFERENCIA DE EMPRESA GAMMA SL NOMINA", { category: "nomina" });
    }
    // 25 € de súper cada día del 31 jul al 12 nov, y un gasto grande el 10 nov.
    for (let day = 0; day <= 104; day++) {
      const on = new Date(Date.UTC(2026, 6, 31 + day)).toISOString().slice(0, 10);
      movement(pdb, on, -2_500, "MERCADONA", { category: "supermercado" });
    }
    movement(pdb, "2026-11-10", -30_000, "VIAJE", { category: "supermercado" });
  });
  afterEach(() => pdb.close());

  it("con PAYDAY el día es el del periodo, la base son los 3 anteriores y el aviso lleva el rango", () => {
    putAppSettings(pdb, { monthStart: "PAYDAY" }, NOW12);
    runAlerts(pdb, NOW12);
    const [pace, ...rest] = paceRows();
    expect(rest).toEqual([]);
    expect(pace?.key).toBe("ritmo:2026-11:150");
    expect(JSON.parse(pace?.facts_json ?? "{}")).toMatchObject({
      month: "2026-11",
      day: 14,
      currentCents: 65_000,
      baselineCents: 35_000,
      from: "2026-10-30",
      to: "2026-11-29",
    });
  });

  it("antes del día 8 del periodo no avisa, aunque el mes natural ya vaya por el 6", () => {
    putAppSettings(pdb, { monthStart: "PAYDAY" }, NOW12);
    runAlerts(pdb, at("2026-11-05", "12:00"));
    expect(paceRows()).toEqual([]);
  });

  it("cambiar el ajuste a mitad de periodo con un PACE abierto no crea otro", () => {
    runAlerts(pdb, NOW12);
    expect(paceRows().map((r) => [r.key, r.state])).toEqual([["ritmo:2026-11:150", "OPEN"]]);
    putAppSettings(pdb, { monthStart: "PAYDAY" }, NOW12);
    runAlerts(pdb, at("2026-11-13", "12:00"));
    expect(paceRows().map((r) => r.key)).toEqual(["ritmo:2026-11:150"]);
  });
});
