// @vitest-environment jsdom
/** La limpieza de «Por decidir» (encargo 014). Datos inventados. */
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithApi } from "../../testUtils";
import { Abierta, abrirDecision, fakeCola as fakeApi } from "./abierta";

const entry = (id: string, description: string, amountCents: number) => ({
  id,
  type: amountCents > 0 ? "DEPOSIT" : "WITHDRAWAL",
  status: "POSTED",
  occurredAt: "2026-10-03T00:00:00Z",
  effectiveDate: "2026-10-03",
  description,
  accountId: "bbva",
  amountCents,
  counterpartAccountId: "sin-categoria",
  categoryId: null,
  categorySource: null,
  ruleId: null,
  reviewedAt: null,
});

const cats = {
  categories: [
    { id: "comida", name: "Comida", kind: "EXPENSE", color: "#00aa00", archived: false },
    {
      id: "restaurantes",
      name: "Restaurantes",
      kind: "EXPENSE",
      color: "#00aa00",
      archived: false,
      parentId: "comida",
    },
    { id: "compras", name: "Compras", kind: "EXPENSE", color: "#aa0000", archived: false },
  ],
};

const proposal = (id: string, categoryId: string) => ({
  id,
  categoryId,
  confidence: 0.7,
  explanation: "Parece un bar",
  searches: [],
  source: "AI",
});

const group = (
  merchant: string,
  entries: ReturnType<typeof entry>[],
  extra: Record<string, unknown> = {},
) => ({
  merchant,
  count: entries.length,
  totalCents: entries.reduce((n, e) => n + e.amountCents, 0),
  entries,
  ...extra,
});

const base = {
  pending: [],
  transfers: [],
  matches: [],
  notifications: [],
  months: [{ month: "2026-10", count: 6 }],
};

const queue = {
  ...base,
  uncategorized: [
    group("BAR UNO", [entry("b1", "BAR UNO", -1000), entry("b2", "BAR UNO", -1200)], {
      proposal: proposal("p1", "restaurantes"),
    }),
    group("BAR DOS", [entry("b3", "BAR DOS", -800)], { proposal: proposal("p2", "restaurantes") }),
    group("TIENDA", [entry("t1", "TIENDA", -3000)], { proposal: proposal("p3", "compras") }),
    group("RARO UNO", [entry("r1", "RARO UNO", -500)]),
    group("RARO DOS", [entry("r2", "RARO DOS", -700)]),
    group("DE MARTA", [entry("z1", "BIZUM DE MARTA", 1000)], { person: true }),
    group("A LUIS", [entry("z2", "BIZUM A LUIS", -500)], { person: true }),
  ],
  decisions: 7,
};

const batch = { merchants: 2, entries: 3, rulesCreated: 2, rulesUpdated: 0 };

describe("limpieza de «Por decidir»", () => {
  it("agrupa por categoría propuesta con comercios, movimientos y total", async () => {
    const { api } = fakeApi({ "GET /api/review": queue, "GET /api/categories": cats });
    renderWithApi(<Abierta />, api);
    const blocks = await screen.findAllByTestId("cleanup-block");
    const text = (b: HTMLElement) =>
      Array.from(b.querySelectorAll(".decision-abrir > span"), (x) =>
        x.textContent?.replace(/\s/g, " "),
      );
    expect(blocks.map(text)).toEqual([
      ["¿Comida › Restaurantes?", "BAR UNO y BAR DOS · 3 movimientos", "−30,00 €"],
      ["¿Compras?", "TIENDA · 1 movimiento", "−30,00 €"],
    ]);
    expect(screen.getByText("Elegir categoría (2 comercios)")).toBeTruthy();
    expect(screen.getByText("RARO UNO y RARO DOS")).toBeTruthy();
    // Una fila por decisión: los comercios, en su hoja (024).
    expect(screen.queryByTestId("group")).toBeNull();
    const hoja = await abrirDecision(/Restaurantes/);
    expect(within(hoja).getAllByTestId("group")).toHaveLength(2);
  });

  it("«Aceptar» en la fila manda sus comercios de un clic, y nada antes del clic", async () => {
    const { api, calls } = fakeApi({
      "GET /api/review": queue,
      "GET /api/categories": cats,
      "POST /api/review/accept-batch": { ...batch, undo: "u1" },
      "POST /api/undo/u1": { ok: true },
    });
    renderWithApi(<Abierta />, api);
    const [restaurantes] = await screen.findAllByTestId("cleanup-block");
    expect(calls.some((c) => c.key === "POST /api/review/accept-batch")).toBe(false);
    fireEvent.click(
      within(restaurantes as HTMLElement).getByRole("button", {
        name: "Aceptar Comida › Restaurantes para 2 comercios",
      }),
    );
    await screen.findByText(/Apuntados en Comida › Restaurantes: 2 comercios y 3 movimientos/);
    fireEvent.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(calls.some((c) => c.key === "POST /api/undo/u1")).toBe(true));
    expect(calls.find((c) => c.key === "POST /api/review/accept-batch")?.body).toEqual({
      items: [
        { entryId: "b1", categoryId: "restaurantes" },
        { entryId: "b3", categoryId: "restaurantes" },
      ],
    });
  });

  it("«Sin propuesta»: se marcan varios y se les pone categoría a la vez", async () => {
    const { api, calls } = fakeApi({
      "GET /api/review": queue,
      "GET /api/categories": cats,
      "POST /api/review/accept-batch": batch,
    });
    renderWithApi(<Abierta />, api);
    const none = await abrirDecision(/Elegir categoría/);
    const picker = within(none).getByLabelText("Categoría para los marcados (0)");
    expect((picker as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(within(none).getByLabelText("Marcar RARO UNO"));
    fireEvent.click(within(none).getByLabelText("Marcar RARO DOS"));
    const input = within(none).getByLabelText("Categoría para los marcados (2)");
    fireEvent.change(input, { target: { value: "compras" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/review/accept-batch")?.body).toEqual({
        items: [
          { entryId: "r1", categoryId: "compras" },
          { entryId: "r2", categoryId: "compras" },
        ],
      }),
    );
  });

  it("un Bizum recibido se ata a su gasto en dos clics", async () => {
    const { api, calls } = fakeApi({
      "GET /api/review": queue,
      "GET /api/categories": cats,
      "GET /api/entries/z1/reimbursement-candidates": {
        remainingCents: 1000,
        candidates: [
          {
            entry: { ...entry("g1", "CENA INVENTADA", -4000), categoryId: "restaurantes" },
            share: "QUARTER",
            remainingCents: 4000,
          },
        ],
      },
      "POST /api/reimbursements": {
        id: "r1",
        incomeEntryId: "z1",
        expenseEntryId: "g1",
        cents: 1000,
      },
    });
    renderWithApi(<Abierta />, api);
    await abrirDecision(/Bizum/);
    const received = await screen.findByTestId("person-received");
    fireEvent.click(within(received).getByRole("button", { name: "Es la devolución de un gasto" }));
    expect(await within(received).findByText(/es un cuarto/)).toBeTruthy();
    fireEvent.click(within(received).getByRole("button", { name: "Atar" }));
    await screen.findByText(/Atado a «CENA INVENTADA»/);
    expect(calls.find((c) => c.key === "POST /api/reimbursements")?.body).toEqual({
      incomeEntryId: "z1",
      expenseEntryId: "g1",
    });
  });

  it("un Bizum enviado se categoriza sin regla", async () => {
    const { api, calls } = fakeApi({
      "GET /api/review": queue,
      "GET /api/categories": cats,
      "POST /api/review/z2/correct": {
        entry: entry("z2", "BIZUM A LUIS", -500),
        rule: null,
        ruleCreated: false,
        appliedCount: 0,
      },
    });
    renderWithApi(<Abierta />, api);
    await abrirDecision(/Bizum/);
    const sent = await screen.findByTestId("person-sent");
    const input = within(sent).getByLabelText("Categoría para BIZUM A LUIS");
    fireEvent.change(input, { target: { value: "compras" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await screen.findByText(/solo este \(sin regla\)/);
    expect(calls.find((c) => c.key === "POST /api/review/z2/correct")?.body).toEqual({
      categoryId: "compras",
      createRule: false,
    });
  });

  it("transferencias: «Confirmar las exactas» solo cuenta las de como mucho un día hábil", async () => {
    const transfer = (id: string, days: number) => ({
      id,
      status: "PROPOSED",
      amountCents: 10000,
      businessDaysApart: days,
      outgoing: entry(`${id}o`, "TRASPASO", -10000),
      incoming: { ...entry(`${id}i`, "TRASPASO", 10000), accountId: "ahorro" },
      createdAt: "2026-10-03T00:00:00.000Z",
      decidedAt: null,
    });
    const { api, calls } = fakeApi({
      "GET /api/review": {
        ...base,
        uncategorized: [],
        transfers: [transfer("t1", 0), transfer("t2", 1), transfer("t3", 3)],
      },
      "GET /api/categories": cats,
      "POST /api/review/transfers/confirm-exact": { confirmed: 2 },
    });
    renderWithApi(<Abierta />, api);
    await abrirDecision();
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar las 2 exactas" }));
    await screen.findByText("Confirmadas las 2 transferencias que casaban exactas.");
    expect(calls.some((c) => c.key === "POST /api/review/transfers/confirm-exact")).toBe(true);
  });

  it("la IA mirando comercios lo dice", async () => {
    const { api } = fakeApi({
      "GET /api/review": { ...queue, aiWaiting: 12 },
      "GET /api/categories": cats,
    });
    renderWithApi(<Abierta />, api);
    expect((await screen.findByTestId("ai-waiting")).textContent).toMatch(/12 comercios/);
  });
});
