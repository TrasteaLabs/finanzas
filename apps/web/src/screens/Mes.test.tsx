// @vitest-environment jsdom
import { formatCents, formatEuros } from "@finanzas/panel";
import type { MonthDetailResponse } from "@finanzas/schema/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { Mes } from "./Mes";

/** El detalle del mes (014, `#/mes?mes=…`). Datos inventados. */
const norm = (s: string | null | undefined) => (s ?? "").replace(/\s/gu, " ");

const detail = (over: Partial<MonthDetailResponse> = {}): MonthDetailResponse => ({
  month: "2026-11",
  period: {
    month: "2026-11",
    from: "2026-11-01",
    to: "2026-11-30",
    kind: "CALENDAR",
    late: false,
    expectedOn: null,
    note: null,
  },
  months: ["2026-09", "2026-10", "2026-11"],
  totalCents: 50000,
  normalCents: 45000,
  incomeCents: 200000,
  categories: [
    {
      categoryId: "comida",
      name: "Comida",
      color: null,
      totalCents: 30000,
      normalCents: 20000,
      details: [
        { categoryId: "supermercado", name: "Supermercado", totalCents: 20000 },
        { categoryId: "restaurantes", name: "Restaurantes", totalCents: 10000 },
      ],
      merchants: [{ name: "SUPER INVENTADO", totalCents: 20000, count: 2 }],
      entries: [
        {
          id: "e1",
          date: "2026-11-08",
          description: "CENA INVENTADA",
          merchant: "CENA INVENTADA",
          accountId: "bbva",
          cents: 1000,
          refundedCents: 3000,
          categoryId: "restaurantes",
        },
      ],
    },
    {
      categoryId: null,
      name: "Sin categoría",
      color: null,
      totalCents: 20000,
      normalCents: 0,
      details: [],
      merchants: [],
      entries: [],
    },
  ],
  ...over,
});

/** La gráfica de 12 meses: antes de septiembre no hay datos. */
const MONTHS = [
  "2025-12",
  ...Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`),
];
const serie = (categoryId: string | null, name: string, last3: number[]) => ({
  categoryId,
  name,
  color: null,
  cents: [...MONTHS.slice(0, 9).map(() => 0), ...last3],
});
const YEAR = {
  months: MONTHS,
  firstMonth: "2026-09",
  series: [
    serie("casa", "Casa", [50000, 60000, 120000]),
    serie("suscripciones", "Suscripciones", [0, 0, 56840]),
    serie(null, "Sin categoría", [0, 4000, 0]),
  ],
};

const ROUTES = {
  "GET /api/categories": { categories: [] },
  "GET /api/accounts": { accounts: [] },
};

beforeEach(() => {
  window.location.hash = "#/mes";
});

describe("Mes: «¿en qué se me ha ido?» (014)", () => {
  it("la cifra con lo normal, las categorías de mayor a menor y vuelve a Inicio", async () => {
    const { api, calls } = fakeApi({ ...ROUTES, "GET /api/reports/month": detail() });
    renderWithApi(<Mes />, api);
    expect(await screen.findByRole("heading", { name: "Gasto de noviembre" })).toBeTruthy();
    expect(norm(screen.getByTestId("mes-total").textContent)).toBe(norm(formatCents(50000)));
    expect(
      screen.getByText(norm(`Lo normal en un mes entero: ${formatEuros(45000)}`)),
    ).toBeTruthy();
    const filas = screen.getAllByTestId("mes-categoria");
    expect(filas.map((f) => f.querySelector(".mc-n")?.textContent)).toEqual([
      "Comida",
      "Sin categoría",
    ]);
    expect(norm(filas[0]?.textContent)).toContain(norm(`${formatEuros(10000)} más que lo normal`));
    expect(screen.getByRole("link", { name: "Volver a Inicio" }).getAttribute("href")).toBe(
      "#/inicio",
    );
    expect(calls.find((c) => c.key === "GET /api/reports/month")?.body ?? {}).toEqual({});
  });

  it("023: cada cifra lleva a sus movimientos, y la categoría abierta queda en la dirección", async () => {
    window.location.hash = "#/mes?mes=2026-11";
    const { api } = fakeApi({ ...ROUTES, "GET /api/reports/month": detail() });
    renderWithApi(<Mes />, api);
    const href = async (name: string | RegExp) =>
      (await screen.findByRole("link", { name })).getAttribute("href");
    const dias = "#/movimientos?desde=2026-11-01&hasta=2026-11-30";
    expect(await href(/^Entraron/)).toBe(`${dias}&tipo=ingresos`);
    fireEvent.click(screen.getAllByTestId("mes-categoria")[0] as HTMLElement);
    expect(await href("Ver en Movimientos: Comida")).toBe(`${dias}&categoria=comida&tipo=gastos`);
    expect(await href("Restaurantes")).toBe(`${dias}&categoria=restaurantes&tipo=gastos`);
    expect(window.location.hash).toBe("#/mes?mes=2026-11&categoria=comida");
    fireEvent.click(screen.getAllByTestId("mes-categoria")[1] as HTMLElement);
    expect(await href("Ver en Movimientos: Sin categoría")).toBe(
      `${dias}&categoria=none&tipo=gastos`,
    );
  });

  it("el mes de la URL va al servidor; ‹ › y el selector cambian la URL", async () => {
    window.location.hash = "#/mes?mes=2026-10";
    const { api, calls } = fakeApi({
      ...ROUTES,
      "GET /api/reports/month": detail({ month: "2026-10" }),
    });
    renderWithApi(<Mes />, api);
    await screen.findByTestId("mes-total");
    expect(calls.find((c) => c.key === "GET /api/reports/month")?.body).toEqual({
      month: "2026-10",
    });
    fireEvent.click(screen.getByRole("button", { name: "Mes anterior" }));
    expect(window.location.hash).toBe("#/mes?mes=2026-09");
    fireEvent.click(screen.getByRole("button", { name: "Mes siguiente" }));
    expect(window.location.hash).toBe("#/mes?mes=2026-11");
    fireEvent.change(screen.getByLabelText("Mes"), { target: { value: "2026-09" } });
    expect(window.location.hash).toBe("#/mes?mes=2026-09");
  });

  it("abrir una categoría enseña sus detalles, comercios y lo devuelto; un gasto abre su hoja", async () => {
    const { api } = fakeApi({
      ...ROUTES,
      "GET /api/reports/month": detail(),
      "GET /api/entries/e1": {
        id: "e1",
        type: "WITHDRAWAL",
        status: "POSTED",
        occurredAt: "2026-11-08T10:00:00Z",
        effectiveDate: "2026-11-08",
        description: "CENA INVENTADA",
        accountId: "bbva",
        amountCents: -4000,
        counterpartAccountId: "x",
        categoryId: "restaurantes",
        categorySource: "MANUAL",
        ruleId: null,
        reviewedAt: null,
        splits: [],
        sourceEvents: [],
        reimbursements: [],
      },
      "GET /api/entries/e1/merchant": { merchant: null, others: 0, manual: 0, ruleId: null },
    });
    renderWithApi(<Mes />, api);
    const [comida] = await screen.findAllByTestId("mes-categoria");
    fireEvent.click(comida as HTMLElement);
    expect(comida?.getAttribute("aria-expanded")).toBe("true");
    const item = comida?.closest("li") as HTMLElement;
    expect(within(item).getByText("Supermercado")).toBeTruthy();
    expect(within(item).getByText("SUPER INVENTADO")).toBeTruthy();
    expect(norm(item.textContent)).toContain(
      norm(`${formatCents(4000)} − ${formatCents(3000)} devueltos`),
    );
    fireEvent.click(within(item).getByRole("button", { name: /CENA INVENTADA/ }));
    expect(await screen.findByTestId("hoja-movimiento")).toBeTruthy();
  });

  it("la gráfica de 12 meses (024, antes en Inicio): leyenda, meses sin datos, desglose al pasar y clic al detalle del mes", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi({ ...ROUTES, "GET /api/reports/month": detail({ year: YEAR }) });
    renderWithApi(<Mes />, api);
    const anual = await screen.findByTestId("gasto-anual");
    expect(
      within(anual)
        .getAllByRole("listitem")
        .map((l) => l.textContent)
        .slice(0, 3),
    ).toEqual(["Casa", "Suscripciones", "Sin categoría"]);
    // Antes de septiembre no hay barra que pulsar: no es un cero.
    const barras = within(anual).getAllByRole("button");
    expect(barras).toHaveLength(3);
    const nov = within(anual).getByRole("button", { name: /^noviembre de 2026/ });
    expect(nov.getAttribute("aria-label")).toContain("Casa");
    // El mes que se está viendo, marcado.
    expect(nov.getAttribute("aria-current")).toBe("true");
    await user.hover(nov);
    const tip = await within(anual).findByTestId("anual-tip");
    expect(tip.textContent).toContain("Suscripciones");
    await user.unhover(nov);
    expect(within(anual).queryByTestId("anual-tip")).toBeNull();
    // Con el teclado, igual.
    const oct = within(anual).getByRole("button", { name: /^octubre de 2026/ });
    oct.focus();
    expect((await within(anual).findByTestId("anual-tip")).textContent).toContain("Sin categoría");
    await user.click(oct);
    expect(window.location.hash).toBe("#/mes?mes=2026-10");
    // Una tabla para el lector repite las cifras.
    expect(
      within(anual).getByRole("table", { name: "Gasto de cada mes por categoría" }),
    ).toBeTruthy();
  });

  it("sin gasto en los 12 meses, la gráfica lo dice con una frase", async () => {
    const year = { ...YEAR, firstMonth: null, series: [] };
    const { api } = fakeApi({ ...ROUTES, "GET /api/reports/month": detail({ year }) });
    renderWithApi(<Mes />, api);
    expect(await screen.findByText(/Aún no hay gastos que enseñar/)).toBeTruthy();
  });

  it("una categoría desmedida sale con la barra cortada, y las demás se leen (024)", async () => {
    const [comida, sin] = detail().categories;
    if (!comida || !sin) throw new Error("faltan categorías");
    const categories = [
      { ...comida, totalCents: 90000 },
      { ...sin, totalCents: 20000 },
    ];
    const { api } = fakeApi({ ...ROUTES, "GET /api/reports/month": detail({ categories }) });
    renderWithApi(<Mes />, api);
    const [una, otra] = await screen.findAllByTestId("mes-categoria");
    expect(una?.querySelector(".mc-barra.cortada")).toBeTruthy();
    expect(otra?.querySelector(".mc-barra.cortada")).toBeNull();
    expect(otra?.querySelector<HTMLElement>(".mc-barra i")?.style.width).toBe("100%");
  });

  it("un mes sin gastos lo dice con palabras", async () => {
    const { api } = fakeApi({
      ...ROUTES,
      "GET /api/reports/month": detail({ totalCents: 0, normalCents: null, categories: [] }),
    });
    renderWithApi(<Mes />, api);
    expect(await screen.findByText("No hay gastos en este mes.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("mes-categoria")).toBeNull());
  });

  it("lo que está fuera del análisis sale en su lista, atenuado, y abre su hoja (023)", async () => {
    const excluded = [
      {
        id: "x1",
        date: "2026-11-07",
        description: "RECARGA INVENTADA",
        accountId: "cuenta",
        amountCents: -18000,
      },
    ];
    const { api, calls } = fakeApi({ ...ROUTES, "GET /api/reports/month": detail({ excluded }) });
    renderWithApi(<Mes />, api);
    const zona = await screen.findByRole("region", { name: "Fuera del análisis" });
    const fila = within(zona).getByRole("button", { name: /RECARGA INVENTADA/ });
    expect(fila.className).toContain("fuera");
    fireEvent.click(fila);
    await waitFor(() => expect(calls.some((c) => c.key === "GET /api/entries/x1")).toBe(true));
  });
});
