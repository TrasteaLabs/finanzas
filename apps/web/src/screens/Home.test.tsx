// @vitest-environment jsdom
import type { PanelResponse } from "@finanzas/schema/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { Home } from "./Home";

/** Testing Library normaliza los espacios del texto: el fino (U+202F) llega como uno normal. */
const NB = " ";
/** El espacio fino de verdad, para comparar `textContent` tal cual. */
const NNBSP = String.fromCharCode(0x202f);
const MINUS = "−";

const entry = (id: string, date: string, description: string, amountCents: number) => ({
  id,
  type: amountCents > 0 ? ("DEPOSIT" as const) : ("WITHDRAWAL" as const),
  status: "POSTED" as const,
  occurredAt: `${date}T10:00:00.000Z`,
  effectiveDate: date,
  description,
  accountId: "bbva",
  amountCents,
  counterpartAccountId: "x",
  categoryId: null,
  categorySource: null,
  ruleId: null,
  reviewedAt: null,
});

function panel(over: Partial<PanelResponse> = {}): PanelResponse {
  return {
    today: "2026-11-07",
    month: "2026-11",
    dataAsOf: "2026-11-07T06:02:00.000Z",
    balance: {
      totalCents: 1688535,
      previousCloseCents: 1765335,
      previousCloseDate: "2026-10-31",
      excludesInvestments: true,
      investmentsPriceDate: null,
    },
    accounts: [
      {
        accountId: "bbva",
        name: "BBVA personal",
        balanceCents: 1720775,
        source: "BANK",
        updatedAt: "2026-11-07T06:02:00.000Z",
      },
      {
        accountId: "efectivo",
        name: "Efectivo",
        balanceCents: -32240,
        source: "MANUAL",
        updatedAt: null,
      },
    ],
    history: [
      { month: "2026-10", date: "2026-10-31", closeCents: 1765335 },
      { month: "2026-11", date: "2026-11-07", closeCents: 1688535 },
    ],
    incomeExpense: {
      incomeCents: 100000,
      expenseCents: 176840,
      previous: { month: "2026-10", incomeCents: 210000, expenseCents: 190000 },
    },
    groups: [
      {
        categoryId: "casa",
        name: "Casa",
        icon: null,
        totalCents: 120000,
        averagePrevious3Cents: 100000,
        isNew: false,
        details: [
          {
            categoryId: "vivienda",
            name: "Vivienda",
            totalCents: 100000,
            averagePrevious3Cents: 90000,
          },
          {
            categoryId: "suministros",
            name: "Suministros",
            totalCents: 20000,
            averagePrevious3Cents: 10000,
          },
        ],
      },
      {
        categoryId: "suscripciones",
        name: "Suscripciones",
        icon: null,
        totalCents: 56840,
        averagePrevious3Cents: null,
        isNew: true,
        details: [],
      },
    ],
    recent: [
      entry("e1", "2026-11-06", "MERCADONA", -3862),
      entry("e2", "2026-11-05", "NÓMINA", 100000),
    ],
    reviewPendingCount: 0,
    investments: null,
    ...over,
  };
}

const NOW = () => new Date("2026-11-07T08:00:00Z");

beforeEach(() => {
  localStorage.clear();
  window.location.hash = "";
});

describe("Home", () => {
  it("cargando: esqueletos, nada de «Cargando…» a la vista", () => {
    const { api } = fakeApi({ "GET /api/panel": () => new Promise(() => {}) });
    const { container } = renderWithApi(<Home now={NOW} />, api);
    expect(container.querySelectorAll(".esq").length).toBeGreaterThan(5);
    expect(screen.getByLabelText("Cargando el panel")).toBeTruthy();
  });

  it("vacío: la frase y «Importar un extracto», que lleva a importar", async () => {
    const { api } = fakeApi({ "GET /api/panel": panel({ recent: [] }) });
    renderWithApi(<Home now={NOW} />, api);
    expect(await screen.findByText("Aún no tengo movimientos tuyos")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Importar un extracto" }));
    expect(window.location.hash).toBe("#/importar");
    fireEvent.click(screen.getByRole("button", { name: "Conectar el banco" }));
    expect(window.location.hash).toBe("#/banco");
  });

  it("error: la causa y «Reintentar», que vuelve a pedir", async () => {
    let n = 0;
    const { api, calls } = fakeApi({
      "GET /api/panel": () => {
        n += 1;
        return n === 1 ? new Error("No se puede conectar con el servidor.") : panel();
      },
    });
    renderWithApi(<Home now={NOW} />, api);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "No se puede conectar con el servidor.",
    );
    expect(screen.getByText("El servidor de casa no contesta")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await screen.findByText("Cómo va noviembre");
    expect(calls.filter((c) => c.key === "GET /api/panel")).toHaveLength(2);
  });

  it("el saldo viaja desde el último que se vio y guarda el nuevo", async () => {
    localStorage.setItem("finanzas.saldoVisto", "1000");
    const { api } = fakeApi({ "GET /api/panel": panel() });
    renderWithApi(<Home now={NOW} />, api);
    await screen.findByText("Cómo va noviembre");
    await waitFor(() => expect(localStorage.getItem("finanzas.saldoVisto")).toBe("1688535"));
  });
});

describe("Home nuevo (013): saldo, cuentas y «cómo va el mes»", () => {
  it("enseña el saldo, una ficha por cuenta y el bloque del mes, y nada más", async () => {
    const { api } = fakeApi({
      "GET /api/panel": panel({
        bills: {
          month: "2026-11",
          paidCents: 6419,
          leftCents: 16_879,
          leftCount: 2,
          freeCents: null,
          paydayOn: null,
        },
      }),
    });
    renderWithApi(<Home now={NOW} />, api);
    const mes = await screen.findByTestId("como-va");
    expect(screen.getByRole("heading", { name: "Noviembre" })).toBeTruthy();
    expect(screen.getByText("sábado 7 nov")).toBeTruthy();
    // El saldo, protagonista en cristal con su halo.
    const saldo = screen.getByRole("region", { name: "Saldo total" });
    expect(saldo.className).toMatch(/cristal.*halo/);
    expect(within(saldo).getByText(`16.885,35${NB}€`)).toBeTruthy();
    expect(within(saldo).getByText(`768${NB}€ menos que el 31 oct`)).toBeTruthy();
    expect(within(saldo).getByText("sin contar inversiones")).toBeTruthy();
    expect(within(saldo).getByText("datos de las 07:02")).toBeTruthy();
    // Las cuentas: una fila por cuenta, que lleva a sus movimientos (014).
    const fichas = screen.getAllByTestId("ficha-cuenta");
    expect(fichas.map((f) => f.getAttribute("href"))).toEqual([
      "#/movimientos?cuenta=bbva",
      "#/movimientos?cuenta=efectivo",
    ]);
    expect(fichas[0]?.textContent).toContain("BBVA personal");
    expect(fichas[1]?.textContent).toContain(`${MINUS}322,40${NNBSP}€`);
    // Cómo va el mes: un bloque que abre el detalle.
    expect(mes.getAttribute("href")).toBe("#/mes");
    expect(within(mes).getByRole("heading", { name: "Cómo va noviembre" })).toBeTruthy();
    expect(within(mes).getByText(`1.768${NB}€`)).toBeTruthy();
    expect(within(mes).getByText(`lo normal en un mes entero: 1.000${NB}€`)).toBeTruthy();
    expect(
      within(mes).getByText(`Entra 1.000${NB}€ · sale 768${NB}€ más de lo que entra`),
    ).toBeTruthy();
    expect(within(mes).getByText(`Queda por pagar 169${NB}€ en 2 pagos`)).toBeTruthy();
    // Lo que se fue de Inicio.
    for (const fuera of [
      "Gasto del mes",
      "Ingresos y gastos",
      "Movimientos recientes",
      "Inversiones",
      "Patrimonio neto",
      "Recibos de noviembre",
      "Tu semana",
    ]) {
      expect(screen.queryByRole("heading", { name: fuera }), fuera).toBeNull();
    }
    expect(screen.queryByText(/llevas 1\.768/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Noviembre · / })).toBeNull();
  });

  it("ninguna cifra sale dos veces en Inicio (fuera de los rótulos de la gráfica)", async () => {
    // Datos sin coincidencias: cada cifra repetida sería el mismo dato en dos sitios.
    const { api } = fakeApi({
      "GET /api/panel": panel({
        incomeExpense: { incomeCents: 120000, expenseCents: 176840, previous: null },
      }),
    });
    const { container } = renderWithApi(<Home now={NOW} />, api);
    await screen.findByTestId("como-va");
    const copia = container.cloneNode(true) as HTMLElement;
    for (const g of copia.querySelectorAll(".grafica, .sr-only")) g.remove();
    const cifras = (copia.textContent ?? "").match(/[\d.]+(?:,\d+)?\s?€/g) ?? [];
    expect(cifras.length).toBeGreaterThan(4);
    expect(new Set(cifras).size).toBe(cifras.length);
  });

  it("sin cuentas: un vacío propio de la web (Recargar), sin «Abrir la web» ni «se empieza en la web»", async () => {
    const { api } = fakeApi({ "GET /api/panel": panel({ accounts: [] }) });
    renderWithApi(<Home now={NOW} />, api);
    expect(await screen.findByText("Aún no hay ninguna cuenta")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Recargar/ })).toBeTruthy();
    expect(screen.queryByText("Abrir la web")).toBeNull();
    expect(screen.queryByText(/Se empieza en la web/)).toBeNull();
    expect(screen.queryByTestId("ficha-cuenta")).toBeNull();
  });

  it("muchas cuentas: todas tienen su ficha", async () => {
    const accounts = Array.from({ length: 9 }, (_, i) => ({
      accountId: `c${i}`,
      name: `Cuenta ${i}`,
      balanceCents: 1000 * (i + 1),
      source: "FILE" as const,
      updatedAt: null,
    }));
    const { api } = fakeApi({ "GET /api/panel": panel({ accounts }) });
    renderWithApi(<Home now={NOW} />, api);
    await screen.findByTestId("como-va");
    expect(screen.getAllByTestId("ficha-cuenta")).toHaveLength(9);
  });
});

describe("Home: la burbuja de avisos (013)", () => {
  const aviso = (id: number, level: "IMPORTANT" | "INFO") => ({
    id,
    key: `retraso:b${id}:2026-11-05`,
    type: "BILL_LATE" as const,
    level,
    state: "OPEN" as const,
    createdOn: "2026-11-06",
    facts: {
      type: "BILL_LATE" as const,
      billId: `b${id}`,
      billName: `Recibo ${id}`,
      dueOn: "2026-11-05",
      expectedCents: 3990,
    },
  });
  const alertsOf = (items: ReturnType<typeof aviso>[]) => ({
    top: items.slice(0, 3),
    openCount: items.length,
    importantCount: items.filter((a) => a.level === "IMPORTANT").length,
    lastRunAt: "2026-11-07T06:04:00.000Z",
    allOff: false,
    week: null,
  });
  const listOf = (items: ReturnType<typeof aviso>[]) => ({
    open: items,
    recent: [],
    importantCount: items.filter((a) => a.level === "IMPORTANT").length,
    lastRunAt: "2026-11-07T06:04:00.000Z",
    allOff: false,
  });

  it("sin avisos: la campana sola, sin número; la hoja dice que no hay nada", async () => {
    const { api } = fakeApi({
      "GET /api/panel": panel({ alerts: alertsOf([]) }),
      "GET /api/alerts": listOf([]),
    });
    renderWithApi(<Home now={NOW} />, api);
    const campana = await screen.findByRole("button", { name: "Avisos" });
    expect(campana.textContent).toBe("");
    await userEvent.click(campana);
    const hoja = await screen.findByRole("dialog", { name: "Avisos" });
    expect(await within(hoja).findByText("Nada que mirar")).toBeTruthy();
    expect(within(hoja).getByRole("heading", { name: "Tu semana" })).toBeTruthy();
  });

  it("un aviso importante: el 1 en la campana y el aviso en la hoja", async () => {
    const items = [aviso(1, "IMPORTANT")];
    const { api } = fakeApi({
      "GET /api/panel": panel({ alerts: alertsOf(items) }),
      "GET /api/alerts": listOf(items),
    });
    renderWithApi(<Home now={NOW} />, api);
    const campana = await screen.findByRole("button", { name: "Avisos, 1 importante" });
    expect(campana.textContent).toBe("1");
    await userEvent.click(campana);
    const hoja = await screen.findByRole("dialog", { name: "Avisos" });
    expect(await within(hoja).findByRole("button", { name: /^Importante, Recibo:/ })).toBeTruthy();
  });

  it("muchos avisos: la hoja los enseña todos, no solo los 3 primeros", async () => {
    const items = [1, 2, 3, 4, 5].map((i) => aviso(i, i <= 2 ? "IMPORTANT" : "INFO"));
    const { api } = fakeApi({
      "GET /api/panel": panel({ alerts: alertsOf(items) }),
      "GET /api/alerts": listOf(items),
    });
    renderWithApi(<Home now={NOW} />, api);
    await userEvent.click(await screen.findByRole("button", { name: "Avisos, 2 importantes" }));
    const hoja = await screen.findByRole("dialog", { name: "Avisos" });
    await waitFor(() =>
      expect(within(hoja).getAllByRole("button", { name: /Recibo:/ })).toHaveLength(5),
    );
    expect(within(hoja).getByRole("heading", { name: "Para mirar con calma" })).toBeTruthy();
  });

  it("con cosas por decidir: la campana no las cuenta y la hoja lleva una fila a ellas", async () => {
    const { api } = fakeApi({
      "GET /api/panel": panel({ alerts: alertsOf([]), reviewPendingCount: 23 }),
      "GET /api/alerts": listOf([]),
    });
    renderWithApi(<Home now={NOW} />, api);
    await userEvent.click(await screen.findByRole("button", { name: "Avisos" }));
    const hoja = await screen.findByRole("dialog", { name: "Avisos" });
    const fila = within(hoja).getByRole("link", {
      name: /Tienes 23 cosas por decidir/,
    });
    expect(fila.getAttribute("href")).toBe("#/movimientos?decidir=1");
    // Ya no hay banda en Inicio.
    expect(document.querySelector(".banda")).toBeNull();
  });

  it("se abre y se cierra con el teclado, y el foco vuelve a la campana", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi({
      "GET /api/panel": panel({ alerts: alertsOf([]) }),
      "GET /api/alerts": listOf([]),
    });
    renderWithApi(<Home now={NOW} />, api);
    const campana = await screen.findByRole("button", { name: "Avisos" });
    campana.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog", { name: "Avisos" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(document.activeElement).toBe(campana), { timeout: 5000 });
  });

  it("sin `alerts` en el panel la campana sigue, discreta", async () => {
    const { api } = fakeApi({ "GET /api/panel": panel(), "GET /api/alerts": listOf([]) });
    renderWithApi(<Home now={NOW} />, api);
    expect(await screen.findByRole("button", { name: "Avisos" })).toBeTruthy();
  });
});

describe("Inicio de escritorio (014): gasto del mes, del año, recibos, saldo, cuentas y patrimonio", () => {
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
  const at = (i: number, v: number) => months.map((_, j) => (j === i ? v : 0));
  const spending = {
    month: "2026-11",
    totalCents: 176840,
    normalCents: 150000,
    loans: { cents: 90000, count: 2, paidCount: 1 },
    subscriptions: { cents: 2298, monthlyCents: 2298, count: 2, proratedCount: 1 },
    rest: { cents: 30000, top: { categoryId: "comida", name: "Comida", cents: 20000 } },
    year: {
      months,
      firstMonth: "2026-09",
      series: [
        {
          categoryId: "casa",
          name: "Casa",
          color: null,
          cents: [...at(9, 50000)].map((v, j) => (j === 10 ? 60000 : j === 11 ? 120000 : v)),
        },
        { categoryId: "suscripciones", name: "Suscripciones", color: null, cents: at(11, 56840) },
        { categoryId: null, name: "Sin categoría", color: null, cents: at(10, 4000) },
      ],
    },
  };
  const bill = (id: string, over: Record<string, unknown>) => ({
    id,
    kind: "BILL",
    name: id,
    accountId: "bbva",
    period: "MONTHLY",
    status: "PENDING",
    dueOn: "2026-11-20",
    expectedCents: 1299,
    variable: false,
    minCents: null,
    maxCents: null,
    paidOn: null,
    paidCents: null,
    entryIds: [],
    doubleCharged: false,
    change: null,
    sharePct: null,
    loanId: null,
    daysLate: 0,
    categoryId: null,
    categoryManual: false,
    subscription: false,
    ...over,
  });
  const totals = { expectedCents: 0, paidCents: 0, leftCents: 0 };
  const bills = {
    month: "2026-11",
    today: "2026-11-07",
    dataAt: null,
    bills: [
      bill("Luz inventada", {
        status: "PAID",
        paidOn: "2026-11-03",
        paidCents: 6100,
        categoryId: "casa",
      }),
      bill("Streaming inventado", {
        dueOn: "2026-11-15",
        subscription: true,
        categoryId: "suscripciones",
      }),
      bill("Gimnasio inventado", { status: "LATE", dueOn: "2026-11-02", daysLate: 5 }),
      bill("Parado inventado", { status: "STOPPED" }),
    ],
    loans: [],
    own: [],
    totals: { bills: totals, all: totals },
    upcoming: [],
    proposalsCount: 0,
    payday: null,
    free: null,
    historyMonths: 12,
  };
  const worth = {
    netCents: 12_748_200,
    assetsCents: 20_000_000,
    debtsCents: 7_251_800,
    previousNetCents: null,
  };
  const important = {
    id: 1,
    key: "retraso:b1:2026-11-05",
    type: "BILL_LATE" as const,
    level: "IMPORTANT" as const,
    state: "OPEN" as const,
    createdOn: "2026-11-06",
    facts: {
      type: "BILL_LATE" as const,
      billId: "b1",
      billName: "Recibo 1",
      dueOn: "2026-11-05",
      expectedCents: 3990,
    },
  };
  const routes = (over: Partial<PanelResponse> = {}) => ({
    "GET /api/panel": panel({ spending, netWorth: worth, ...over } as Partial<PanelResponse>),
    "GET /api/bills": bills,
    "GET /api/alerts": {
      open: [important],
      recent: [],
      importantCount: 1,
      lastRunAt: null,
      allOff: false,
    },
  });

  it("el gasto del mes con sus tres fichas, cada una a su página; sin «cómo va el mes»", async () => {
    const { api } = fakeApi(routes());
    renderWithApi(<Home now={NOW} />, api);
    const gasto = await screen.findByTestId("gasto-mes");
    expect(screen.queryByTestId("como-va")).toBeNull();
    expect(within(gasto).getByRole("heading", { name: "Gasto de noviembre" })).toBeTruthy();
    expect(within(gasto).getByText(`1.768,40${NB}€`)).toBeTruthy();
    expect(within(gasto).getByText(`Lo normal en un mes entero: 1.500${NB}€`)).toBeTruthy();
    expect(screen.getByTestId("ficha-LOANS").getAttribute("href")).toBe(
      "#/mes?categoria=prestamos",
    );
    expect(screen.getByTestId("ficha-LOANS").textContent).toContain("1 de 2 ya han pasado");
    expect(screen.getByTestId("ficha-SUBSCRIPTIONS").getAttribute("href")).toBe(
      "#/movimientos?desde=2026-11-01&hasta=2026-11-30&categoria=suscripciones&tipo=gastos",
    );
    expect(screen.getByTestId("ficha-MONTH").getAttribute("href")).toBe("#/mes");
    expect(screen.getByTestId("ficha-MONTH").textContent).toContain("Lo que más pesa: Comida");
    // Sin avisos importantes no hay franja.
    expect(screen.queryByTestId("franja-aviso")).toBeNull();
  });

  it("la gráfica del año: leyenda, meses sin datos, desglose al pasar y clic al detalle del mes", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi(routes());
    renderWithApi(<Home now={NOW} />, api);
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

  it("los recibos: retrasados y pendientes primero, sin los parados; «Ver todos» a Recibos", async () => {
    const { api } = fakeApi(routes());
    renderWithApi(<Home now={NOW} />, api);
    const tabla = await screen.findByTestId("recibos-inicio");
    await within(tabla).findByRole("table");
    const filas = within(tabla).getAllByRole("row").slice(1);
    expect(filas.map((f) => within(f).getByRole("rowheader").textContent)).toEqual([
      "GGimnasio inventado",
      "SStreaming inventadoSuscripción",
      "LLuz inventada",
    ]);
    expect(filas[0]?.textContent).toContain("Retrasado");
    expect(filas[2]?.textContent).toContain("Pagado");
    expect(within(tabla).getByRole("link", { name: "Ver todos" }).getAttribute("href")).toBe(
      "#/recibos",
    );
    // 023: el nombre de cada recibo es un enlace que lo abre en Recibos; la fila conserva su nombre.
    const enlace = within(tabla).getByRole("link", { name: "Gimnasio inventado" });
    expect(enlace.getAttribute("href")).toMatch(/^#\/recibos\?recibo=.+/);
    expect(filas[0]?.getAttribute("aria-label")).toContain("Gimnasio inventado");
  });

  it("los recibos sin conexión: lo dice y deja reintentar", async () => {
    const { api } = fakeApi({ ...routes(), "GET /api/bills": new Error("sin red") });
    renderWithApi(<Home now={NOW} />, api);
    const tabla = await screen.findByTestId("recibos-inicio");
    expect(await within(tabla).findByText(/No he podido traer los recibos/)).toBeTruthy();
    expect(within(tabla).getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });

  it("sin recibos: una frase en lugar de la tabla", async () => {
    const { api } = fakeApi({ ...routes(), "GET /api/bills": { ...bills, bills: [] } });
    renderWithApi(<Home now={NOW} />, api);
    expect(await screen.findByText(/Aún no hay recibos/)).toBeTruthy();
  });

  it("el patrimonio en tres líneas, que lleva a Patrimonio", async () => {
    const { api } = fakeApi(routes());
    renderWithApi(<Home now={NOW} />, api);
    const pat = await screen.findByRole("link", { name: /^Patrimonio neto/ });
    expect(pat.getAttribute("href")).toBe("#/patrimonio");
    expect(pat.textContent).toContain("Tengo");
    expect(pat.textContent).toContain("Debo");
  });

  it("un aviso importante sale en una franja, y «Ver» abre la hoja de avisos", async () => {
    const user = userEvent.setup();
    const alerts = {
      top: [important],
      openCount: 1,
      importantCount: 1,
      lastRunAt: null,
      allOff: false,
      week: null,
    };
    const { api } = fakeApi(routes({ alerts }));
    renderWithApi(<Home now={NOW} />, api);
    const franja = await screen.findByTestId("franja-aviso");
    expect(franja.textContent).toContain("Recibo 1");
    await user.click(within(franja).getByRole("button", { name: "Ver" }));
    expect(await screen.findByRole("dialog", { name: "Avisos" })).toBeTruthy();
  });

  it("sin gasto en el año: la gráfica lo dice con una frase", async () => {
    const { api } = fakeApi(
      routes({ spending: { ...spending, year: { months, firstMonth: null, series: [] } } }),
    );
    renderWithApi(<Home now={NOW} />, api);
    expect(await screen.findByText(/Aún no hay gastos que enseñar/)).toBeTruthy();
  });
});
