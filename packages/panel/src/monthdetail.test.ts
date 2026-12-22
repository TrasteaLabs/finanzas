/** El detalle del mes (encargo 014). Datos inventados. */
import { describe, expect, it } from "vitest";
import { formatCents, formatEuros, formatSignedCents } from "./format";
import { barScale, type MonthDetailData, monthDetailView } from "./monthdetail";

const cat = (
  over: Partial<MonthDetailData["categories"][number]>,
): MonthDetailData["categories"][number] => ({
  categoryId: "comida",
  name: "Comida",
  totalCents: 0,
  normalCents: 0,
  details: [],
  merchants: [],
  entries: [],
  ...over,
});

const base: MonthDetailData = {
  month: "2026-11",
  period: { from: "2026-11-01", to: "2026-11-30", kind: "CALENDAR" },
  months: ["2026-09", "2026-10", "2026-11"],
  totalCents: 50000,
  normalCents: 45000,
  incomeCents: 200000,
  categories: [],
};

describe("monthDetailView", () => {
  it("título, rango, total, lo normal y los meses con anterior y siguiente", () => {
    const v = monthDetailView(base);
    expect(v).toMatchObject({
      title: "Gasto de noviembre",
      range: "del 1 al 30 nov",
      total: formatCents(50000),
      normal: `Lo normal en un mes entero: ${formatEuros(45000)}`,
      income: `Entraron ${formatEuros(200000)}`,
      previous: "2026-10",
      next: null,
      empty: "No hay gastos en este mes.",
    });
    expect(v.options[0]).toEqual({ month: "2026-09", label: "Septiembre 2026" });
    const first = monthDetailView({ ...base, month: "2026-09" });
    expect([first.previous, first.next]).toEqual([null, "2026-10"]);
    const outside = monthDetailView({ ...base, month: "2025-01", normalCents: null });
    expect([outside.previous, outside.next, outside.normal]).toEqual([null, null, null]);
    // 023: cada cifra, con su enlace a los movimientos que la forman.
    expect(monthDetailView({ ...base, incomeCents: 0 }).incomeHref).toBeNull();
    const dias = "desde=2026-11-01&hasta=2026-11-30";
    expect(v.incomeHref).toBe(`#/movimientos?${dias}&tipo=ingresos`);
    const detalle = { categoryId: "restaurantes", name: "Restaurantes", totalCents: 100 };
    const { rows } = monthDetailView({
      ...base,
      categories: [cat({ details: [detalle] }), cat({ categoryId: null })],
    });
    expect([rows[0]?.href, rows[0]?.details[0]?.href, rows[1]?.href]).toEqual(
      ["comida", "restaurantes", "none"].map(
        (id) => `#/movimientos?${dias}&categoria=${id}&tipo=gastos`,
      ),
    );
    const payday = monthDetailView({
      ...base,
      period: { from: "2026-10-27", to: "2026-11-26", kind: "PAYDAY" },
    });
    expect(payday.range).toBe("del 27 oct al 26 nov");
  });

  it("«nuevo este mes» dice los meses que hay de verdad, y en el primero no lo dice", () => {
    const compare = (over: object) =>
      monthDetailView({
        ...base,
        ...over,
        categories: [cat({ totalCents: 3000, normalCents: 0 })],
      }).rows[0]?.compare;
    expect(compare({ normalMonths: [1, 2] })).toBe(
      "nuevo este mes: sin gasto en los 2 meses anteriores",
    );
    expect(compare({ normalMonths: [1] })).toBe("nuevo este mes: sin gasto en el mes anterior");
    expect(compare({ normalCents: null })).toBe(
      "aún no hay un mes entero antes con el que comparar",
    );
  });

  it("cada categoría con su barra, su marca y la comparación con lo normal", () => {
    const v = monthDetailView({
      ...base,
      month: "2026-10",
      categories: [
        cat({ categoryId: "casa", name: "Casa", totalCents: 40000, normalCents: 20000 }),
        cat({ totalCents: 10000, normalCents: 10500 }),
        cat({ categoryId: "ocio", name: "Ocio", totalCents: 3000, normalCents: 0 }),
        cat({ categoryId: "ropa", name: "Ropa", totalCents: 2000, normalCents: 8000 }),
        cat({ categoryId: "x", name: "X", totalCents: 0, normalCents: 0 }),
        cat({ categoryId: "y", name: "Y", totalCents: 10300, normalCents: 10000 }),
        cat({ categoryId: null, name: "Sin categoría", totalCents: -500, normalCents: 0 }),
      ],
    });
    // Casa es casi 4 veces la siguiente: sale llena y cortada, y mandan las demás (024).
    expect(v.rows.map((r) => [r.key, r.part, r.cut, r.mark, r.compare])).toEqual([
      ["casa", 1, true, null, `${formatEuros(20000)} más que lo normal`],
      ["comida", 10000 / 10500, false, 1, "como siempre"],
      ["ocio", 3000 / 10500, false, null, "nuevo este mes: sin gasto en los 3 meses anteriores"],
      ["ropa", 2000 / 10500, false, 8000 / 10500, `${formatEuros(6000)} menos que lo normal`],
      ["x", 0, false, null, "como siempre"],
      ["y", 10300 / 10500, false, 10000 / 10500, "como siempre"],
      ["sin", 0, false, null, "como siempre"],
    ]);
    expect(v.empty).toBeNull();
  });

  it("en el mes en curso no se dice «menos que lo normal»: la media es de meses enteros (022)", () => {
    const v = monthDetailView({
      ...base,
      categories: [
        cat({ categoryId: "casa", totalCents: 40000, normalCents: 20000 }),
        cat({ categoryId: "ropa", totalCents: 2000, normalCents: 8000 }),
        cat({ categoryId: "y", totalCents: 10300, normalCents: 10000 }),
        cat({ categoryId: "ocio", totalCents: 3000, normalCents: 0 }),
      ],
    });
    expect(v.rows.map((r) => r.compare)).toEqual([
      `${formatEuros(20000)} más que lo normal`,
      `lo normal en un mes entero: ${formatEuros(8000)}`,
      `lo normal en un mes entero: ${formatEuros(10000)}`,
      "nuevo este mes: sin gasto en los 3 meses anteriores",
    ]);
  });

  it("detalles, comercios con sus veces y gastos con lo devuelto a la vista", () => {
    const [row] = monthDetailView({
      ...base,
      categories: [
        cat({
          totalCents: 5000,
          details: [{ categoryId: "restaurantes", name: "Restaurantes", totalCents: 5000 }],
          merchants: [
            { name: "CENA INVENTADA", totalCents: 1000, count: 1 },
            { name: "BAR INVENTADO", totalCents: 4000, count: 2 },
          ],
          entries: [
            {
              id: "e1",
              date: "2026-11-08",
              description: "CENA INVENTADA",
              merchant: "CENA INVENTADA",
              accountId: "bbva",
              cents: 1000,
              refundedCents: 3000,
            },
            {
              id: "e2",
              date: "2026-11-02",
              description: "BAR INVENTADO",
              merchant: "BAR INVENTADO",
              accountId: "bbva",
              cents: 2000,
              refundedCents: 0,
            },
          ],
        }),
      ],
    }).rows;
    expect(row?.details).toMatchObject([
      { key: "restaurantes", name: "Restaurantes", value: formatCents(5000) },
    ]);
    expect(row?.merchants.map((m) => m.count)).toEqual(["1 vez", "2 veces"]);
    expect(row?.entries[0]?.refund).toBe(`${formatCents(4000)} − ${formatCents(3000)} devueltos`);
    expect(row?.entries[1]?.refund).toBeNull();
  });

  it("lo que está fuera del análisis sale aparte, con su signo y su cuenta", () => {
    const v = monthDetailView({
      ...base,
      excluded: [
        {
          id: "e1",
          date: "2026-11-07",
          description: "RECARGA INVENTADA",
          accountId: "cuenta",
          amountCents: -18000,
        },
      ],
    });
    expect(v.excluded).toEqual([
      {
        id: "e1",
        date: "2026-11-07",
        description: "RECARGA INVENTADA",
        accountId: "cuenta",
        value: formatSignedCents(-18000),
        refund: null,
      },
    ]);
  });

  it("sin nada en ninguna categoría, sin barras", () => {
    const v = monthDetailView({ ...base, categories: [cat({})] });
    expect(v.rows[0]).toMatchObject({ part: 0, mark: null });
  });

  it("la escala solo deja fuera a una categoría desmedida", () => {
    expect(barScale([])).toBe(0);
    expect(barScale([-500, 0])).toBe(0);
    expect(barScale([900])).toBe(900);
    expect(barScale([100, 250, 90])).toBe(250);
    expect(barScale([100, 251, 90])).toBe(100);
  });

  it("trae los 12 meses si el servidor los manda (024)", () => {
    expect(monthDetailView(base).year).toBeNull();
    const year = {
      months: ["2026-10", "2026-11"],
      firstMonth: "2026-10",
      series: [{ categoryId: "comida", name: "Comida", color: null, cents: [4000, 5000] }],
    };
    expect(monthDetailView({ ...base, year }).year?.months.map((m) => m.totalCents)).toEqual([
      4000, 5000,
    ]);
  });
});
