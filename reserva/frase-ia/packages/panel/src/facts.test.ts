import { describe, expect, it } from "vitest";
import { type FactsInput, monthFacts } from "./facts";

const base: FactsInput = {
  today: "2026-11-07",
  incomeCents: 0,
  expenseCents: 0,
  groups: [],
  totalCents: 0,
  previousCloseCents: null,
  previousMonths: [],
};

describe("monthFacts", () => {
  it("día 1 sin gastos ni historia: todo a cero y sin medias", () => {
    const f = monthFacts({ ...base, today: "2026-11-01" });
    expect(f).toMatchObject({
      month: "2026-11",
      day: 1,
      daysInMonth: 30,
      expenseCents: 0,
      incomeCents: 0,
      expenseAverage3Cents: null,
      netCents: 0,
      balanceChangeCents: null,
      topRise: null,
      topFall: null,
      previousMonths: [],
    });
    expect(f.numbers).toEqual([0, 1, 30]);
  });

  it("gasto mayor que ingreso: neto negativo y su cifra en positivo", () => {
    const f = monthFacts({ ...base, incomeCents: 100000, expenseCents: 176840 });
    expect(f.netCents).toBe(-76840);
    expect(f.numbers).toContain(768);
    expect(f.numbers).toContain(1768);
    expect(f.numbers).toContain(1000);
  });

  it("sin ingresos", () => {
    const f = monthFacts({ ...base, expenseCents: 5000 });
    expect(f.incomeCents).toBe(0);
    expect(f.netCents).toBe(-5000);
  });

  it("empate: neto cero", () => {
    expect(monthFacts({ ...base, incomeCents: 5000, expenseCents: 5000 }).netCents).toBe(0);
  });

  it("día 1 sin gastos: ningún grupo va por debajo, aunque tenga media", () => {
    const f = monthFacts({
      ...base,
      today: "2026-11-01",
      groups: [{ name: "Comida", totalCents: 0, averagePrevious3Cents: 60000 }],
    });
    expect(f.topFall).toBeNull();
    expect(f.topRise).toBeNull();
    expect(f.expenseAverage3Cents).toBe(60000);
  });

  it("guarda hasta 3 meses anteriores y su gasto e ingreso dan cifras", () => {
    const f = monthFacts({
      ...base,
      previousMonths: [
        { month: "2026-10", incomeCents: 200000, expenseCents: 100001 },
        { month: "2026-09", incomeCents: 200000, expenseCents: 100000 },
        { month: "2026-08", incomeCents: 200000, expenseCents: 100000 },
        { month: "2026-07", incomeCents: 1, expenseCents: 1 },
      ],
    });
    expect(f.previousMonths).toHaveLength(3);
    expect(f.expenseAverage3Cents).toBeNull();
    expect(f.numbers).toEqual(expect.arrayContaining([1000, 2000]));
  });

  it("la media de gasto es la suma de las medias de los grupos (la de la tarjeta)", () => {
    const f = monthFacts({
      ...base,
      groups: [
        { name: "Casa", totalCents: 0, averagePrevious3Cents: 120000 },
        { name: "Comida", totalCents: 0, averagePrevious3Cents: 54000 },
        { name: "Boda de Marta", totalCents: 0, averagePrevious3Cents: null },
      ],
    });
    expect(f.expenseAverage3Cents).toBe(174000);
    expect(f.numbers).toContain(1740);
  });

  // Día 15 de 30: lo normal a estas alturas es la mitad de la media.
  const groups = [
    { name: "Comida", totalCents: 50000, averagePrevious3Cents: 40000 }, // ya +100 € sobre un mes
    { name: "Casa", totalCents: 25000, averagePrevious3Cents: 40000 }, // el recibo del día 3: no sube
    { name: "Ocio", totalCents: 5000, averagePrevious3Cents: 30000 }, // −100 € a estas alturas
    { name: "Salud", totalCents: 0, averagePrevious3Cents: 4000 }, // −20 €
  ];

  it("sube el que ya pasa de un mes normal entero; baja el que más se queda corto a estas alturas", () => {
    const f = monthFacts({ ...base, today: "2026-11-15", expenseCents: 80000, groups });
    expect(f.topRise).toEqual({ group: "Comida", deltaCents: 10000, percent: 125 });
    expect(f.topFall).toEqual({ group: "Ocio", deltaCents: -10000, percent: 17 });
    expect(f.numbers).toEqual(expect.arrayContaining([100, 125, 17, 15, 30, 500, 400, 250]));
  });

  it("antes del día 15 nada va «por debajo»; un recibo grande a principio de mes no sube", () => {
    const f = monthFacts({ ...base, today: "2026-11-03", expenseCents: 80000, groups });
    expect(f.topFall).toBeNull();
    expect(f.topRise?.group).toBe("Comida");
    const rent = monthFacts({
      ...base,
      today: "2026-11-03",
      expenseCents: 75000,
      groups: [{ name: "Casa", totalCents: 75000, averagePrevious3Cents: 80000 }],
    });
    expect(rent.topRise).toBeNull();
  });

  it("una subida y ninguna bajada", () => {
    const f = monthFacts({
      ...base,
      today: "2026-11-30",
      expenseCents: 50000,
      groups: [{ name: "Comida", totalCents: 50000, averagePrevious3Cents: 40000 }],
    });
    expect(f.topRise?.group).toBe("Comida");
    expect(f.topFall).toBeNull();
  });

  it("un grupo nuevo (sin media) ni sube ni baja; menos de 1 € de diferencia no cuenta", () => {
    const f = monthFacts({
      ...base,
      today: "2026-11-30",
      expenseCents: 90000,
      groups: [
        { name: "Boda de Marta", totalCents: 50000, averagePrevious3Cents: null },
        { name: "Comida", totalCents: 40040, averagePrevious3Cents: 40000 },
        { name: "Casa", totalCents: 0, averagePrevious3Cents: 0 },
      ],
    });
    expect(f.topRise).toBeNull();
    expect(f.topFall).toBeNull();
    expect(f.numbers).toContain(500);
  });

  it("una devolución mayor que el gasto no da porcentaje negativo", () => {
    const f = monthFacts({
      ...base,
      today: "2026-11-20",
      expenseCents: 3000,
      groups: [{ name: "Compras", totalCents: -2000, averagePrevious3Cents: 10000 }],
    });
    expect(f.topFall?.percent).toBe(0);
  });

  it("saldo negativo: el cambio frente al cierre sale con su signo", () => {
    const f = monthFacts({ ...base, totalCents: -31240, previousCloseCents: 10000 });
    expect(f.balanceChangeCents).toBe(-41240);
    expect(f.numbers).toContain(412);
  });

  it("más de 7 grupos: todos dan cifras", () => {
    const groups = Array.from({ length: 9 }, (_, i) => ({
      name: `Grupo ${i}`,
      totalCents: (i + 1) * 1000,
      averagePrevious3Cents: (i + 1) * 1000,
    }));
    const f = monthFacts({ ...base, today: "2026-11-30", groups });
    for (let i = 1; i <= 9; i++) expect(f.numbers).toContain(i * 10);
  });
});

describe("monthFacts con periodo (encargo 010, P2)", () => {
  const mensual = { month: "2026-11", from: "2026-11-01", to: "2026-11-30" };

  it("con el periodo natural (DAY_1) los hechos salen idénticos a los de sin periodo", () => {
    const groups = [{ name: "Casa", totalCents: 90_000, averagePrevious3Cents: 100_000 }];
    const input = { ...base, today: "2026-11-20", expenseCents: 90_000, groups };
    expect(monthFacts({ ...input, period: mensual })).toEqual(monthFacts(input));
  });

  it("con un periodo de nómina, el día y los días cuentan desde su inicio y el mes es el suyo", () => {
    const f = monthFacts({
      ...base,
      today: "2026-10-31",
      period: { month: "2026-11", from: "2026-10-30", to: "2026-11-29" },
    });
    expect(f.month).toBe("2026-11");
    expect(f.day).toBe(2);
    expect(f.daysInMonth).toBe(31);
    expect(f.numbers).toContain(31);
  });

  it("un periodo retrasado acaba hoy: el último día es el día de hoy", () => {
    const f = monthFacts({
      ...base,
      today: "2026-12-05",
      period: { month: "2026-11", from: "2026-10-30", to: "2026-12-05" },
    });
    expect(f.day).toBe(37);
    expect(f.daysInMonth).toBe(37);
  });
});
