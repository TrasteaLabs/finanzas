// @vitest-environment jsdom
import { formatCents, formatEuros } from "@finanzas/panel";
import type { MonthDetailResponse } from "@finanzas/schema/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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
