// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { currentMonth } from "../format";
import { renderWithApi } from "../testUtils";
import { Abierta, fakeCola as fakeApi } from "./review/abierta";

const entry = (id: string, description: string, amountCents: number) => ({
  id,
  type: "WITHDRAWAL",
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
    { id: "super", name: "Supermercado", kind: "EXPENSE", color: "#00aa00", archived: false },
    { id: "ocio", name: "Ocio", kind: "EXPENSE", color: "#aa0000", archived: false },
  ],
};

const full = {
  uncategorized: [
    {
      merchant: "MERCADONA",
      count: 2,
      totalCents: -12345,
      entries: [entry("e1", "COMPRA MERCADONA", -5000), entry("e2", "COMPRA MERCADONA", -7345)],
    },
  ],
  pending: [],
  transfers: [],
  matches: [],
  notifications: [],
  months: [{ month: "2026-10", count: 2 }],
};

const empty = {
  uncategorized: [],
  pending: [],
  transfers: [],
  matches: [],
  notifications: [],
  months: [],
};

describe("Cola de revisión", () => {
  it("los pendientes firman el importe: «+» y jade al entrar, «−» al salir (012)", async () => {
    const { api } = fakeApi({
      "GET /api/review": {
        ...empty,
        pending: [entry("p1", "DEVOLUCION", 1250), entry("p2", "PAGO", -1250)],
      },
      "GET /api/categories": cats,
    });
    renderWithApi(<Abierta />, api);
    const entra = await screen.findByText("+12,50 €");
    expect(entra.className).toBe("money entra");
    expect(screen.getByText("−12,50 €").className).toBe("money");
  });

  it("escribir y Enter corrige el grupo entero", async () => {
    let state: unknown = full;
    const { api, calls } = fakeApi({
      "GET /api/review": () => state,
      "GET /api/categories": cats,
      "POST /api/review/e1/correct": () => {
        state = empty;
        return {
          entry: entry("e1", "x", 0),
          rule: { id: "r1" },
          ruleCreated: true,
          appliedCount: 1,
        };
      },
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("MERCADONA");
    expect(screen.getByText(/2 movimientos/)).toBeTruthy();
    expect(screen.getByText("−123,45 €")).toBeTruthy();
    const input = screen.getByLabelText("Categoría para MERCADONA");
    fireEvent.change(input, { target: { value: "súper" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.queryByRole("region", { name: "Por decidir" })).toBeNull());
    expect(calls.find((c) => c.key === "POST /api/review/e1/correct")?.body).toEqual({
      categoryId: "super",
      applyToGroup: true,
    });
    expect(screen.getByText(/Regla creada; 1 movimientos más/)).toBeTruthy();
  });

  it("tras elegir categoría, «Deshacer» la quita y el grupo vuelve a la cola (023)", async () => {
    let state: unknown = full;
    const { api, calls } = fakeApi({
      "GET /api/review": () => state,
      "GET /api/categories": cats,
      "POST /api/review/e1/correct": () => {
        state = empty;
        return {
          entry: entry("e1", "x", 0),
          rule: { id: "r1" },
          ruleCreated: true,
          appliedCount: 1,
          undo: "u1",
        };
      },
      "POST /api/undo/u1": () => {
        state = full;
        return { ok: true };
      },
    });
    renderWithApi(<Abierta />, api);
    const input = await screen.findByLabelText("Categoría para MERCADONA");
    fireEvent.change(input, { target: { value: "súper" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "Deshacer" }));
    await screen.findByText("Deshecho: vuelve a «Por decidir».");
    expect(await screen.findByText("MERCADONA")).toBeTruthy();
    expect(calls.filter((c) => c.key === "POST /api/undo/u1")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Deshacer" })).toBeNull();
  });

  it("avisa si ninguna categoría coincide", async () => {
    const { api } = fakeApi({ "GET /api/review": full, "GET /api/categories": cats });
    renderWithApi(<Abierta />, api);
    await screen.findByText("MERCADONA");
    fireEvent.change(screen.getByLabelText("Categoría para MERCADONA"), {
      target: { value: "zzz" },
    });
    expect(screen.getByText("Ninguna categoría coincide")).toBeTruthy();
  });

  it("sin nada que decidir, la zona no ocupa sitio (023)", async () => {
    const { api, calls } = fakeApi({
      "GET /api/review": empty,
      "GET /api/categories": cats,
    });
    renderWithApi(<Abierta />, api);
    await waitFor(() => expect(calls.some((c) => c.key === "GET /api/review")).toBe(true));
    await act(async () => undefined);
    expect(screen.queryByRole("region", { name: "Por decidir" })).toBeNull();
  });

  it("confirma y rechaza transferencias propuestas", async () => {
    const t = {
      id: "t1",
      status: "PROPOSED",
      amountCents: 50000,
      businessDaysApart: 1,
      outgoing: entry("o", "A ahorro", -50000),
      incoming: entry("i", "De personal", 50000),
      createdAt: "2026-10-03T00:00:00Z",
      decidedAt: null,
    };
    const { api, calls } = fakeApi({
      "GET /api/review": { ...empty, transfers: [t], months: [{ month: "2026-10", count: 2 }] },
      "GET /api/categories": cats,
      "POST /api/review/transfers/t1/confirm": { transfer: t },
      "POST /api/review/transfers/t1/reject": { transfer: t },
    });
    renderWithApi(<Abierta />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Es una transferencia" }));
    await waitFor(() => expect(calls.some((c) => c.key.endsWith("/t1/confirm"))).toBe(true));
    fireEvent.click(await screen.findByRole("button", { name: "No lo es" }));
    await waitFor(() => expect(calls.some((c) => c.key.endsWith("/t1/reject"))).toBe(true));
  });

  it("enseña el error del servidor", async () => {
    const { api } = fakeApi({
      "GET /api/review": full,
      "GET /api/categories": cats,
      "POST /api/review/e1/correct": new Error("Ya estaba procesado"),
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("MERCADONA");
    const input = screen.getByLabelText("Categoría para MERCADONA");
    fireEvent.change(input, { target: { value: "ocio" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect((await screen.findByRole("alert")).textContent).toContain("Ya estaba procesado");
  });

  describe("filtro por mes", () => {
    const dated = (id: string, date: string, description: string, amountCents: number) => ({
      ...entry(id, description, amountCents),
      effectiveDate: date,
    });
    const months = [
      { month: "2026-10", count: 3 },
      { month: "2026-09", count: 1 },
    ];
    const group = (id: string, date: string, month: string) => ({
      merchant: "MERCADONA",
      count: 1,
      totalCents: -1000,
      entries: [dated(id, date, "COMPRA MERCADONA", -1000)],
      month,
    });
    /** Cola que responde según el mes pedido, como el servidor. */
    const server =
      (corrected: string[] = []) =>
      (query: unknown) => {
        const month = (query as { month?: string } | undefined)?.month;
        const groups = [group("o1", "2026-10-02", "2026-10"), group("s1", "2026-09-30", "2026-09")]
          .filter((g) => !corrected.includes(g.entries[0]?.id ?? ""))
          .filter((g) => !month || g.month === month)
          .map(({ month: _m, ...g }) => g);
        return { ...empty, uncategorized: groups, months };
      };

    it("ofrece «Todos» con el total y un mes por opción con sus pendientes", async () => {
      const { api, calls } = fakeApi({ "GET /api/review": server(), "GET /api/categories": cats });
      renderWithApi(<Abierta />, api);
      const select = (await screen.findByLabelText("Mes")) as HTMLSelectElement;
      expect(select.value).toBe("");
      expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
        ["", "Todos (2)"],
        ["2026-10", "octubre de 2026 (3)"],
        ["2026-09", "septiembre de 2026 (1)"],
      ]);
      expect(await screen.findAllByTestId("group")).toHaveLength(2);
      expect(calls.filter((c) => c.key === "GET /api/review")[0]?.body).toEqual({ month: "" });
    });

    it("elegir un mes vuelve a pedir la cola con ese mes", async () => {
      const { api, calls } = fakeApi({ "GET /api/review": server(), "GET /api/categories": cats });
      renderWithApi(<Abierta />, api);
      fireEvent.change(await screen.findByLabelText("Mes"), { target: { value: "2026-09" } });
      await waitFor(() => expect(screen.getAllByTestId("group")).toHaveLength(1));
      expect(screen.getByText(/30\/09\/2026/)).toBeTruthy();
      expect(calls.filter((c) => c.key === "GET /api/review").at(-1)?.body).toEqual({
        month: "2026-09",
      });
      // Los contadores no cambian al filtrar.
      expect((screen.getByLabelText("Mes") as HTMLSelectElement).options).toHaveLength(3);
    });

    it("corregir un grupo mantiene el mes elegido", async () => {
      const corrected: string[] = [];
      const { api, calls } = fakeApi({
        "GET /api/review": (q: unknown) => server(corrected)(q),
        "GET /api/categories": cats,
        "POST /api/review/s1/correct": () => {
          corrected.push("s1");
          return { entry: entry("s1", "x", 0), rule: null, ruleCreated: false, appliedCount: 0 };
        },
      });
      renderWithApi(<Abierta />, api);
      fireEvent.change(await screen.findByLabelText("Mes"), { target: { value: "2026-09" } });
      await waitFor(() => expect(screen.getAllByTestId("group")).toHaveLength(1));
      const input = screen.getByLabelText("Categoría para MERCADONA");
      fireEvent.change(input, { target: { value: "ocio" } });
      fireEvent.keyDown(input, { key: "Enter" });
      await screen.findByText(/No queda nada por decidir en septiembre de 2026/);
      expect((screen.getByLabelText("Mes") as HTMLSelectElement).value).toBe("2026-09");
      expect(calls.filter((c) => c.key === "GET /api/review").at(-1)?.body).toEqual({
        month: "2026-09",
      });
      expect(screen.getByText(/Queda en otros meses/)).toBeTruthy();
    });

    it("el mes elegido sigue en el selector con (0) cuando ya no tiene pendientes", async () => {
      const { api } = fakeApi({
        "GET /api/review": (q: unknown) =>
          (q as { month?: string }).month
            ? { ...empty, months: [{ month: "2026-10", count: 3 }], total: 3 }
            : server()(q),
        "GET /api/categories": cats,
      });
      renderWithApi(<Abierta />, api);
      fireEvent.change(await screen.findByLabelText("Mes"), { target: { value: "2026-09" } });
      await screen.findByText(/No queda nada por decidir en septiembre de 2026/);
      const select = screen.getByLabelText("Mes") as HTMLSelectElement;
      expect(select.value).toBe("2026-09");
      expect([...select.options].map((o) => o.textContent)).toContain("septiembre de 2026 (0)");
    });

    it("el número cuenta todo lo que queda por decidir, también con un mes elegido (014, 023)", async () => {
      // El número es el de toda la cola, el mismo del menú: elegir un mes no lo cambia (023).
      const { api } = fakeApi({
        "GET /api/review": (q: unknown) =>
          (q as { month?: string }).month
            ? { ...empty, months: [{ month: "2026-10", count: 3 }], decisions: 3, total: 5 }
            : {
                ...empty,
                months: [
                  { month: "2026-10", count: 3 },
                  { month: "2026-09", count: 4 },
                ],
                decisions: 5,
                total: 5,
              },
        "GET /api/categories": cats,
      });
      renderWithApi(<Abierta />, api);
      expect((await screen.findByTestId("review-count")).textContent).toBe("5");
      fireEvent.change(screen.getByLabelText("Mes"), { target: { value: "2026-10" } });
      await screen.findByText(/No queda nada por decidir en octubre de 2026/);
      expect(screen.getByTestId("review-count").textContent).toBe("5");
    });

    it("si falla la carga de un mes, el selector sigue y permite volver a «Todos»", async () => {
      const { api } = fakeApi({
        "GET /api/review": (q: unknown) =>
          (q as { month?: string }).month ? new Error("Sin conexión") : server()(q),
        "GET /api/categories": cats,
      });
      renderWithApi(<Abierta />, api);
      fireEvent.change(await screen.findByLabelText("Mes"), { target: { value: "2026-09" } });
      expect((await screen.findByRole("alert")).textContent).toContain("Sin conexión");
      fireEvent.change(screen.getByLabelText("Mes"), { target: { value: "" } });
      await waitFor(() => expect(screen.getAllByTestId("group")).toHaveLength(2));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("mientras llega el mes nuevo no se enseña el aviso ni la lista del anterior", async () => {
      let release: (v: unknown) => void = () => {};
      const slow = new Promise((resolve) => {
        release = resolve;
      });
      const { api } = fakeApi({
        "GET /api/review": (q: unknown) =>
          (q as { month?: string }).month === "2026-10" ? slow : { ...empty, months, total: 1 },
        "GET /api/categories": cats,
      });
      renderWithApi(<Abierta />, api);
      fireEvent.change(await screen.findByLabelText("Mes"), { target: { value: "2026-10" } });
      await screen.findByText("Cargando los datos");
      expect(screen.queryByText(/No queda nada por decidir/)).toBeNull();
      release({ ...server()({ month: "2026-10" }), total: 2 });
      await waitFor(() => expect(screen.getAllByTestId("group")).toHaveLength(1));
    });
  });
});

describe("cola de revisión: fase 3", () => {
  const draft = {
    ...entry("d1", "El Corte Inglés", -995),
    status: "PENDING_REVIEW",
    origin: "NOTIFICATION",
  };
  const bank = { ...entry("b1", "TIENDA CENTRO 0231", -995), origin: "FILE" };
  const match = {
    id: "m1",
    status: "PROPOSED",
    draft,
    bank,
    daysApart: -2,
    similarity: 0.1,
    explanation: "¿Es el mismo pago? Mismo importe, comercio distinto.",
    createdAt: "2026-11-04T10:00:00Z",
  };
  const notification = {
    eventId: "ev1",
    reason: "UNKNOWN_FORMAT",
    packageName: "com.bbva.bbvacontigo",
    postedAt: "2026-11-02T10:50:43.589Z",
    rawText: "Posible saldo insuficiente",
    explanation: "No reconozco este formato.",
  };
  const queue = (extra: object) => ({
    ...empty,
    ...extra,
    months: [{ month: "2026-11", count: 2 }],
  });

  it("enseña la pareja con las dos caras y la confirma", async () => {
    let state: unknown = queue({ matches: [match] });
    const { api, calls } = fakeApi({
      "GET /api/review": () => state,
      "GET /api/categories": cats,
      "GET /api/ingest/status": { devices: [], hiddenContentLast30Days: 0 },
      "POST /api/review/matches/m1/confirm": () => {
        state = empty;
        return { entry: { ...bank, status: "RECONCILED" } };
      },
    });
    renderWithApi(<Abierta />, api);
    const card = await screen.findByTestId("match");
    expect(card.textContent).toContain("El Corte Inglés");
    expect(card.textContent).toContain("TIENDA CENTRO 0231");
    expect(card.textContent).toContain("¿Es el mismo pago?");
    fireEvent.click(screen.getByRole("button", { name: "Sí, es el mismo" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Por decidir" })).toBeNull());
    expect(calls.some((c) => c.key === "POST /api/review/matches/m1/confirm")).toBe(true);
  });

  it("rechaza una pareja", async () => {
    const { api, calls } = fakeApi({
      "GET /api/review": queue({ matches: [match] }),
      "GET /api/categories": cats,
      "GET /api/ingest/status": { devices: [], hiddenContentLast30Days: 0 },
      "POST /api/review/matches/m1/reject": { entry: { ...draft, status: "DRAFT" } },
    });
    renderWithApi(<Abierta />, api);
    fireEvent.click(await screen.findByRole("button", { name: "No, son distintos" }));
    await waitFor(() =>
      expect(calls.some((c) => c.key === "POST /api/review/matches/m1/reject")).toBe(true),
    );
  });

  it("enseña el texto original de la notificación en espera y permite ignorarla", async () => {
    const { api, calls } = fakeApi({
      "GET /api/review": queue({ notifications: [notification] }),
      "GET /api/categories": cats,
      "GET /api/ingest/status": { devices: [], hiddenContentLast30Days: 0 },
      "POST /api/review/notifications/ev1/ignore": { ok: true },
    });
    renderWithApi(<Abierta />, api);
    const card = await screen.findByTestId("notification");
    expect(card.textContent).toContain("Posible saldo insuficiente");
    expect(card.textContent).toContain("Formato que aún no conozco");
    fireEvent.click(screen.getByRole("button", { name: "Ignorar" }));
    await waitFor(() =>
      expect(calls.some((c) => c.key === "POST /api/review/notifications/ev1/ignore")).toBe(true),
    );
  });

  it("avisa si Android ocultó contenido; sin ocultos, no sale", async () => {
    const hidden = fakeApi({
      "GET /api/review": { ...empty, total: 1 },
      "GET /api/categories": cats,
      "GET /api/ingest/status": { devices: [], hiddenContentLast30Days: 2 },
    });
    renderWithApi(<Abierta />, hidden.api);
    expect((await screen.findByTestId("hidden-content")).textContent).toContain("2 notificaciones");
  });

  it("sin notificaciones ocultas no hay aviso", async () => {
    const none = fakeApi({
      "GET /api/review": full,
      "GET /api/categories": cats,
      "GET /api/ingest/status": { devices: [], hiddenContentLast30Days: 0 },
    });
    renderWithApi(<Abierta />, none.api);
    await screen.findByText("MERCADONA");
    expect(screen.queryByTestId("hidden-content")).toBeNull();
  });
});

describe("cola de revisión: encargo 001 (IA)", () => {
  const tree = {
    categories: [
      { id: "casa", name: "Casa", kind: "EXPENSE", color: "#6d4c41", archived: false },
      {
        id: "suministros",
        name: "Suministros",
        kind: "EXPENSE",
        color: "#fdd835",
        archived: false,
        parentId: "casa",
      },
    ],
  };
  const withProposal = (
    proposal: Record<string, unknown>,
    extra: Record<string, unknown> = {},
  ) => ({
    ...full,
    ...extra,
    uncategorized: [{ ...full.uncategorized[0], proposal }],
  });

  it("enseña la propuesta de la IA con «Grupo › Detalle», la confianza, la explicación y lo que buscó", async () => {
    const { api } = fakeApi({
      "GET /api/review": withProposal({
        id: "cp_1",
        categoryId: "suministros",
        confidence: 0.62,
        explanation: "Parece una compañía de luz.",
        searches: ["ELECTRICA INVENTADA"],
        source: "AI",
      }),
      "GET /api/categories": tree,
    });
    renderWithApi(<Abierta />, api);
    const note = await screen.findByTestId("proposal");
    await waitFor(() => expect(note.textContent).toContain("Casa › Suministros"));
    expect(note.textContent).toContain("Creo que es Casa › Suministros (62 % de seguridad)");
    expect(note.textContent).toContain("Parece una compañía de luz.");
    expect(note.textContent).toContain("Buscó en internet: ELECTRICA INVENTADA");
    expect(screen.queryByTestId("ai-budget")).toBeNull();
  });

  it("sin categoría propuesta ni búsquedas lo dice así", async () => {
    const { api } = fakeApi({
      "GET /api/review": withProposal({
        id: "cp_1",
        categoryId: null,
        confidence: 0.3,
        explanation: "No sé qué es.",
        searches: [],
        source: "AI",
      }),
      "GET /api/categories": tree,
    });
    renderWithApi(<Abierta />, api);
    const note = await screen.findByTestId("proposal");
    expect(note.textContent).toBe("No sé qué categoría es (30 % de seguridad): No sé qué es.");
  });

  it("una categoría que la web aún no conoce se enseña por su id; sin confianza, sin porcentaje", async () => {
    const { api } = fakeApi({
      "GET /api/review": withProposal({
        id: "cp_1",
        categoryId: "nueva",
        confidence: null,
        explanation: "",
        searches: [],
        source: "MCP",
      }),
      "GET /api/categories": tree,
    });
    renderWithApi(<Abierta />, api);
    const note = await screen.findByTestId("proposal");
    expect(note.textContent).toBe("Claude propone nueva");
  });

  it("«Aceptar» manda la propuesta y recarga la cola y la línea del %", async () => {
    let state: unknown = withProposal({
      id: "cp_7",
      categoryId: "suministros",
      confidence: 0.7,
      explanation: "Luz.",
      searches: [],
      source: "AI",
    });
    let rate = [{ month: "2026-10", total: 40, inReview: 5, rateBp: 1250 }];
    const { api, calls } = fakeApi({
      "GET /api/review": () => state,
      "GET /api/categories": tree,
      "GET /api/stats/review-rate": () => rate,
      "POST /api/review/proposals/cp_7/accept": () => {
        // Queda algo de otro mes: sin nada, la zona entera se va.
        state = { ...empty, months: [], total: 1 };
        rate = [{ month: "2026-10", total: 40, inReview: 6, rateBp: 1500 }];
        return {
          entry: entry("e1", "x", 0),
          rule: { id: "r1" },
          ruleCreated: true,
          appliedCount: 1,
        };
      },
    });
    renderWithApi(<Abierta />, api);
    const accept = await screen.findByRole("button", { name: "Aceptar" });
    fireEvent.change(screen.getByLabelText("Mes"), { target: { value: "2026-10" } });
    expect((await screen.findByTestId("review-rate")).textContent).toBe(
      "Octubre de 2026: el 13 % necesitó tu ayuda",
    );
    fireEvent.click(await screen.findByRole("button", { name: "Aceptar" }));
    await screen.findByText(
      /Apuntado en Suministros: «MERCADONA»\. Regla creada; 1 movimientos más/,
    );
    expect(calls.some((c) => c.key === "POST /api/review/proposals/cp_7/accept")).toBe(true);
    await waitFor(() =>
      expect(screen.getByTestId("review-rate").textContent).toBe(
        "Octubre de 2026: el 15 % necesitó tu ayuda",
      ),
    );
    expect(accept).toBeTruthy();
  });

  it("sin categoría propuesta no hay «Aceptar»", async () => {
    const { api } = fakeApi({
      "GET /api/review": withProposal({
        id: "cp_1",
        categoryId: null,
        confidence: 0.3,
        explanation: "No sé qué es.",
        searches: [],
        source: "AI",
      }),
      "GET /api/categories": tree,
    });
    renderWithApi(<Abierta />, api);
    await screen.findByTestId("proposal");
    expect(screen.queryByRole("button", { name: "Aceptar" })).toBeNull();
  });

  it("la línea del % es la del mes elegido o, con «Todos», la del mes actual; sin datos, no sale", async () => {
    const current = currentMonth();
    const { api, calls } = fakeApi({
      "GET /api/review": full,
      "GET /api/categories": cats,
      "GET /api/stats/review-rate": [
        { month: "2026-10", total: 0, inReview: 0, rateBp: 0 },
        { month: current, total: 3, inReview: 1, rateBp: 3333 },
      ],
    });
    renderWithApi(<Abierta />, api);
    const line = await screen.findByTestId("review-rate");
    expect(line.textContent).toMatch(/^[A-Z][a-z]+ de \d{4}: el 33 % necesitó tu ayuda$/);
    expect(calls.find((c) => c.key === "GET /api/stats/review-rate")?.body).toEqual({
      months: "12",
    });
    fireEvent.change(screen.getByLabelText("Mes"), { target: { value: "2026-10" } });
    await waitFor(() =>
      expect(screen.getByTestId("review-rate").textContent).toBe(
        "Octubre de 2026: sin movimientos del banco",
      ),
    );

    // Si la estadística falla o no trae el mes, no se enseña nada (ni error).
    const broken = fakeApi({ "GET /api/review": full, "GET /api/categories": cats });
    const { container } = renderWithApi(<Abierta />, broken.api);
    await waitFor(() => expect(container.querySelectorAll("[data-testid=group]")).toHaveLength(1));
    expect(container.querySelector("[data-testid=review-rate]")).toBeNull();
    expect(container.querySelector("[role=alert]")).toBeNull();
  });

  it("avisa del tope de gasto de la IA", async () => {
    const { api } = fakeApi({
      "GET /api/review": { ...full, aiBudgetReached: true },
      "GET /api/categories": cats,
    });
    renderWithApi(<Abierta />, api);
    expect((await screen.findByTestId("ai-budget")).textContent).toMatch(/tope de gasto de la IA/);
  });
});

describe("cola de revisión: propuestas de Claude (encargo 001, P3)", () => {
  const tree = {
    categories: [
      { id: "comida", name: "Comida", kind: "EXPENSE", color: "#66bb6a", archived: false },
      {
        id: "super",
        name: "Supermercado",
        kind: "EXPENSE",
        color: "#00aa00",
        archived: false,
        parentId: "comida",
      },
      { id: "ocio", name: "Ocio", kind: "EXPENSE", color: "#aa0000", archived: false },
    ],
  };
  const proposals = {
    entries: [
      {
        id: "cp_1",
        kind: "CATEGORY",
        categoryId: "super",
        reason: "Mercadona es un supermercado.",
        status: "PENDING",
        createdAt: "2026-11-02T09:00:00.000Z",
        entry: { ...entry("e1", "COMPRA MERCADONA", -5000), categoryId: "ocio" },
      },
      {
        id: "cp_2",
        kind: "FLAG",
        categoryId: null,
        reason: "El importe es el doble de lo normal.",
        status: "PENDING",
        createdAt: "2026-11-02T09:00:00.000Z",
        entry: entry("e2", "LIBRERIA INVENTADA", -8000),
      },
    ],
    rules: [
      {
        id: "rp_1",
        match: { field: "description", operator: "CONTAINS", value: "MERCADONA" },
        categoryId: "super",
        reason: "Siempre es súper.",
        status: "PENDING",
        createdAt: "2026-11-02T09:00:00.000Z",
      },
    ],
  };

  it("enseña cada propuesta con «Grupo › Detalle», el movimiento y el motivo", async () => {
    const { api } = fakeApi({
      "GET /api/review": { ...empty, total: 1 },
      "GET /api/categories": tree,
      "GET /api/proposals": proposals,
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("Propuestas de Claude (3)");
    const [category, flag] = await screen.findAllByTestId("claude-proposal");
    await waitFor(() =>
      expect(category?.textContent).toContain("Claude propone Comida › Supermercado"),
    );
    expect(category?.textContent).toContain("COMPRA MERCADONA");
    expect(category?.textContent).toContain("(ahora: Ocio)");
    expect(category?.textContent).toContain("Mercadona es un supermercado.");
    expect(flag?.textContent).toContain("Claude pide revisarlo");
    expect(flag?.textContent).toContain("El importe es el doble de lo normal.");
    // Una petición de revisión no se acepta: solo se descarta.
    expect(flag?.querySelectorAll("button")).toHaveLength(1);
    const rule = screen.getByTestId("claude-rule");
    expect(rule.textContent).toContain(
      "Claude propone una regla: si el concepto contiene «MERCADONA» → Comida › Supermercado",
    );
  });

  it("«Aceptar» y «Descartar» llaman a su ruta y recargan la lista", async () => {
    let state: typeof proposals = proposals;
    const { api, calls } = fakeApi({
      "GET /api/review": { ...empty, total: 1 },
      "GET /api/categories": tree,
      "GET /api/proposals": () => state,
      "POST /api/proposals/category/cp_1/accept": () => {
        state = { ...state, entries: state.entries.filter((p) => p.id !== "cp_1") };
        return { entry: entry("e1", "x", 0), rule: null, ruleCreated: false, appliedCount: 0 };
      },
      "POST /api/proposals/category/cp_2/reject": () => {
        state = { ...state, entries: [] };
        return { proposal: proposals.entries[1] };
      },
      "POST /api/proposals/rule/rp_1/accept": () => {
        state = { ...state, rules: [] };
        return { rule: {}, proposal: proposals.rules[0] };
      },
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("Propuestas de Claude (3)");
    const [first] = await screen.findAllByTestId("claude-proposal");
    fireEvent.click(within(first as HTMLElement).getByRole("button", { name: "Aceptar" }));
    await screen.findByText(/Hecho: «COMPRA MERCADONA» → Comida › Supermercado/);
    await screen.findByText("Propuestas de Claude (2)");
    fireEvent.click(
      within(screen.getByTestId("claude-proposal")).getByRole("button", { name: "Descartar" }),
    );
    await screen.findByText("Propuesta descartada: no ha cambiado nada.");
    await screen.findByText("Propuestas de Claude (1)");
    fireEvent.click(
      within(screen.getByTestId("claude-rule")).getByRole("button", { name: "Aceptar" }),
    );
    await screen.findByText(/Regla creada: «MERCADONA» → Comida › Supermercado/);
    await waitFor(() => expect(screen.queryByText(/Propuestas de Claude/)).toBeNull());
    expect(calls.filter((c) => c.key.startsWith("POST")).map((c) => c.key)).toEqual([
      "POST /api/proposals/category/cp_1/accept",
      "POST /api/proposals/category/cp_2/reject",
      "POST /api/proposals/rule/rp_1/accept",
    ]);
  });

  it("sin propuestas, o si la lista no llega, la sección no sale", async () => {
    const { api } = fakeApi({
      "GET /api/review": { ...empty, total: 1 },
      "GET /api/categories": tree,
      "GET /api/proposals": { entries: [], rules: [] },
    });
    renderWithApi(<Abierta />, api);
    await screen.findByRole("region", { name: "Por decidir" });
    expect(screen.queryByText(/Propuestas de Claude/)).toBeNull();
    const failing = fakeApi({
      "GET /api/review": { ...empty, total: 1 },
      "GET /api/categories": tree,
    });
    renderWithApi(<Abierta />, failing.api);
    await waitFor(() =>
      expect(failing.calls.some((c) => c.key === "GET /api/proposals")).toBe(true),
    );
    expect(screen.queryByText(/Propuestas de Claude/)).toBeNull();
  });
  it("compras del fondo con categoría a mano: «Pasar a aportación» y «Dejar como está» (se pueden usar con el teclado)", async () => {
    const item = (id: string) => ({
      id,
      kind: "RECLASSIFY",
      entry: { ...entry(`e_${id}`, "FIDELITY MSCI WORLD INDEX P AC", -4999), categoryId: "ocio" },
      dueDate: null,
      amountCents: 4999,
      explanation: "Esta compra del fondo la pusiste en «Ocio». ¿La paso a aportación al fondo?",
    });
    let state: unknown = {
      ...empty,
      fund: [item("fr_1"), item("fr_2")],
      months: [{ month: "2026-10", count: 2 }],
    };
    const { api, calls } = fakeApi({
      "GET /api/review": () => state,
      "GET /api/categories": cats,
      "POST /api/review/fund/fr_1/accept": () => {
        state = { ...(state as object), fund: [item("fr_2")] };
        return { entry: entry("e_fr_1", "x", 0) };
      },
      "POST /api/review/fund/fr_2/reject": () => {
        state = { ...empty, months: [] };
        return { entry: entry("e_fr_2", "x", 0) };
      },
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("Compras del fondo (2)");
    expect(screen.getAllByText(/La pusiste en|la pusiste en «Ocio»/i).length).toBeGreaterThan(0);
    const first = screen.getAllByTestId("fund-item")[0] as HTMLElement;
    const accept = within(first).getByRole("button", { name: "Pasar a aportación" });
    accept.focus();
    expect(document.activeElement).toBe(accept);
    fireEvent.click(accept);
    await screen.findByText("Pasada a aportación al fondo.");
    await screen.findByText("Compras del fondo (1)");
    fireEvent.click(screen.getByRole("button", { name: "Dejar como está" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Por decidir" })).toBeNull());
    expect(calls.some((c) => c.key === "POST /api/review/fund/fr_1/accept")).toBe(true);
    expect(calls.some((c) => c.key === "POST /api/review/fund/fr_2/reject")).toBe(true);
  });
  it("aportación prevista que no llegó al extracto: sale con su frase y «De acuerdo, no la hubo» la archiva (con el teclado)", async () => {
    const missed = {
      id: "pb_1",
      kind: "MISSED_BUY",
      entry: null,
      dueDate: "2026-11-09",
      amountCents: 5000,
      explanation:
        "La aportación prevista del 9 nov no está en el extracto de MyInvestor: ¿se pausó o faltó saldo?",
    };
    let state: unknown = { ...empty, fund: [missed], months: [{ month: "2026-11", count: 1 }] };
    const { api, calls } = fakeApi({
      "GET /api/review": () => state,
      "GET /api/categories": cats,
      "POST /api/review/fund/pb_1/accept": () => {
        state = { ...empty, months: [] };
        return { ok: true };
      },
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("Compras del fondo (1)");
    const item = screen.getByTestId("fund-item");
    expect(item.textContent).toContain("Aportación prevista · 09/11/2026");
    expect(item.textContent).toContain("no está en el extracto de MyInvestor");
    expect(within(item).queryByRole("button", { name: "Pasar a aportación" })).toBeNull();
    const accept = within(item).getByRole("button", { name: "De acuerdo, no la hubo" });
    accept.focus();
    expect(document.activeElement).toBe(accept);
    fireEvent.click(accept);
    await screen.findByText("De acuerdo: aportación archivada.");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Por decidir" })).toBeNull());
    expect(calls.some((c) => c.key === "POST /api/review/fund/pb_1/accept")).toBe(true);
  });
});

describe("Review: pagos de préstamo (encargo 006, P3)", () => {
  const unmatched = {
    id: "lr_1",
    loanId: "hipoteca",
    loanName: "Hipoteca de prueba",
    kind: "UNMATCHED",
    entry: entry("e_x", "PRESTAMO 0001 EXTRA", -60_000),
    dueOn: "2026-01-30",
    expectedCents: 51_577,
    explanation:
      "La cuota de «Hipoteca de prueba» fue 600,00 € y se esperaba 515,77 €. Parece un pago extra: ¿es amortización?",
  };
  const missed = {
    id: "lr_2",
    loanId: "hipoteca",
    loanName: "Hipoteca de prueba",
    kind: "MISSED",
    entry: null,
    dueOn: "2026-02-27",
    expectedCents: 51_577,
    explanation: "La cuota de «Hipoteca de prueba» del 27 feb no ha llegado.",
  };
  const reclass = {
    ...unmatched,
    id: "lr_3",
    kind: "RECLASSIFY",
    explanation:
      "Este cargo de «Hipoteca de prueba» lo pusiste tú en otra categoría. ¿Lo paso a «Préstamos»?",
  };

  it("el cargo que no cuadra: frase, y «Es amortización» pide qué baja antes de apuntar (con el teclado)", async () => {
    let state: unknown = { ...empty, loans: [unmatched], months: [{ month: "2026-01", count: 1 }] };
    const { api, calls } = fakeApi({
      "GET /api/review": () => state,
      "GET /api/categories": cats,
      "POST /api/review/loans/lr_1/resolve": () => {
        state = { ...empty, months: [] };
        return { ok: true };
      },
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("Pagos de préstamo (1)");
    const item = screen.getByTestId("loan-item");
    expect(item.textContent).toContain("Parece un pago extra: ¿es amortización?");
    expect(within(item).getByRole("button", { name: "Es su cuota" })).toBeTruthy();
    expect(within(item).getByRole("button", { name: "Son intereses" })).toBeTruthy();
    expect(within(item).getByRole("button", { name: "No es del préstamo" })).toBeTruthy();
    expect(within(item).queryByRole("button", { name: "Apuntar como amortización" })).toBeNull();
    const ask = within(item).getByRole("button", { name: "Es amortización" });
    ask.focus();
    expect(document.activeElement).toBe(ask);
    fireEvent.click(ask);
    expect(ask.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(within(item).getByRole("button", { name: "Bajar la cuota" }));
    expect(
      within(item).getByRole("button", { name: "Bajar la cuota" }).getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(within(item).getByRole("button", { name: "Acortar el plazo" }));
    fireEvent.click(within(item).getByRole("button", { name: "Apuntar como amortización" }));
    await screen.findByText("Apuntado como amortización de Hipoteca de prueba.");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Por decidir" })).toBeNull());
    expect(calls.find((c) => c.key === "POST /api/review/loans/lr_1/resolve")?.body).toEqual({
      resolution: "PREPAYMENT",
      mode: "REDUCE_TERM",
    });
  });

  it("cada respuesta manda la suya: cuota, intereses y no es del préstamo", async () => {
    const { api, calls } = fakeApi({
      "GET /api/review": { ...empty, loans: [unmatched], months: [{ month: "2026-01", count: 1 }] },
      "GET /api/categories": cats,
      "POST /api/review/loans/lr_1/resolve": { ok: true },
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("Pagos de préstamo (1)");
    for (const [name, resolution] of [
      ["Es su cuota", "PAYMENT"],
      ["Son intereses", "INTEREST"],
      ["No es del préstamo", "NOT_LOAN"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name }));
      await waitFor(() =>
        expect(
          calls.filter((c) => c.key === "POST /api/review/loans/lr_1/resolve").map((c) => c.body),
        ).toContainEqual({ resolution }),
      );
    }
  });

  it("una cuota que no llegó se archiva con «Entendido» y el aviso ofrece «Deshacer»", async () => {
    let state: unknown = { ...empty, loans: [missed], months: [{ month: "2026-02", count: 1 }] };
    const { api, calls } = fakeApi({
      "GET /api/review": () => state,
      "GET /api/categories": cats,
      "POST /api/review/loans/lr_2/resolve": () => {
        state = { ...empty, months: [] };
        return { ok: true };
      },
      "POST /api/review/loans/lr_2/undo": () => {
        state = { ...empty, loans: [missed], months: [{ month: "2026-02", count: 1 }] };
        return { ok: true };
      },
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("Pagos de préstamo (1)");
    expect(screen.getByTestId("loan-item").textContent).toContain(
      "Cuota de Hipoteca de prueba · 27/02/2026",
    );
    const ok = screen.getByRole("button", { name: "Entendido" });
    ok.focus();
    fireEvent.click(ok);
    await screen.findByText("Entendido: aviso archivado.");
    const undo = await screen.findByRole("button", { name: "Deshacer" });
    undo.focus();
    expect(document.activeElement).toBe(undo);
    fireEvent.click(undo);
    await screen.findByText("Pagos de préstamo (1)");
    expect(calls.some((c) => c.key === "POST /api/review/loans/lr_2/undo")).toBe(true);
  });

  it("lo puesto a mano: «Pasar a cuota» y «Dejar como está»", async () => {
    const { api, calls } = fakeApi({
      "GET /api/review": { ...empty, loans: [reclass], months: [{ month: "2026-01", count: 1 }] },
      "GET /api/categories": cats,
      "POST /api/review/loans/lr_3/resolve": { ok: true },
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("Pagos de préstamo (1)");
    fireEvent.click(screen.getByRole("button", { name: "Pasar a cuota" }));
    await screen.findByText("Pasado a cuota de Hipoteca de prueba.");
    fireEvent.click(screen.getByRole("button", { name: "Dejar como está" }));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.key === "POST /api/review/loans/lr_3/resolve").map((c) => c.body),
      ).toEqual([{ resolution: "ACCEPT" }, { resolution: "REJECT" }]),
    );
  });

  it("un error del servidor se enseña y no se ofrece «Deshacer»", async () => {
    const { api } = fakeApi({
      "GET /api/review": { ...empty, loans: [missed], months: [{ month: "2026-02", count: 1 }] },
      "GET /api/categories": cats,
      "POST /api/review/loans/lr_2/resolve": new Error(
        "Ese aviso ya está resuelto: recarga la cola.",
      ),
    });
    renderWithApi(<Abierta />, api);
    await screen.findByText("Pagos de préstamo (1)");
    fireEvent.click(screen.getByRole("button", { name: "Entendido" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/ya está resuelto/);
    expect(screen.queryByRole("button", { name: "Deshacer" })).toBeNull();
  });
});
