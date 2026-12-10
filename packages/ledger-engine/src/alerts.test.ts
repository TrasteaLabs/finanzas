import type { AlertSettings } from "@finanzas/schema";
import { DEFAULT_ALERT_SETTINGS } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import {
  billCandidates,
  type Candidate,
  capCheck,
  goalsCheck,
  idleCheck,
  milestoneCheck,
  notificationPlan,
  paceCheck,
  planRun,
  savingsCheck,
  savingsRatePct,
  sortAlerts,
  weekFacts,
} from "./alerts";
import {
  billRow,
  closes,
  days,
  flatSeries,
  months,
  SNAPSHOT_A,
  SNAPSHOT_B,
  spendingBook,
} from "./alerts.fixtures";
import { daysBetween } from "./dates";
import { calendarPeriod } from "./period";

const S = DEFAULT_ALERT_SETTINGS;
const pace = (
  rows: Parameters<typeof paceCheck>[0],
  today: string,
  start: string | null = "2025-01-01",
  known: string[] = [],
) => paceCheck(rows, today, start, known);
const key = (r: { create: Candidate[] }) => r.create.map((c) => c.key);

describe("fixtures", () => {
  it("days y months generan secuencias", () => {
    expect(days("2026-02-27", 3)).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
    expect(months("2025-11", "2026-02")).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });
});

describe("paceCheck (H3)", () => {
  const extra = (on: string, cents: number, id = "viaje", name = "Viajes") => ({
    on,
    categoryId: id,
    categoryName: name,
    cents,
  });
  // Cada mes, hasta el día 12: 12 × 25 € + 90 € del día 1 = 390 €.
  const upTo12 = (add: ReturnType<typeof extra>[] = []) =>
    spendingBook("2026-08-01", "2026-11-12", add);

  it("un mes normal no avisa", () => {
    expect(pace(upTo12(), "2026-11-12").create).toEqual([]);
  });

  it("el día 7 no avisa y el 8 sí, con la misma historia", () => {
    const rows = spendingBook("2026-08-01", "2026-11-08", [extra("2026-11-03", 50_000)]);
    expect(pace(rows, "2026-11-07").create).toEqual([]);
    expect(key(pace(rows, "2026-11-08"))).toEqual(["ritmo:2026-11:150"]);
  });

  it("un gasto grande el día 12 da el escalón 125 y nombra la categoría", () => {
    const r = pace(upTo12([extra("2026-11-12", 10_000)]), "2026-11-12");
    expect(r.create).toHaveLength(1);
    expect(r.create[0]?.key).toBe("ritmo:2026-11:125");
    expect(r.create[0]?.facts).toMatchObject({
      type: "PACE",
      month: "2026-11",
      day: 12,
      baselineCents: 39_000,
      currentCents: 49_000,
      pct: 25,
      step: 125,
      topCategory: { id: "viaje", name: "Viajes", diffCents: 10_000 },
    });
    expect(r.alive).toEqual(["ritmo:2026-11:150"]);
  });

  it("un gasto aún mayor da solo el escalón 150 y mantiene vivo el 125", () => {
    const r = pace(upTo12([extra("2026-11-12", 20_000)]), "2026-11-12");
    expect(key(r)).toEqual(["ritmo:2026-11:150"]);
    expect(r.alive).toEqual(["ritmo:2026-11:125"]);
  });

  it("menos de 100 € por encima no avisa aunque pase el 25 %", () => {
    expect(pace(upTo12([extra("2026-11-12", 9_999)]), "2026-11-12").create).toEqual([]);
    expect(key(pace(upTo12([extra("2026-11-12", 10_000)]), "2026-11-12"))).toEqual([
      "ritmo:2026-11:125",
    ]);
  });

  it("más de 100 € por encima pero menos del 25 % no avisa", () => {
    const hist = ["2026-08", "2026-09", "2026-10"].map((m) => extra(`${m}-02`, 100_000));
    const rows = spendingBook("2026-08-01", "2026-11-10", [...hist, extra("2026-11-02", 115_000)]);
    // Base 1.340 €; este mes, 1.490 €: +150 € pero solo un 11 %.
    expect(pace(rows, "2026-11-10").create).toEqual([]);
  });

  it("si el libro empieza a mitad del mes más antiguo, no avisa (la media saldría baja)", () => {
    const rows = upTo12([extra("2026-11-12", 20_000)]);
    expect(pace(rows, "2026-11-12", "2026-08-02").create).toEqual([]);
    expect(pace(rows, "2026-11-12", null).create).toEqual([]);
    expect(pace(rows, "2026-11-12", "2026-08-01").create).toHaveLength(1);
  });

  it("si el escalón 150 ya se dio este mes, el 125 no vuelve a crearse", () => {
    const rows = upTo12([extra("2026-11-12", 10_000)]);
    const r = pace(rows, "2026-11-12", "2025-01-01", ["ritmo:2026-11:150"]);
    expect(r.create).toEqual([]);
    expect(r.alive).toEqual(["ritmo:2026-11:150"]);
    expect(pace(rows, "2026-11-12", "2025-01-01", ["ritmo:2026-10:150"]).create).toHaveLength(1);
  });

  it("con menos de 3 meses de historia no avisa", () => {
    const rows = spendingBook("2026-09-01", "2026-11-12", [extra("2026-11-12", 80_000)]);
    expect(pace(rows, "2026-11-12").create).toEqual([]);
  });

  it("sin gasto comparable en la historia (media 0) no avisa", () => {
    const hist = ["2026-08-31", "2026-09-30", "2026-10-31"].map((on) => extra(on, 100, "x", "X"));
    expect(pace([...hist, extra("2026-11-12", 80_000)], "2026-11-12").create).toEqual([]);
  });

  it("el «mismo día» de un mes corto es su último día", () => {
    // 31 de enero frente a noviembre (30 días): toda su base cuenta.
    const jan = spendingBook("2025-10-01", "2026-01-31", [extra("2026-01-31", 60_000)]);
    expect(key(pace(jan, "2026-01-31"))).toEqual(["ritmo:2026-01:150"]);
    // 31 de marzo frente a febrero (28 días).
    const mar = spendingBook("2025-12-01", "2026-03-31", [extra("2026-03-31", 60_000)]);
    expect(key(pace(mar, "2026-03-31"))).toEqual(["ritmo:2026-03:150"]);
  });

  it("ignora los apuntes posteriores a hoy", () => {
    const rows = spendingBook("2026-08-01", "2026-11-30", [extra("2026-11-12", 10_000)]);
    expect(pace(rows, "2026-11-12").create[0]?.facts).toMatchObject({ currentCents: 49_000 });
  });

  it("nombra la categoría que más explica la diferencia, no la que baja", () => {
    const hist = months("2026-08", "2026-10").map((m) => extra(`${m}-02`, 40_000, "a", "A"));
    const r = pace(
      [
        ...hist,
        extra("2026-11-02", 20_000, "a", "A"), // baja respecto a su media
        extra("2026-11-03", 30_000, "b", "B"),
        extra("2026-11-04", 100_000, "c", "C"),
        extra("2026-11-05", 10_000, "e", "E"),
      ],
      "2026-11-12",
    );
    expect(r.create[0]?.facts).toMatchObject({ topCategory: { id: "c", diffCents: 100_000 } });
  });
});

describe("savingsCheck (H7)", () => {
  const base = closes("2026-05", "2026-10");
  const last3 = (spendingCents: number) =>
    closes("2026-05", "2026-10", {
      "2026-08": { spendingCents },
      "2026-09": { spendingCents },
      "2026-10": { spendingCents },
    });

  it("una tasa estable no avisa", () => {
    expect(savingsCheck(base, "2026-11-03").create).toEqual([]);
  });

  it("una tasa negativa avisa con la clave del mes", () => {
    const r = savingsCheck(last3(230_000), "2026-11-03");
    expect(r.create[0]?.key).toBe("tasa:2026-11");
    expect(r.create[0]?.facts).toMatchObject({
      type: "SAVINGS_RATE",
      from: "2026-08",
      to: "2026-10",
      ratePct: -15,
      previousPct: 25,
      reason: "NEGATIVE",
    });
  });

  it("un cambio de 9 puntos no avisa y de 10 sí", () => {
    expect(savingsCheck(last3(168_000), "2026-11-03").create).toEqual([]); // 25 → 16
    const r = savingsCheck(last3(170_000), "2026-11-03"); // 25 → 15
    expect(r.create[0]?.facts).toMatchObject({ ratePct: 15, previousPct: 25, reason: "CHANGE" });
  });

  it("una mejora de 10 puntos o más también es un cambio", () => {
    expect(savingsCheck(last3(120_000), "2026-11-03").create[0]?.facts).toMatchObject({
      ratePct: 40,
      reason: "CHANGE",
    });
  });

  it("sin los 3 meses cerrados o sin ingresos, nada", () => {
    expect(savingsCheck(closes("2026-09", "2026-10"), "2026-11-03").create).toEqual([]);
    const zero = closes("2026-05", "2026-10", {
      "2026-08": { incomeCents: 0 },
      "2026-09": { incomeCents: 0 },
      "2026-10": { incomeCents: 0 },
    });
    expect(savingsCheck(zero, "2026-11-03").create).toEqual([]);
  });

  it("sin los 3 meses anteriores solo avisa si es negativa", () => {
    const neg = closes("2026-08", "2026-10", { "2026-09": { spendingCents: 900_000 } });
    expect(savingsCheck(neg, "2026-11-03").create[0]?.facts).toMatchObject({
      previousPct: null,
      reason: "NEGATIVE",
    });
    expect(savingsCheck(closes("2026-08", "2026-10"), "2026-11-03").create).toEqual([]);
  });

  it("los 3 anteriores sin ingresos tampoco dan comparación", () => {
    const rows = closes("2026-05", "2026-10", {
      "2026-05": { incomeCents: 0 },
      "2026-06": { incomeCents: 0 },
      "2026-07": { incomeCents: 0 },
      "2026-09": { spendingCents: 900_000 },
    });
    expect(savingsCheck(rows, "2026-11-03").create[0]?.facts).toMatchObject({ previousPct: null });
  });

  it("una paga extra o un ingreso suelto en la ventana suben la tasa y se notan", () => {
    const rows = closes("2026-05", "2026-10", { "2026-09": { incomeCents: 600_000 } });
    expect(savingsCheck(rows, "2026-11-03").create[0]?.facts).toMatchObject({
      ratePct: 55,
      reason: "CHANGE",
    });
  });

  it("cruza el cambio de año", () => {
    const rows = closes("2025-07", "2025-12", {
      "2025-10": { spendingCents: 260_000 },
      "2025-11": { spendingCents: 260_000 },
      "2025-12": { spendingCents: 260_000 },
    });
    expect(savingsCheck(rows, "2026-01-03").create[0]?.facts).toMatchObject({
      from: "2025-10",
      to: "2025-12",
    });
  });
});

describe("idleCheck (H8)", () => {
  const idle = S.idle; // 5.000 € durante 60 días
  const today = "2026-11-30";

  it("60 días seguidos por encima avisa; un día por debajo dentro de la ventana, no", () => {
    const ok = idleCheck([flatSeries("a", 600_000)], idle, [], today);
    expect(ok.create[0]?.key).toBe("parado:a:2026-11-30");
    expect(ok.create[0]?.facts).toMatchObject({
      type: "IDLE_MONEY",
      days: 60,
      thresholdCents: 500_000,
      minCents: 600_000,
    });
    const dip = flatSeries("a", 600_000, { low: { "2026-10-02": 499_999 } });
    expect(idleCheck([dip], idle, [], today).create).toEqual([]);
    // El día 61.º por atrás ya no cuenta.
    const old = flatSeries("a", 600_000, { low: { "2026-10-01": 100 } });
    expect(idleCheck([old], idle, [], today).create).toHaveLength(1);
  });

  it("exactamente el umbral cuenta como parado", () => {
    expect(idleCheck([flatSeries("a", 500_000)], idle, [], today).create).toHaveLength(1);
  });

  it("con 59 días de saldo no avisa", () => {
    const short = flatSeries("a", 600_000, { from: "2026-10-03" });
    expect(idleCheck([short], idle, [], today).create).toEqual([]);
  });

  it("no se repite antes de 90 días ni con el aviso abierto", () => {
    const hist = (createdOn: string, open = false) => [
      { accountId: "a", key: "parado:a:x", createdOn, open },
    ];
    const series = [flatSeries("a", 600_000)];
    expect(idleCheck(series, idle, hist("2026-09-02"), today).create).toEqual([]);
    expect(idleCheck(series, idle, hist("2026-09-01"), today).create).toHaveLength(1);
    const open = idleCheck(series, idle, hist("2026-01-01", true), today);
    expect(open.create).toEqual([]);
    expect(open.alive).toEqual(["parado:a:x"]);
  });

  it("solo mira la historia de su cuenta", () => {
    const hist = [{ accountId: "b", key: "parado:b:x", createdOn: "2026-11-01", open: true }];
    const r = idleCheck([flatSeries("a", 600_000), flatSeries("b", 100)], idle, hist, today);
    expect(key(r)).toEqual(["parado:a:2026-11-30"]);
    expect(r.alive).toEqual([]);
  });

  it("con otros importe y días en ajustes", () => {
    const r = idleCheck([flatSeries("a", 600_000)], { minCents: 600_000, days: 7 }, [], today);
    expect(r.create[0]?.facts).toMatchObject({ days: 7, thresholdCents: 600_000 });
  });
});

describe("milestoneCheck (H9)", () => {
  const names = { hip: "Hipoteca", ref: "Reforma" };
  const ms = S.milestones;

  it("la primera pasada no avisa de lo ya conseguido", () => {
    expect(milestoneCheck(null, SNAPSHOT_B, names, ms).create).toEqual([]);
  });

  it("cruzar 100.000 € y el 25 % de un préstamo, y acabar otro", () => {
    const r = milestoneCheck(SNAPSHOT_A, SNAPSHOT_B, names, ms);
    expect(key(r)).toEqual(["hito:neto:10000000", "hito:prestamo:hip:25", "hito:prestamo:ref:100"]);
    expect(r.create[0]?.facts).toEqual({ type: "MILESTONE", kind: "NET", levelCents: 10_000_000 });
    expect(r.create[1]?.facts).toMatchObject({ kind: "LOAN", loanName: "Hipoteca", pct: 25 });
  });

  it("con varios cruces solo avisa del más alto", () => {
    const r = milestoneCheck(
      { netCents: 0, loans: { hip: 0 } },
      { netCents: 35_000_000, loans: { hip: 80 } },
      names,
      ms,
    );
    expect(key(r)).toEqual(["hito:neto:35000000", "hito:prestamo:hip:75"]);
  });

  it("sin cruce no hay hito; empezar justo en el nivel tampoco", () => {
    expect(
      milestoneCheck(SNAPSHOT_A, { netCents: 9_900_000, loans: { hip: 24 } }, names, ms).create,
    ).toEqual([]);
    expect(
      milestoneCheck(
        { netCents: 10_000_000, loans: {} },
        { netCents: 10_100_000, loans: {} },
        names,
        ms,
      ).create,
    ).toEqual([]);
  });

  it("de negativo a positivo no es un hito, y bajar tampoco", () => {
    expect(
      milestoneCheck({ netCents: -500_000, loans: {} }, { netCents: 400_000, loans: {} }, names, ms)
        .create,
    ).toEqual([]);
    expect(milestoneCheck(SNAPSHOT_B, SNAPSHOT_A, names, ms).create).toEqual([]);
  });

  it("un préstamo nuevo no avisa, y sin nombre se usa el id", () => {
    const fresh = milestoneCheck(
      { netCents: 0, loans: {} },
      { netCents: 0, loans: { nuevo: 50 } },
      {},
      ms,
    );
    expect(fresh.create).toEqual([]);
    const unnamed = milestoneCheck(
      { netCents: 0, loans: { x: 10 } },
      { netCents: 0, loans: { x: 30 } },
      {},
      ms,
    );
    expect(unnamed.create[0]?.facts).toMatchObject({ loanName: "x" });
  });

  it("cambiar el paso en ajustes solo cuenta el cruce de hoy", () => {
    const r = milestoneCheck(
      { netCents: 4_900_000, loans: {} },
      { netCents: 5_100_000, loans: {} },
      names,
      { netStepCents: 500_000, loanPcts: [50] },
    );
    expect(key(r)).toEqual(["hito:neto:5000000"]);
  });
});

describe("billCandidates (H4-H6)", () => {
  it("un recibo retrasado avisa; parado, pendiente y pagado no", () => {
    const rows = [
      billRow({ id: "a", status: "LATE" }),
      billRow({ id: "b", status: "STOPPED" }),
      billRow({ id: "c", status: "PENDING" }),
      billRow({ id: "d", status: "PAID" }),
    ];
    const r = billCandidates(rows, null);
    expect(key(r)).toEqual(["retraso:a:2026-11-05"]);
    expect(r.create[0]?.facts).toMatchObject({ billName: "Teléfono", expectedCents: 3_000 });
  });

  it("una subida de un recibo fijo avisa con su porcentaje; variable y bajada no", () => {
    const up = { on: "2026-11-03", fromCents: 1_000, toCents: 1_250, direction: "UP" as const };
    const r = billCandidates(
      [
        billRow({ id: "fijo", change: up }),
        billRow({ id: "var", variable: true, change: up }),
        billRow({ id: "baja", change: { ...up, direction: "DOWN" } }),
      ],
      null,
    );
    expect(key(r)).toEqual(["sube:fijo:2026-11-03"]);
    expect(r.create[0]?.facts).toMatchObject({ pct: 25, fromCents: 1_000, toCents: 1_250 });
  });

  it("libre −1 avisa y 0 no; sin nómina no hay aviso", () => {
    const free = (freeCents: number) => ({
      accountId: "nom",
      paydayOn: "2026-11-30",
      balanceCents: 10_000,
      pendingCents: 10_000 - freeCents,
      freeCents,
    });
    const r = billCandidates([], free(-1));
    expect(r.create[0]?.key).toBe("nomina:2026-11-30");
    expect(r.create[0]?.facts).toMatchObject({ shortCents: 1 });
    expect(billCandidates([], free(0)).create).toEqual([]);
    expect(billCandidates([], null).create).toEqual([]);
  });
});

describe("planRun (H2)", () => {
  const cand = (k: string, type: Candidate["type"]): Candidate => ({
    key: k,
    type,
    facts: { type: "BILL_LATE", billId: "x", billName: "x", dueOn: "2026-11-05", expectedCents: 1 },
  });
  const ex = (
    k: string,
    type: Candidate["type"],
    state: "OPEN" | "RESOLVED" | "DISMISSED" = "OPEN",
    createdOn = "2026-11-01",
  ) => ({ key: k, type, state, createdOn });
  const run = (
    checks: { create: Candidate[]; alive?: string[] }[],
    existing: ReturnType<typeof ex>[],
    enabled: AlertSettings["enabled"] = S.enabled,
  ) =>
    planRun({
      checks: checks.map((c) => ({ alive: [], ...c })),
      existing,
      enabled,
      today: "2026-11-10",
    });

  it("crea lo nuevo y no repite una clave en ningún estado", () => {
    const a = cand("k1", "BILL_LATE");
    expect(run([{ create: [a, a] }], []).create).toEqual([a]);
    for (const state of ["OPEN", "RESOLVED", "DISMISSED"] as const) {
      expect(run([{ create: [a] }], [ex("k1", "BILL_LATE", state)]).create).toEqual([]);
    }
  });

  it("resuelve los de condición que ya no salen y deja los que siguen", () => {
    const r = run(
      [{ create: [cand("sigue", "BILL_LATE")], alive: ["viva"] }],
      [
        ex("sigue", "BILL_LATE"),
        ex("viva", "PACE"),
        ex("se-fue", "BILL_UP"),
        ex("otra", "PAYDAY_SHORT"),
        ex("parada", "IDLE_MONEY"),
      ],
    );
    expect(r.resolve).toEqual(["se-fue", "otra", "parada"]);
  });

  it("no toca lo descartado ni lo ya resuelto", () => {
    const r = run(
      [{ create: [] }],
      [ex("a", "BILL_LATE", "DISMISSED"), ex("b", "BILL_LATE", "RESOLVED")],
    );
    expect(r.resolve).toEqual([]);
  });

  it("cierra los informativos a los 30 días y no antes", () => {
    const r = run(
      [{ create: [] }],
      [
        ex("tasa:old", "SAVINGS_RATE", "OPEN", "2026-10-11"),
        ex("hito:old", "MILESTONE", "OPEN", "2026-10-11"),
        ex("tasa:new", "SAVINGS_RATE", "OPEN", "2026-10-12"),
      ],
    );
    expect(r.resolve).toEqual(["tasa:old", "hito:old"]);
  });

  it("un tipo apagado no crea ni cierra", () => {
    const off = { ...S.enabled, BILL_LATE: false, MILESTONE: false };
    const r = run(
      [{ create: [cand("n", "BILL_LATE")] }],
      [ex("v", "BILL_LATE"), ex("h", "MILESTONE", "OPEN", "2026-01-01")],
      off,
    );
    expect(r).toEqual({ create: [], resolve: [] });
  });

  it("dos pasadas el mismo día no crean nada nuevo", () => {
    const a = cand("k", "BILL_LATE");
    const first = run([{ create: [a] }], []);
    const second = run([{ create: [a] }], [ex("k", "BILL_LATE")]);
    expect(first.create).toHaveLength(1);
    expect(second).toEqual({ create: [], resolve: [] });
  });
});

describe("sortAlerts", () => {
  it("importantes primero, luego los más nuevos y, a igual día, el id mayor", () => {
    const list = [
      { id: 1, level: "INFO", createdOn: "2026-11-10" },
      { id: 2, level: "IMPORTANT", createdOn: "2026-11-01" },
      { id: 3, level: "IMPORTANT", createdOn: "2026-11-05" },
      { id: 4, level: "IMPORTANT", createdOn: "2026-11-05" },
      { id: 5, level: "INFO", createdOn: "2026-11-02" },
    ];
    expect([...list].sort(sortAlerts).map((a) => a.id)).toEqual([4, 3, 2, 1, 5]);
    const a = { id: 1, level: "INFO", createdOn: "2026-11-01" };
    const b = { id: 2, level: "INFO", createdOn: "2026-11-02" };
    expect(sortAlerts(a, b)).toBeGreaterThan(0);
    expect(sortAlerts(b, a)).toBeLessThan(0);
  });
});

describe("weekFacts (H13)", () => {
  const input = {
    weekStart: "2026-11-02",
    bookDays: 400,
    spentCents: 21_460,
    previousWeeks: [20_000, 19_000, 21_000, 20_000],
    billsPaid: { count: 2, cents: 5_000 },
    billsComing: { count: 4, cents: 120_930 },
    alertsCreated: 3,
    alertsOpen: 1,
    netChangeCents: 15_000,
    belowPacePct: null,
    billDowns: [],
  };

  it("una semana normal", () => {
    expect(weekFacts(input)).toEqual({
      weekStart: "2026-11-02",
      weekEnd: "2026-11-08",
      spentCents: 21_460,
      avg4Cents: 20_000,
      billsPaid: { count: 2, cents: 5_000 },
      billsComing: { count: 4, cents: 120_930 },
      alertsCreated: 3,
      alertsOpen: 1,
      netChangeCents: 15_000,
      good: [],
    });
  });

  it("las buenas noticias: gasto por debajo del ritmo y un recibo que baja", () => {
    const r = weekFacts({
      ...input,
      belowPacePct: 12,
      billDowns: [{ billName: "Móvil", fromCents: 2_000, toCents: 1_500 }],
    });
    expect(r?.good).toEqual([
      { kind: "BELOW_PACE", pct: 12 },
      { kind: "BILL_DOWN", billName: "Móvil", fromCents: 2_000, toCents: 1_500 },
    ]);
  });

  it("sin las 4 semanas anteriores no hay media; la semana cruza de mes", () => {
    const r = weekFacts({
      ...input,
      weekStart: "2026-10-26",
      previousWeeks: [100],
      netChangeCents: null,
    });
    expect(r?.avg4Cents).toBeNull();
    expect(r?.weekEnd).toBe("2026-11-01");
    expect(r?.netChangeCents).toBeNull();
  });

  it("con menos de 7 días de libro, nada", () => {
    expect(weekFacts({ ...input, bookDays: 6 })).toBeNull();
    expect(weekFacts({ ...input, bookDays: 7 })).not.toBeNull();
  });
});

describe("notificationPlan (H11)", () => {
  const pending = [
    { id: 3, createdOn: "2026-11-09" },
    { id: 4, createdOn: "2026-11-09" },
  ];
  const at = (time: string, over: Partial<Parameters<typeof notificationPlan>[0]> = {}) =>
    notificationPlan({
      local: { date: "2026-11-10", time, weekday: 2 },
      settings: S,
      pending,
      sentToday: 0,
      week: null,
      ...over,
    });

  it("la ventana es [09:00, 21:00)", () => {
    expect(at("08:59").alerts).toBeNull();
    expect(at("09:00").alerts).toEqual([3, 4]);
    expect(at("20:59").alerts).toEqual([3, 4]);
    expect(at("21:00").alerts).toBeNull();
    expect(at("22:30").alerts).toBeNull();
  });

  it("agrupa todo en una y respeta el máximo al día", () => {
    expect(at("12:00", { sentToday: 1 }).alerts).toBeNull();
    expect(at("12:00", { sentToday: 1, settings: { ...S, maxPerDay: 2 } }).alerts).toEqual([3, 4]);
    expect(at("12:00", { sentToday: 2, settings: { ...S, maxPerDay: 2 } }).alerts).toBeNull();
  });

  it("sin pendientes no hay notificación", () => {
    expect(at("12:00", { pending: [] }).alerts).toBeNull();
  });

  it("con otra ventana en ajustes (10:00-20:00)", () => {
    const settings = {
      ...S,
      window: { from: "10:00", to: "20:00" },
      weekly: { weekday: 1, from: "10:00" },
    };
    expect(at("09:59", { settings }).alerts).toBeNull();
    expect(at("10:00", { settings }).alerts).toEqual([3, 4]);
    expect(at("19:59", { settings }).alerts).toEqual([3, 4]);
    expect(at("20:00", { settings }).alerts).toBeNull();
  });

  describe("resumen", () => {
    const week = { weekStart: "2026-11-02", notified: false };
    const mon = (time: string, over: Partial<Parameters<typeof notificationPlan>[0]> = {}) =>
      at(time, { local: { date: "2026-11-09", time, weekday: 1 }, week, ...over });

    it("el lunes a las 08:59 no y a las 09:00 sí", () => {
      expect(mon("08:59").week).toBeNull();
      expect(mon("09:00").week).toBe("2026-11-02");
    });

    it("si el lunes no se vio, sale el martes; antes del lunes, no", () => {
      expect(at("10:00", { week }).week).toBe("2026-11-02");
      expect(
        at("10:00", { week, local: { date: "2026-11-15", time: "10:00", weekday: 7 } }).week,
      ).toBe("2026-11-02");
      const wed = { ...S, weekly: { weekday: 3, from: "09:00" } };
      expect(at("10:00", { week, settings: wed }).week).toBeNull();
      expect(
        at("10:00", {
          week,
          settings: wed,
          local: { date: "2026-11-11", time: "08:00", weekday: 3 },
        }).week,
      ).toBeNull();
    });

    it("ni si ya se notificó, ni si está apagado, ni sin resumen", () => {
      expect(mon("10:00", { week: { ...week, notified: true } }).week).toBeNull();
      const off = { ...S, enabled: { ...S.enabled, WEEKLY: false } };
      expect(mon("10:00", { settings: off }).week).toBeNull();
      expect(mon("10:00", { week: null }).week).toBeNull();
    });

    it("no sale fuera de la ventana aunque sea lunes", () => {
      expect(mon("21:30").week).toBeNull();
    });

    it("el resumen es una notificación aparte de la de avisos", () => {
      const r = mon("10:00", { sentToday: 1 });
      expect(r.alerts).toBeNull();
      expect(r.week).toBe("2026-11-02");
    });
  });
});

describe("savingsRatePct", () => {
  it("(ingreso − gasto) × 100 / ingreso, redondeado", () => {
    expect(savingsRatePct(200_000, 150_000)).toBe(25);
    expect(savingsRatePct(300_000, 200_000)).toBe(33);
    expect(savingsRatePct(300_000, 100_000)).toBe(67);
  });

  it("las mitades suben (Math.round)", () => {
    expect(savingsRatePct(200, 199)).toBe(1); // 0,5 → 1
    expect(savingsRatePct(8, 7)).toBe(13); // 12,5 → 13
  });

  it("sin ingreso o con ingreso negativo no hay tasa", () => {
    expect(savingsRatePct(0, 50_000)).toBeNull();
    expect(savingsRatePct(-100, 50_000)).toBeNull();
  });

  it("gastar más que ingresar da una tasa negativa", () => {
    expect(savingsRatePct(100_000, 150_000)).toBe(-50);
  });
});

describe("paceCheck con periodos de nómina (010, H8)", () => {
  // Periodos inventados: 31 jul – 30 ago, 31 ago – 29 sep, 30 sep – 29 oct y el actual 30 oct – 29 nov.
  const previous = [
    { from: "2026-07-31", to: "2026-08-30", month: "2026-08" },
    { from: "2026-08-31", to: "2026-09-29", month: "2026-09" },
    { from: "2026-09-30", to: "2026-10-29", month: "2026-10" },
  ].map((p) => ({ ...p, kind: "PAYDAY" as const, late: false, expectedOn: null, note: null }));
  const current = {
    month: "2026-11",
    from: "2026-10-30",
    to: "2026-11-29",
    kind: "PAYDAY" as const,
    late: false,
    expectedOn: null,
    note: null,
  };
  const spend = (on: string, cents = 2_500, id = "comida", name = "Comida") => ({
    on,
    categoryId: id,
    categoryName: name,
    cents,
  });
  const book = (until: string, extra: ReturnType<typeof spend>[] = []) => [
    ...days("2026-07-31", daysBetween("2026-07-31", until) + 1).map((on) => spend(on)),
    ...extra,
  ];
  const run = (rows: ReturnType<typeof book>, today: string, start: string | null = "2026-07-31") =>
    paceCheck(rows, today, start, [], { current, previous });

  it("desde el día 8 del periodo: el 7 no avisa y el 8 sí", () => {
    const rows = book("2026-11-06", [spend("2026-11-05", 30_000, "viaje", "Viajes")]);
    expect(run(rows, "2026-11-05").create).toEqual([]);
    const r = run(rows, "2026-11-06");
    expect(r.create).toHaveLength(1);
  });

  it("la base son los 3 periodos anteriores hasta el mismo número de días; clave y hechos con el periodo", () => {
    const rows = book("2026-11-06", [spend("2026-11-05", 30_000, "viaje", "Viajes")]);
    const r = run(rows, "2026-11-06");
    expect(r.create[0]?.key).toBe("ritmo:2026-11:150");
    expect(r.create[0]?.facts).toEqual({
      type: "PACE",
      month: "2026-11",
      day: 8,
      currentCents: 50_000,
      baselineCents: 20_000,
      pct: 150,
      step: 150,
      topCategory: { id: "viaje", name: "Viajes", diffCents: 30_000 },
      from: "2026-10-30",
      to: "2026-11-29",
    });
    expect(r.alive).toEqual(["ritmo:2026-11:125"]);
  });

  it("sin 3 periodos anteriores o con el libro empezado después, no avisa", () => {
    const rows = book("2026-11-06", [spend("2026-11-05", 30_000, "viaje", "Viajes")]);
    expect(
      paceCheck(rows, "2026-11-06", "2026-07-31", [], { current, previous: previous.slice(1) })
        .create,
    ).toEqual([]);
    expect(run(rows, "2026-11-06", "2026-08-01").create).toEqual([]);
    expect(run(rows, "2026-11-06", null).create).toEqual([]);
  });

  it("un periodo anterior sin gasto tampoco da historia", () => {
    const rows = book("2026-11-06", [spend("2026-11-05", 30_000)]).filter(
      (r) => r.on < "2026-08-31" || r.on > "2026-09-29",
    );
    expect(run(rows, "2026-11-06").create).toEqual([]);
  });

  it("lo que cae fuera del periodo actual ni de los anteriores no cuenta", () => {
    const rows = [
      ...book("2026-11-06"),
      spend("2026-07-30", 900_000),
      spend("2026-11-20", 900_000),
    ];
    expect(run(rows, "2026-11-06").create).toEqual([]);
  });
});

describe("capCheck: el techo de gasto (010, P3, H15)", () => {
  const nov = calendarPeriod("2026-11");
  const cap = { on: true, cents: 100_000 };

  it("por debajo del 90 %: nada", () => {
    expect(capCheck(89_000, cap, nov, "2026-11-12")).toEqual({ create: [], alive: [] });
  });

  it("al llegar al 90 % sale el aviso, con clave por mes y escalón", () => {
    const r = capCheck(90_000, cap, nov, "2026-11-12");
    expect(r.create).toHaveLength(1);
    expect(r.create[0]).toMatchObject({
      key: "techo:2026-11:90",
      type: "SPEND_CAP",
      facts: { step: 90, pct: 90, spentCents: 90_000, capCents: 100_000, from: "2026-11-01" },
    });
    expect(r.alive).toEqual(["techo:2026-11:90"]);
  });

  it("el 90 % no sale en los 5 últimos días del periodo, pero se mantiene vivo", () => {
    expect(capCheck(95_000, cap, nov, "2026-11-25").create).toHaveLength(1);
    const late = capCheck(95_000, cap, nov, "2026-11-26");
    expect(late.create).toEqual([]);
    expect(late.alive).toEqual(["techo:2026-11:90"]);
  });

  it("el 100 % exacto aún no ha pasado el techo: sigue siendo el del 90 %", () => {
    expect(capCheck(100_000, cap, nov, "2026-11-12").create[0]?.key).toBe("techo:2026-11:90");
  });

  it("al pasar el techo sale el del 100 % (también en los últimos días) y el del 90 % sigue vivo", () => {
    const r = capCheck(100_001, cap, nov, "2026-11-29");
    expect(r.create.map((c) => c.key)).toEqual(["techo:2026-11:100"]);
    expect(r.create[0]?.facts).toMatchObject({ step: 100, pct: 100 });
    expect(r.alive).toEqual(["techo:2026-11:90", "techo:2026-11:100"]);
  });

  it("apagado, sin importe o con importe 0: nada", () => {
    expect(capCheck(500_000, { on: false, cents: 100_000 }, nov, "2026-11-12").create).toEqual([]);
    expect(capCheck(500_000, { on: true, cents: null }, nov, "2026-11-12").create).toEqual([]);
    expect(capCheck(500_000, { on: true, cents: 0 }, nov, "2026-11-12").create).toEqual([]);
  });

  it("con el periodo de nómina, la clave lleva su nombre y el periodo su rango", () => {
    const payday = { ...nov, from: "2026-10-30", to: "2026-11-29", kind: "PAYDAY" as const };
    const r = capCheck(95_000, cap, payday, "2026-11-12");
    expect(r.create[0]?.key).toBe("techo:2026-11:90");
    expect(r.create[0]?.facts).toMatchObject({ from: "2026-10-30", to: "2026-11-29" });
  });
});

describe("goalsCheck: lo usado de lo apartado", () => {
  const shared = {
    accountId: "a1",
    accountName: "Común",
    balanceCents: 40_000,
    savedCents: 50_000,
    usedCents: 10_000,
  };

  it("mientras libre < 0: un aviso por cuenta y mes", () => {
    const r = goalsCheck(shared, "2026-11-12");
    expect(r.create[0]).toMatchObject({
      key: "comun:a1:2026-11",
      type: "GOALS_OVERUSED",
      facts: { usedCents: 10_000, accountName: "Común" },
    });
    expect(r.alive).toEqual(["comun:a1:2026-11"]);
  });

  it("libre ≥ 0 o sin cuenta común: nada", () => {
    expect(goalsCheck({ ...shared, usedCents: 0 }, "2026-11-12")).toEqual({
      create: [],
      alive: [],
    });
    expect(goalsCheck(null, "2026-11-12")).toEqual({ create: [], alive: [] });
  });
});

describe("planRun con techo (010, P3)", () => {
  const nov = calendarPeriod("2026-11");
  const cap = { on: true, cents: 100_000 };
  const suppress = [{ when: "SPEND_CAP", drop: "PACE" }] as const;
  const paceCand = (): Candidate => ({
    key: "ritmo:2026-11:125",
    type: "PACE",
    facts: {
      type: "PACE",
      month: "2026-11",
      day: 12,
      currentCents: 90_000,
      baselineCents: 50_000,
      pct: 80,
      step: 125,
      topCategory: null,
    },
  });
  const run = (over: Partial<Parameters<typeof planRun>[0]> = {}) =>
    planRun({
      checks: [{ create: [paceCand()], alive: [] }, capCheck(90_000, cap, nov, "2026-11-12")],
      existing: [],
      enabled: S.enabled,
      today: "2026-11-12",
      ...over,
    });

  it("con techo y ritmo el mismo día, sin suppress salen los dos", () => {
    expect(
      run()
        .create.map((c) => c.type)
        .sort(),
    ).toEqual(["PACE", "SPEND_CAP"]);
  });

  it("con suppress, solo el techo", () => {
    expect(run({ suppress }).create.map((c) => c.type)).toEqual(["SPEND_CAP"]);
  });

  it("el de ritmo que ya estaba abierto sigue vivo (no se resuelve)", () => {
    const r = planRun({
      checks: [{ create: [paceCand()], alive: [] }, capCheck(90_000, cap, nov, "2026-11-12")],
      existing: [
        { key: "ritmo:2026-11:125", type: "PACE", state: "OPEN", createdOn: "2026-11-10" },
      ],
      enabled: S.enabled,
      today: "2026-11-12",
      suppress,
    });
    expect(r.create.map((c) => c.type)).toEqual(["SPEND_CAP"]);
    expect(r.resolve).toEqual([]);
  });

  it("con el techo apagado en Ajustes no hay techo y el ritmo sale", () => {
    const off = { ...S.enabled, SPEND_CAP: false };
    expect(run({ suppress, enabled: off }).create.map((c) => c.type)).toEqual(["PACE"]);
  });

  it("si el gasto baja por debajo del 90 %, el aviso del techo se resuelve", () => {
    const r = planRun({
      checks: [capCheck(50_000, cap, nov, "2026-11-12")],
      existing: [
        { key: "techo:2026-11:90", type: "SPEND_CAP", state: "OPEN", createdOn: "2026-11-10" },
      ],
      enabled: S.enabled,
      today: "2026-11-12",
    });
    expect(r.resolve).toEqual(["techo:2026-11:90"]);
  });

  it("GOALS_OVERUSED se resuelve cuando deja de haber libre negativo", () => {
    const r = planRun({
      checks: [goalsCheck(null, "2026-11-12")],
      existing: [
        { key: "comun:a1:2026-11", type: "GOALS_OVERUSED", state: "OPEN", createdOn: "2026-11-10" },
      ],
      enabled: S.enabled,
      today: "2026-11-12",
    });
    expect(r.resolve).toEqual(["comun:a1:2026-11"]);
  });
});
