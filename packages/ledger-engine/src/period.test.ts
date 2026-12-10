import { describe, expect, it } from "vitest";
import { nextPayday } from "./bills";
import { calendarPeriod, daysInto, payPeriods, periodOf, regularCobros } from "./period";

const cobro = (date: string, amountCents = 200_000) => ({ date, amountCents });

/** Nómina inventada el último día hábil: jul-oct de 2026 (31 oct es sábado → viernes 30). */
const LAST_BUSINESS = [
  cobro("2026-07-31"),
  cobro("2026-08-31"),
  cobro("2026-09-30"),
  cobro("2026-10-30"),
];

function periodsAt(cobros: ReturnType<typeof cobro>[], today: string) {
  return payPeriods(cobros, today, nextPayday(cobros, today));
}

describe("calendarPeriod", () => {
  it("va del 1 al último día del mes, también en febrero bisiesto", () => {
    expect(calendarPeriod("2026-11")).toEqual({
      month: "2026-11",
      from: "2026-11-01",
      to: "2026-11-30",
      kind: "CALENDAR",
      late: false,
      expectedOn: null,
      note: null,
    });
    expect(calendarPeriod("2028-02").to).toBe("2028-02-29");
    expect(calendarPeriod("2026-02").to).toBe("2026-02-28");
  });
});

describe("regularCobros", () => {
  it("da un cobro por mes y deja fuera los futuros", () => {
    expect(regularCobros([...LAST_BUSINESS, cobro("2026-11-30")], "2026-11-12")).toEqual([
      "2026-07-31",
      "2026-08-31",
      "2026-09-30",
      "2026-10-30",
    ]);
  });

  it("sin cobros pasados, nada", () => {
    expect(regularCobros([], "2026-11-12")).toEqual([]);
    expect(regularCobros([cobro("2026-12-01")], "2026-11-12")).toEqual([]);
  });
});

describe("payPeriods", () => {
  it("nómina el último día hábil: un periodo por cobro, el último acaba el día antes de la prevista", () => {
    const p = periodsAt(LAST_BUSINESS, "2026-11-12");
    expect(p.map((x) => [x.from, x.to])).toEqual([
      ["2026-07-31", "2026-08-30"],
      ["2026-08-31", "2026-09-29"],
      ["2026-09-30", "2026-10-29"],
      ["2026-10-30", "2026-11-29"],
    ]);
    expect(p.every((x) => x.kind === "PAYDAY" && !x.late && x.note === null)).toBe(true);
    expect(p.at(-1)?.expectedOn).toBeNull();
  });

  it("el nombre es el del día central: una nómina del viernes 30 oct abre «noviembre»", () => {
    const p = periodsAt(LAST_BUSINESS, "2026-11-12");
    expect(p.map((x) => x.month)).toEqual(["2026-08", "2026-09", "2026-10", "2026-11"]);
  });

  it("una nómina cobrada un día antes no cambia el nombre del periodo", () => {
    const early = [...LAST_BUSINESS.slice(0, 3), cobro("2026-10-29")];
    const p = periodsAt(early, "2026-11-12");
    expect(p.at(-1)?.from).toBe("2026-10-29");
    expect(p.at(-1)?.month).toBe("2026-11");
  });

  it("la paga extra a mitad de mes no corta el periodo", () => {
    const withExtra = [
      cobro("2026-06-30"),
      cobro("2026-07-15", 150_000),
      cobro("2026-07-31"),
      cobro("2026-08-31"),
      cobro("2026-09-30"),
      cobro("2026-10-30"),
    ];
    const p = periodsAt(withExtra, "2026-11-12");
    expect(p.map((x) => x.from)).toEqual([
      "2026-06-30",
      "2026-07-31",
      "2026-08-31",
      "2026-09-30",
      "2026-10-30",
    ]);
  });

  it("nómina retrasada: el periodo sigue abierto hasta hoy, con late y la fecha esperada", () => {
    const p = periodsAt(LAST_BUSINESS, "2026-12-05");
    expect(p.at(-1)).toMatchObject({
      from: "2026-10-30",
      to: "2026-12-05",
      late: true,
      expectedOn: "2026-11-30",
    });
    expect(p.slice(0, -1).every((x) => !x.late)).toBe(true);
  });

  it("la siguiente aún no ha llegado: el periodo actual acaba el día antes de la prevista", () => {
    const p = periodsAt(LAST_BUSINESS, "2026-11-12");
    expect(p.at(-1)?.to).toBe("2026-11-29");
    expect(periodOf(p, "2026-11-12")?.from).toBe("2026-10-30");
  });

  it("el día de la nómina esperada, antes de que se asiente, hoy sigue dentro del periodo", () => {
    const p = periodsAt(LAST_BUSINESS, "2026-11-30");
    expect(p.at(-1)).toMatchObject({ from: "2026-10-30", to: "2026-11-30", late: false });
    expect(periodOf(p, "2026-11-30")?.from).toBe("2026-10-30");
  });

  it("con un solo cobro, un solo periodo", () => {
    const p = periodsAt([cobro("2026-10-30")], "2026-11-12");
    expect(p).toHaveLength(1);
    expect(p[0]?.from).toBe("2026-10-30");
    expect(p[0]?.to).toBe("2026-11-29");
  });

  it("sin cobros, ninguno", () => {
    expect(periodsAt([], "2026-11-12")).toEqual([]);
    expect(payPeriods([], "2026-11-12", null)).toEqual([]);
  });

  it("si no se sabe la siguiente, el último periodo llega hasta hoy", () => {
    const p = payPeriods(LAST_BUSINESS, "2026-11-12", null);
    expect(p.at(-1)).toMatchObject({ from: "2026-10-30", to: "2026-11-12", late: false });
  });

  it("cambio de año: de diciembre a enero", () => {
    const year = [cobro("2025-10-31"), cobro("2025-11-28"), cobro("2025-12-31")];
    const p = periodsAt(year, "2026-01-10");
    expect(p.map((x) => [x.from, x.to, x.month])).toEqual([
      ["2025-10-31", "2025-11-27", "2025-11"],
      ["2025-11-28", "2025-12-30", "2025-12"],
      ["2025-12-31", "2026-01-29", "2026-01"],
    ]);
  });
});

describe("periodOf y daysInto", () => {
  const p = periodsAt(LAST_BUSINESS, "2026-11-12");

  it("encuentra el periodo que contiene una fecha, con los extremos incluidos", () => {
    expect(periodOf(p, "2026-10-30")?.month).toBe("2026-11");
    expect(periodOf(p, "2026-10-29")?.month).toBe("2026-10");
    expect(periodOf(p, "2026-11-29")?.month).toBe("2026-11");
  });

  it("fuera de todos, null", () => {
    expect(periodOf(p, "2026-07-30")).toBeNull();
    expect(periodOf(p, "2026-11-30")).toBeNull();
    expect(periodOf([], "2026-11-01")).toBeNull();
  });

  it("daysInto cuenta desde 1 el día del inicio", () => {
    const last = p.at(-1) as (typeof p)[number];
    expect(daysInto(last, "2026-10-30")).toBe(1);
    expect(daysInto(last, "2026-11-12")).toBe(14);
    expect(daysInto(calendarPeriod("2026-11"), "2026-11-08")).toBe(8);
  });
});

describe("payPeriods: nombres distintos (encargo 011, H8)", () => {
  /** 13 cobros mensuales inventados, el día `day` de cada mes de ago 2025 a ago 2026. */
  const monthly = (day: number) =>
    Array.from({ length: 13 }, (_, i) => {
      const m = 7 + i;
      const y = 2025 + Math.floor(m / 12);
      return cobro(`${y}-${String((m % 12) + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
    });
  const names = (cobros: ReturnType<typeof cobro>[]) =>
    periodsAt(cobros, "2026-08-20").map((p) => p.month);

  it.each([15, 16, 17])("nómina el día %i durante 12 meses: 12 nombres distintos", (day) => {
    const list = names(monthly(day));
    expect(list.length).toBeGreaterThanOrEqual(12);
    expect(new Set(list).size).toBe(list.length);
  });

  it("nómina el último día hábil durante 12 meses: los mismos nombres de siempre", () => {
    const cobros = [
      "2025-08-29",
      "2025-09-30",
      "2025-10-31",
      "2025-11-28",
      "2025-12-31",
      "2026-01-30",
      "2026-02-27",
      "2026-03-31",
      "2026-04-30",
      "2026-05-29",
      "2026-06-30",
      "2026-07-31",
    ].map((d) => cobro(d));
    const list = periodsAt(cobros, "2026-08-20");
    expect(list.map((p) => p.month)).toEqual([
      "2025-09",
      "2025-10",
      "2025-11",
      "2025-12",
      "2026-01",
      "2026-02",
      "2026-03",
      "2026-04",
      "2026-05",
      "2026-06",
      "2026-07",
      "2026-08",
    ]);
  });

  it("nómina adelantada por festivo: sigue sin repetir nombre", () => {
    const cobros = monthly(16).map((c, i) => (i === 4 ? cobro(`${c.date.slice(0, 8)}14`) : c));
    const list = names(cobros);
    expect(new Set(list).size).toBe(list.length);
  });

  it("paga extra en el mismo mes: no corta ni repite nombre", () => {
    const cobros = [...monthly(16), cobro("2025-12-20", 500_000)];
    const list = names(cobros);
    expect(new Set(list).size).toBe(list.length);
    expect(list.length).toBe(names(monthly(16)).length);
  });
});
