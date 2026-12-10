import { describe, expect, it } from "vitest";
import {
  ALERT_LEVEL,
  AlertFacts,
  AlertSettings,
  AlertType,
  DEFAULT_ALERT_SETTINGS,
  DryRunResult,
  NotifiedBody,
  PanelAlerts,
  WeekFacts,
} from "./alert";

const FACTS = [
  {
    type: "PACE",
    month: "2026-11",
    day: 12,
    currentCents: 90_000,
    baselineCents: 60_000,
    pct: 50,
    step: 150,
    topCategory: { id: "comida", name: "Comida", diffCents: 20_000 },
  },
  {
    type: "PACE",
    month: "2026-11",
    day: 12,
    currentCents: 1,
    baselineCents: 1,
    pct: 25,
    step: 125,
    topCategory: null,
  },
  {
    type: "BILL_LATE",
    billId: "b1",
    billName: "Teléfono",
    dueOn: "2026-11-05",
    expectedCents: 3_000,
  },
  {
    type: "BILL_UP",
    billId: "b1",
    billName: "Seguro",
    fromCents: 1_000,
    toCents: 1_200,
    pct: 20,
    chargeOn: "2026-11-03",
  },
  {
    type: "PAYDAY_SHORT",
    accountId: "bbva",
    paydayOn: "2026-11-30",
    balanceCents: 100,
    pendingCents: 500,
    shortCents: 400,
  },
  {
    type: "SAVINGS_RATE",
    from: "2026-08",
    to: "2026-10",
    ratePct: -4,
    previousPct: null,
    reason: "NEGATIVE",
  },
  {
    type: "IDLE_MONEY",
    accountId: "bbva",
    accountName: "Cuenta",
    days: 60,
    thresholdCents: 500_000,
    minCents: 510_000,
  },
  { type: "MILESTONE", kind: "NET", levelCents: 2_000_000 },
  { type: "MILESTONE", kind: "LOAN", loanId: "l1", loanName: "Hipoteca", pct: 25 },
] as const;

describe("AlertFacts", () => {
  it.each(FACTS)("valida $type", (f) => {
    expect(AlertFacts.parse(f)).toEqual(f);
  });

  it("rechaza un escalón desconocido y un tipo desconocido", () => {
    expect(AlertFacts.safeParse({ ...FACTS[0], step: 130 }).success).toBe(false);
    expect(AlertFacts.safeParse({ type: "OTRO" }).success).toBe(false);
  });

  it("los cuatro primeros tipos son importantes y el resto informativos", () => {
    expect(AlertType.options.map((t) => ALERT_LEVEL[t])).toEqual([
      "IMPORTANT",
      "IMPORTANT",
      "IMPORTANT",
      "IMPORTANT",
      "INFO",
      "INFO",
      "INFO",
      "IMPORTANT",
      "INFO",
    ]);
  });

  it("los dos tipos del 010 validan sus hechos", () => {
    const cap = {
      type: "SPEND_CAP",
      month: "2026-11",
      from: "2026-11-01",
      to: "2026-11-30",
      step: 90,
      spentCents: 90_000,
      capCents: 100_000,
      pct: 90,
    };
    const goals = {
      type: "GOALS_OVERUSED",
      accountId: "a1",
      accountName: "Común",
      balanceCents: 40_000,
      savedCents: 50_000,
      usedCents: 10_000,
    };
    expect(AlertFacts.parse(cap)).toEqual(cap);
    expect(AlertFacts.parse(goals)).toEqual(goals);
    expect(AlertFacts.safeParse({ ...cap, step: 95 }).success).toBe(false);
  });
});

describe("AlertSettings", () => {
  const bad = (patch: (s: typeof DEFAULT_ALERT_SETTINGS) => unknown) => {
    const copy = structuredClone(DEFAULT_ALERT_SETTINGS);
    return AlertSettings.safeParse(patch(copy) ?? copy);
  };
  const paths = (r: ReturnType<typeof bad>) =>
    r.success ? [] : r.error.issues.map((i) => i.path.join("."));

  it("los valores por defecto son los de la coordinadora y validan", () => {
    expect(AlertSettings.parse(DEFAULT_ALERT_SETTINGS)).toEqual(DEFAULT_ALERT_SETTINGS);
    expect(DEFAULT_ALERT_SETTINGS.window).toEqual({ from: "09:00", to: "21:00" });
    expect(DEFAULT_ALERT_SETTINGS.maxPerDay).toBe(1);
    expect(DEFAULT_ALERT_SETTINGS.idle).toEqual({ minCents: 500_000, days: 60 });
    expect(DEFAULT_ALERT_SETTINGS.milestones).toEqual({
      netStepCents: 1_000_000,
      loanPcts: [25, 50, 75, 100],
    });
    expect(DEFAULT_ALERT_SETTINGS.weekly).toEqual({ weekday: 1, from: "09:00" });
  });

  it("los ajustes guardados por el 008 (sin las claves nuevas) validan y quedan encendidos", () => {
    const old = structuredClone(DEFAULT_ALERT_SETTINGS) as Record<string, unknown>;
    const enabled = { ...(old.enabled as Record<string, boolean>) };
    delete enabled.SPEND_CAP;
    delete enabled.GOALS_OVERUSED;
    const r = AlertSettings.parse({ ...old, enabled });
    expect(r.enabled.SPEND_CAP).toBe(true);
    expect(r.enabled.GOALS_OVERUSED).toBe(true);
  });

  it("rechaza la ventana vacía, con una frase", () => {
    const r = bad((s) => {
      s.window = { from: "21:00", to: "09:00" };
    });
    expect(paths(r)).toContain("window.to");
    expect(r.success ? "" : r.error.issues[0]?.message).toContain("La ventana está vacía");
    expect(
      paths(
        bad((s) => {
          s.window = { from: "10:00", to: "10:00" };
        }),
      ),
    ).toContain("window.to");
  });

  it("rechaza maxPerDay 0 y 6", () => {
    expect(
      paths(
        bad((s) => {
          s.maxPerDay = 0;
        }),
      ),
    ).toContain("maxPerDay");
    expect(
      paths(
        bad((s) => {
          s.maxPerDay = 6;
        }),
      ),
    ).toContain("maxPerDay");
  });

  it("rechaza importes y días fuera de rango", () => {
    expect(
      paths(
        bad((s) => {
          s.idle.minCents = 0;
        }),
      ),
    ).toContain("idle.minCents");
    expect(
      paths(
        bad((s) => {
          s.idle.days = 6;
        }),
      ),
    ).toContain("idle.days");
    expect(
      paths(
        bad((s) => {
          s.milestones.netStepCents = -1;
        }),
      ),
    ).toContain("milestones.netStepCents");
  });

  it("rechaza porcentajes de préstamo fuera de 1-100, vacíos, demasiados o repetidos", () => {
    expect(
      paths(
        bad((s) => {
          s.milestones.loanPcts = [0];
        }),
      ),
    ).toContain("milestones.loanPcts.0");
    expect(
      paths(
        bad((s) => {
          s.milestones.loanPcts = [101];
        }),
      ),
    ).toContain("milestones.loanPcts.0");
    expect(
      paths(
        bad((s) => {
          s.milestones.loanPcts = [];
        }),
      ),
    ).toContain("milestones.loanPcts");
    expect(
      paths(
        bad((s) => {
          s.milestones.loanPcts = [10, 20, 30, 40, 50];
        }),
      ),
    ).toContain("milestones.loanPcts");
    const dup = bad((s) => {
      s.milestones.loanPcts = [25, 25];
    });
    expect(paths(dup)).toContain("milestones.loanPcts");
    expect(dup.success ? "" : dup.error.issues[0]?.message).toContain("repetirse");
  });

  it("rechaza un día de la semana 8 y una hora del resumen fuera de la ventana", () => {
    expect(
      paths(
        bad((s) => {
          s.weekly.weekday = 8;
        }),
      ),
    ).toContain("weekly.weekday");
    expect(
      paths(
        bad((s) => {
          s.weekly.from = "08:00";
        }),
      ),
    ).toContain("weekly.from");
    expect(
      paths(
        bad((s) => {
          s.weekly.from = "21:00";
        }),
      ),
    ).toContain("weekly.from");
  });

  it("rechaza una hora mal escrita", () => {
    expect(
      paths(
        bad((s) => {
          s.window.from = "9:00";
        }),
      ),
    ).toContain("window.from");
    expect(
      paths(
        bad((s) => {
          s.window.to = "24:00";
        }),
      ),
    ).toContain("window.to");
  });
});

describe("el resto de tipos", () => {
  const week = {
    weekStart: "2026-11-02",
    weekEnd: "2026-11-08",
    spentCents: 21_460,
    avg4Cents: null,
    billsPaid: { count: 2, cents: 5_000 },
    billsComing: { count: 4, cents: 120_930 },
    alertsCreated: 3,
    alertsOpen: 1,
    netChangeCents: null,
    good: [
      { kind: "BELOW_PACE", pct: 12 },
      { kind: "BILL_DOWN", billName: "Móvil", fromCents: 2_000, toCents: 1_500 },
    ],
  };

  it("WeekFacts valida", () => {
    expect(WeekFacts.parse(week)).toEqual(week);
  });

  it("NotifiedBody admite un resumen opcional", () => {
    expect(NotifiedBody.parse({ alertIds: [1, 2] })).toEqual({ alertIds: [1, 2] });
    expect(NotifiedBody.parse({ alertIds: [], weekStart: "2026-11-02" }).weekStart).toBe(
      "2026-11-02",
    );
  });

  it("PanelAlerts admite como mucho 3 avisos a la vista", () => {
    const v = {
      id: 1,
      key: "k",
      type: "BILL_LATE",
      level: "IMPORTANT",
      state: "OPEN",
      createdOn: "2026-11-05",
      facts: FACTS[2],
    };
    const base = {
      top: [v],
      openCount: 1,
      importantCount: 1,
      lastRunAt: null,
      allOff: false,
      week: null,
    };
    expect(PanelAlerts.safeParse(base).success).toBe(true);
    expect(PanelAlerts.safeParse({ ...base, top: [v, v, v, v] }).success).toBe(false);
  });

  it("DryRunResult pide todos los tipos por mes", () => {
    const byType = Object.fromEntries(AlertType.options.map((t) => [t, 0]));
    const ok = {
      months: [{ month: "2026-10", notifications: 2, byType }],
      avgNotifications: 2,
      byType,
      skipped: ["MILESTONE"],
    };
    expect(DryRunResult.safeParse(ok).success).toBe(true);
    expect(DryRunResult.safeParse({ ...ok, byType: { PACE: 1 } }).success).toBe(false);
  });
});
