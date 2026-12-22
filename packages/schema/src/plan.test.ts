import { describe, expect, it } from "vitest";
import { AlertFacts } from "./alert";
import {
  AppSettings,
  AppSettingsPut,
  DEFAULT_APP_SETTINGS,
  GoalInput,
  GoalMove,
  GoalPatch,
  MonthStart,
  Period,
} from "./plan";

const period = {
  month: "2026-11",
  from: "2026-10-30",
  to: "2026-11-26",
  kind: "PAYDAY",
  late: false,
  expectedOn: null,
  note: null,
};

describe("Period", () => {
  it("valida un periodo de nómina y uno natural con nota", () => {
    expect(Period.safeParse(period).success).toBe(true);
    expect(Period.safeParse({ ...period, kind: "CALENDAR", note: "NO_PAYDAY" }).success).toBe(true);
  });

  it("rechaza fechas y meses mal escritos", () => {
    expect(Period.safeParse({ ...period, from: "30/10/2026" }).success).toBe(false);
    expect(Period.safeParse({ ...period, month: "2026-13" }).success).toBe(false);
    expect(Period.safeParse({ ...period, note: "OTRA" }).success).toBe(false);
  });
});

describe("AppSettings", () => {
  it("por defecto el mes empieza el día 1, sin cuenta común ni techo", () => {
    expect(DEFAULT_APP_SETTINGS).toEqual({
      monthStart: "DAY_1",
      sharedAccountId: null,
      spendCap: { on: false, cents: null },
      start: null,
      homeSharePct: null,
    });
    expect(AppSettings.safeParse(DEFAULT_APP_SETTINGS).success).toBe(true);
  });

  it("unos ajustes guardados antes del 018 (sin `start`) siguen valiendo tal cual", () => {
    const old = {
      monthStart: "PAYDAY",
      sharedAccountId: "comun",
      spendCap: { on: true, cents: 5 },
    };
    expect(AppSettings.parse(old)).toEqual({ ...old, start: null, homeSharePct: null });
  });

  it("la parte de la vivienda va de 1 a 100, y un cambio de otra cosa no la nombra", () => {
    expect(AppSettingsPut.parse({ monthStart: "DAY_1" })).toEqual({ monthStart: "DAY_1" });
    expect(AppSettingsPut.parse({ homeSharePct: null })).toEqual({ homeSharePct: null });
    for (const homeSharePct of [0, 101, 33.3]) {
      expect(AppSettingsPut.safeParse({ homeSharePct }).success).toBe(false);
    }
  });

  it("la forma de empezar no se cambia por los ajustes, sino por /api/setup", () => {
    const r = AppSettingsPut.safeParse({ start: { mode: "FROM_ZERO" } });
    expect(r.success && "start" in r.data).toBe(false);
  });

  it("rechaza un monthStart desconocido, con frase", () => {
    expect(MonthStart.safeParse("PAYDAY").success).toBe(true);
    const r = AppSettingsPut.safeParse({ monthStart: "DAY_15" });
    expect(r.success).toBe(false);
  });

  it("un PUT vacío no vale, y uno parcial sí", () => {
    const empty = AppSettingsPut.safeParse({});
    expect(empty.success).toBe(false);
    expect(empty.error?.issues[0]?.message).toBe("No hay nada que guardar");
    expect(AppSettingsPut.safeParse({ monthStart: "PAYDAY" }).success).toBe(true);
  });
});

describe("PACE con periodo", () => {
  const base = {
    type: "PACE",
    month: "2026-11",
    day: 12,
    currentCents: 90_000,
    baselineCents: 60_000,
    pct: 50,
    step: 150,
    topCategory: null,
  };
  it("acepta from y to, y un PACE del 008 sin ellos sigue validando", () => {
    expect(AlertFacts.safeParse({ ...base, from: "2026-10-30", to: "2026-11-26" }).success).toBe(
      true,
    );
    expect(AlertFacts.safeParse(base).success).toBe(true);
    expect(AlertFacts.safeParse({ ...base, from: "ayer" }).success).toBe(false);
  });
});

describe("objetivos (encargo 010, P3, H11)", () => {
  it("un nombre de 60 caracteres vale; de 61, no, con su frase", () => {
    expect(GoalInput.safeParse({ name: "a".repeat(60), targetCents: 1, dueOn: null }).success).toBe(
      true,
    );
    const r = GoalInput.safeParse({ name: "a".repeat(61), targetCents: 1, dueOn: null });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("El nombre puede tener hasta 60 caracteres");
  });

  it("el nombre vacío (o solo espacios) pide un nombre", () => {
    const r = GoalInput.safeParse({ name: "   ", targetCents: 1, dueOn: null });
    expect(r.error?.issues[0]?.message).toBe("Ponle un nombre al objetivo");
  });

  it("la meta 0 o negativa: «La meta tiene que ser mayor que 0»", () => {
    for (const targetCents of [0, -5]) {
      const r = GoalInput.safeParse({ name: "Viaje", targetCents, dueOn: null });
      expect(r.error?.issues[0]?.message).toBe("La meta tiene que ser mayor que 0");
    }
  });

  it("la fecha mala se rechaza y la buena o la ausente valen", () => {
    expect(GoalInput.safeParse({ name: "V", targetCents: 1, dueOn: "mañana" }).success).toBe(false);
    expect(GoalInput.safeParse({ name: "V", targetCents: 1, dueOn: "2027-07-01" }).success).toBe(
      true,
    );
  });

  it("apartar o quitar exige un importe mayor que 0; editar no puede ir vacío", () => {
    expect(GoalMove.safeParse({ cents: 0 }).error?.issues[0]?.message).toBe(
      "El importe tiene que ser mayor que 0",
    );
    expect(GoalMove.safeParse({ cents: 5000 }).success).toBe(true);
    expect(GoalPatch.safeParse({}).success).toBe(false);
    expect(GoalPatch.safeParse({ name: "Otro" }).success).toBe(true);
  });
});
