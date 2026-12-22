/** La vista del gasto del panel de escritorio (encargo 014). Datos inventados. */
import { describe, expect, it } from "vitest";
import { formatCents, formatEuros, shortMonth } from "./format";
import { axisTicks, type SpendingData, segmentGrow, spendingView, yearChart } from "./spending";

const months = [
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
];
const flat = (v: number) => months.map(() => v);
const only = (at: number, v: number) => months.map((_, i) => (i === at ? v : 0));

const base: SpendingData = {
  month: "2026-11",
  totalCents: 123456,
  normalCents: 110000,
  loans: { cents: 90000, count: 3, paidCount: 1 },
  subscriptions: { cents: 3456, monthlyCents: 2298, count: 2, proratedCount: 1 },
  rest: { cents: 30000, top: { categoryId: "comida", name: "Comida", cents: 20000 } },
  year: { months, firstMonth: "2025-12", series: [] },
};

describe("spendingView", () => {
  it("la cifra, lo normal y las tres fichas con su línea", () => {
    const v = spendingView(base);
    expect(v.title).toBe("Gasto de noviembre");
    expect(v.amount).toBe(formatCents(123456));
    expect(v.normal).toBe(`Lo normal en un mes entero: ${formatEuros(110000)}`);
    // Sin periodo (un servidor de antes) no se inventa el rango.
    expect(v.range).toBeNull();
    const payday = { from: "2026-10-30", to: "2026-11-29", kind: "PAYDAY" as const };
    expect(
      spendingView(base, { ...payday, month: "2026-11", late: false, expectedOn: null, note: null })
        .range,
    ).toBe("del 30 oct al 29 nov");
    expect(v.cards.map((c) => c.goesTo)).toEqual(["LOANS", "SUBSCRIPTIONS", "MONTH"]);
    // Sin cuotas cobradas, el detalle del mes no enseñaría ninguna: a las pendientes de Recibos.
    // 023: Suscripciones, a los movimientos que la suman; sin cobros aún, a Recibos.
    const subs = (cents: number) =>
      spendingView({ ...base, subscriptions: { ...base.subscriptions, cents } }).cards[1];
    expect(subs(1299)?.entries).toBe(
      "#/movimientos?desde=2026-11-01&hasta=2026-11-30&categoria=suscripciones&tipo=gastos",
    );
    expect(subs(0)?.entries).toBeNull();
    const none = spendingView({ ...base, loans: { cents: 0, count: 2, paidCount: 0 } });
    expect(none.cards[0]?.goesTo).toBe("LOAN_BILLS");
    expect(v.cards.map((c) => [c.target, c.title, c.line])).toEqual([
      ["LOANS", "Préstamos", "1 de 3 ya han pasado"],
      ["SUBSCRIPTIONS", "Suscripciones", `2 activas · cuestan ${formatCents(2298)} al mes`],
      ["MONTH", "Resto del gasto", "Lo que más pesa: Comida"],
    ]);
  });

  it("sin préstamos no hay ficha; sin normal, null; sin resto, «nada más»", () => {
    const v = spendingView({
      ...base,
      loans: null,
      normalCents: null,
      subscriptions: { cents: 0, monthlyCents: 0, count: 0, proratedCount: 0 },
      rest: { cents: 0, top: null },
    });
    expect(v.normal).toBeNull();
    expect(v.cards.map((c) => c.line)).toEqual([
      "Ningún recibo en Suscripciones",
      "Nada más este mes",
    ]);
  });

  it("las variantes de las líneas de préstamos y suscripciones", () => {
    const line = (d: Partial<SpendingData>) => spendingView({ ...base, ...d }).cards[0]?.line;
    expect(line({ loans: { cents: 1, count: 1, paidCount: 1 } })).toBe("Ya ha pasado");
    expect(line({ loans: { cents: 1, count: 1, paidCount: 0 } })).toBe("Aún no ha pasado");
    expect(line({ loans: { cents: 1, count: 2, paidCount: 2 } })).toBe("Las 2 ya han pasado");
    expect(line({ loans: { cents: 1, count: 0, paidCount: 0 } })).toBe("Pagos sin cuota asignada");
    const subs = (s: SpendingData["subscriptions"]) =>
      spendingView({ ...base, loans: null, subscriptions: s }).cards[0]?.line;
    expect(subs({ cents: 0, monthlyCents: 1, count: 1, proratedCount: 0 })).toBe(
      `1 activa · cuesta ${formatCents(1)} al mes`,
    );
  });

  it("las fichas suman la cifra: Suscripciones enseña lo cargado, no lo que cuestan al mes (022)", () => {
    const v = spendingView(base);
    expect(v.cards.map((c) => c.amount)).toEqual([90000, 3456, 30000].map((c) => formatCents(c)));
    expect(90000 + 3456 + 30000).toBe(base.totalCents);
    // Un servidor de antes no manda lo cargado: se enseña lo que tenía.
    const { cents: _, ...old } = base.subscriptions;
    expect(spendingView({ ...base, subscriptions: old }).cards[1]?.amount).toBe(formatCents(2298));
  });
});

describe("yearChart", () => {
  it("cinco categorías con color, «Otras» y «Sin categoría» al final; meses con su etiqueta", () => {
    const series = [
      { categoryId: "a", name: "A", color: null, cents: flat(600) },
      { categoryId: "b", name: "B", color: null, cents: flat(500) },
      { categoryId: "c", name: "C", color: null, cents: flat(400) },
      { categoryId: "d", name: "D", color: null, cents: flat(300) },
      { categoryId: "e", name: "E", color: null, cents: flat(200) },
      { categoryId: "f", name: "F", color: null, cents: flat(100) },
      { categoryId: "g", name: "G", color: null, cents: only(11, 50) },
      { categoryId: null, name: "Sin categoría", color: null, cents: only(11, 70) },
    ];
    const chart = yearChart({ months, firstMonth: "2025-12", series });
    expect(chart.legend.map((l) => [l.slot, l.name])).toEqual([
      [0, "A"],
      [1, "B"],
      [2, "C"],
      [3, "D"],
      [4, "E"],
      ["OTHER", "Otras"],
      ["NONE", "Sin categoría"],
    ]);
    const nov = chart.months[11];
    expect(nov).toMatchObject({ label: shortMonth("2026-11"), current: true, totalCents: 2220 });
    expect(nov?.segments.map((s) => [s.slot, s.cents])).toEqual([
      [0, 600],
      [1, 500],
      [2, 400],
      [3, 300],
      [4, 200],
      ["OTHER", 150],
      ["NONE", 70],
    ]);
    expect(nov?.title).toBe(`noviembre de 2026: ${formatEuros(2220)}`);
    expect(chart.maxCents).toBe(2220);
    // La media, sin el mes en curso: aún no está entero (022).
    expect(chart.averageCents).toBe(2100);
    expect(chart.averageText).toBe(`media ${formatEuros(2100)}`);
    expect(chart.averageNote).toBe(`Media de 11 meses enteros: ${formatEuros(2100)}`);
    expect(chart.empty).toBe(false);
  });

  it("año incompleto: los meses antes del primero no tienen datos; con menos de 3, sin media", () => {
    const chart = yearChart({
      months,
      firstMonth: "2026-10",
      series: [{ categoryId: "a", name: "A", color: null, cents: only(11, 1000) }],
    });
    expect(chart.months.filter((m) => m.noData)).toHaveLength(10);
    expect(chart.months[10]).toMatchObject({ noData: false, totalCents: 0, segments: [] });
    expect(chart.averageCents).toBeNull();
    expect(chart.averageText).toBeNull();
    expect(chart.averageNote).toBeNull();
    // Tres con datos contando el que está a medias siguen siendo dos enteros.
    const three = yearChart({
      months,
      firstMonth: "2026-09",
      series: [{ categoryId: "a", name: "A", color: null, cents: flat(1000) }],
    });
    expect(three.averageCents).toBeNull();
    expect(chart.legend.map((l) => l.slot)).toEqual([0]);
  });

  it("la media empieza en el primer mes entero, no en el primero con datos (022)", () => {
    const year = {
      months,
      firstMonth: "2026-07",
      series: [
        {
          categoryId: "a",
          name: "A",
          color: null,
          cents: months.map((_, i) => (i === 7 ? 40 : 1000)),
        },
      ],
    };
    const chart = yearChart({ ...year, firstWholeMonth: "2026-08" });
    expect(chart.months[7]).toMatchObject({ month: "2026-07", noData: false, totalCents: 40 });
    expect(chart.averageCents).toBe(1000);
    expect(chart.averageNote).toContain("Media de 3 meses enteros");
    expect(yearChart({ ...year, firstWholeMonth: null }).averageCents).toBeNull();
    // Un servidor de antes no lo manda: cuenta desde el primero con datos.
    expect(yearChart(year).averageCents).toBe(760);
  });

  it("libro vacío: todo sin datos, vacío y tope 0", () => {
    const chart = yearChart({ months, firstMonth: null, series: [] });
    expect(chart.empty).toBe(true);
    expect(chart.maxCents).toBe(0);
    expect(chart.months.every((m) => m.noData)).toBe(true);
    expect(chart.legend).toEqual([]);
  });

  it("una categoría en negativo resta de la barra: mide el gasto real y sale en la lista (022)", () => {
    const chart = yearChart({
      months,
      firstMonth: "2025-12",
      series: [
        { categoryId: "a", name: "A", color: null, cents: only(11, 5000) },
        { categoryId: "b", name: "B", color: null, cents: only(11, -1500) },
      ],
    });
    const nov = chart.months[11];
    expect(nov?.totalCents).toBe(3500);
    expect(nov?.segments.map((s) => [s.name, s.cents, segmentGrow(s)])).toEqual([
      ["A", 5000, 5000],
      ["B", -1500, 0],
    ]);
    expect(nov?.segments[1]?.text).toBe(formatEuros(-1500));
    expect(chart.maxCents).toBe(3500);
  });

  it("un mes entero en negativo no baja de 0 el tope", () => {
    const chart = yearChart({
      months,
      firstMonth: "2025-12",
      series: [{ categoryId: "a", name: "A", color: null, cents: only(0, -500) }],
    });
    expect(chart.months[0]?.totalCents).toBe(-500);
    expect(chart.maxCents).toBe(0);
  });
  it("una serie más corta que el año cuenta como cero en los meses que le faltan", () => {
    const short = (name: string) => ({ categoryId: name, name, color: null, cents: [100] });
    const chart = yearChart({
      months,
      firstMonth: "2025-12",
      series: ["a", "b", "c", "d", "e", "f"].map(short),
    });
    expect(chart.months[0]?.totalCents).toBe(600);
    expect(chart.months[1]?.segments).toEqual([]);
  });
});

describe("axisTicks", () => {
  it("pasos de 1, 2 o 5 por potencia de 10, como mucho cuatro sobre 0", () => {
    expect(axisTicks(0)).toEqual([0]);
    expect(axisTicks(2220)).toEqual([0, 1000, 2000, 3000]);
    expect(axisTicks(400000)).toEqual([0, 100000, 200000, 300000, 400000]);
    expect(axisTicks(130000)).toEqual([0, 50000, 100000, 150000]);
    expect(axisTicks(7)).toEqual([0, 2, 4, 6, 8]);
  });

  it("la gráfica mide sus barras contra el tope del eje", () => {
    const chart = yearChart({
      months,
      firstMonth: "2025-12",
      series: [{ categoryId: "a", name: "A", color: null, cents: only(11, 2220) }],
    });
    expect(chart.axis.topCents).toBe(3000);
    expect(chart.axis.ticks.map((t) => t.text)).toEqual(
      [0, 1000, 2000, 3000].map((c) => formatEuros(c)),
    );
  });
});
