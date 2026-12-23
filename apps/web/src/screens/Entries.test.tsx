// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyEntriesChanged } from "../api";
import { fakeApi, renderWithApi } from "../testUtils";
import { Entries } from "./Entries";

afterEach(() => {
  window.location.hash = "";
});

const base = {
  type: "WITHDRAWAL",
  occurredAt: "2026-11-02T10:00:00Z",
  effectiveDate: "2026-11-02",
  accountId: "bbva",
  counterpartAccountId: "sin-categoria",
  categoryId: null,
  categorySource: null,
  ruleId: null,
  reviewedAt: null,
};

describe("Movimientos: el periodo de la URL (010, H9)", () => {
  const routes = {
    "GET /api/accounts": { accounts: [] },
    "GET /api/categories": { categories: [] },
    "GET /api/entries": { entries: [], nextCursor: null },
  };

  it("abre con desde y hasta de la URL, y los pide al servidor", async () => {
    window.location.hash = "#/movimientos?desde=2026-10-30&hasta=2026-11-29";
    const { api, calls } = fakeApi(routes);
    renderWithApi(<Entries />, api);
    await screen.findByText(/No hay movimientos con estos filtros/);
    expect((screen.getByLabelText("Desde") as HTMLInputElement).value).toBe("2026-10-30");
    expect((screen.getByLabelText("Hasta") as HTMLInputElement).value).toBe("2026-11-29");
    const entries = calls.find((c) => c.key === "GET /api/entries");
    expect(entries?.body).toMatchObject({ from: "2026-10-30", to: "2026-11-29" });
  });

  it("cambiar un filtro cambia la URL (sin recargar) y vaciarlos la deja limpia", async () => {
    window.location.hash = "#/movimientos?desde=2026-10-30&hasta=2026-11-29";
    const { api } = fakeApi(routes);
    renderWithApi(<Entries />, api);
    await screen.findByText(/No hay movimientos con estos filtros/);
    fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-11-15" } });
    expect(window.location.hash).toBe("#/movimientos?desde=2026-10-30&hasta=2026-11-15");
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "" } });
    expect(window.location.hash).toBe("#/movimientos");
  });

  it("?cuenta= (desde Patrimonio) abre filtrado por esa cuenta y lo pide al servidor (013)", async () => {
    window.location.hash = "#/movimientos?cuenta=personal";
    const { api, calls } = fakeApi({
      ...routes,
      "GET /api/accounts": {
        accounts: [
          {
            id: "personal",
            name: "Cuenta de prueba",
            type: "ASSET",
            imported: true,
            balanceCents: 100,
            openingBalanceCents: 0,
            openingDate: "2026-01-01",
            lastMovementDate: null,
          },
        ],
      },
    });
    renderWithApi(<Entries />, api);
    await screen.findByText(/No hay movimientos con estos filtros/);
    const entries = calls.find((c) => c.key === "GET /api/entries");
    expect(entries?.body).toMatchObject({ accountId: "personal" });
    expect(window.location.hash).toBe("#/movimientos?cuenta=personal");
  });

  it("lo que no es una fecha en la URL se ignora", async () => {
    window.location.hash = "#/movimientos?desde=ayer&hasta=";
    const { api } = fakeApi(routes);
    renderWithApi(<Entries />, api);
    // Sin filtros y sin nada, sí es momento de importar (023).
    await screen.findByText(/Aún no hay movimientos/);
    expect(screen.getAllByRole("link", { name: "Importar un extracto" })).toHaveLength(2);
    expect((screen.getByLabelText("Desde") as HTMLInputElement).value).toBe("");
  });
});

describe("Movimientos: lo filtrado, a la vista (023)", () => {
  const mov = (id: string, over: object = {}) => ({
    ...base,
    id,
    status: "POSTED",
    description: `MOV ${id}`,
    amountCents: -1000,
    ...over,
  });
  type Pedido = { q?: string; categoryId?: string; cursor?: string; limit?: string };
  const servidor = (entradas: (q: Pedido) => object) =>
    fakeApi({
      "GET /api/accounts": { accounts: [] },
      "GET /api/categories": {
        categories: [
          { id: "comida", name: "Comida", kind: "EXPENSE", color: "#123456", archived: false },
        ],
      },
      "GET /api/entries": (q: unknown) => entradas(q as Pedido),
    });
  const plano = (e: Element) => (e.textContent ?? "").replace(/\s+/g, " ");

  it("se llega con la categoría y el mes: etiquetas con ✕, el total arriba y «Quitar filtros»", async () => {
    window.location.hash =
      "#/movimientos?desde=2026-11-01&hasta=2026-11-30&categoria=comida&tipo=gastos";
    const { api, calls } = servidor((q) => ({
      entries: q.categoryId ? [mov("a", { categoryId: "comida" })] : [mov("todo")],
      nextCursor: null,
      ...(q.categoryId ? { totals: { count: 1, expenseCents: 1000, incomeCents: 0 } } : {}),
    }));
    renderWithApi(<Entries />, api);
    expect(plano(await screen.findByTestId("total-filtrado"))).toBe("Gasto10,00 €");
    expect(calls.find((c) => c.key === "GET /api/entries")?.body).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-30",
      categoryId: "comida",
      flow: "EXPENSE",
    });
    await screen.findByRole("button", { name: "Quitar el filtro Comida" });
    fireEvent.click(screen.getByRole("button", { name: "Quitar el filtro Noviembre de 2026" }));
    expect(window.location.hash).toBe("#/movimientos?categoria=comida&tipo=gastos");
    fireEvent.click(screen.getByRole("button", { name: "Quitar filtros" }));
    await screen.findByText("MOV todo");
    expect(window.location.hash).toBe("#/movimientos");
    expect(screen.queryByTestId("total-filtrado")).toBeNull();
    expect(screen.queryByRole("list", { name: "Filtros puestos" })).toBeNull();
  });

  it("busca al dejar de escribir; sin nada, ofrece quitar los filtros y no importar", async () => {
    window.location.hash = "#/movimientos";
    const { api, calls } = servidor((q) => ({
      entries: q.q ? [] : [mov("a")],
      nextCursor: null,
    }));
    renderWithApi(<Entries />, api);
    await screen.findByText("MOV a");
    const buscar = screen.getByRole("searchbox");
    for (const value of ["l", "lu", "luz"]) fireEvent.change(buscar, { target: { value } });
    await screen.findByText("No hay movimientos con estos filtros.");
    expect(
      calls.filter((c) => c.key === "GET /api/entries").map((c) => (c.body as Pedido).q ?? ""),
    ).toEqual(["", "luz"]);
    expect(screen.queryByText(/Importa un extracto/)).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Quitar filtros" })[1] as HTMLElement);
    await screen.findByText("MOV a");
    expect((buscar as HTMLInputElement).value).toBe("");
  });

  it("un cambio tras «Cargar más» cambia la fila en su sitio: ni se vacía ni vuelve a los 100", async () => {
    window.location.hash = "#/movimientos";
    let categoria: string | null = null;
    const { api } = servidor((q) =>
      q.cursor === undefined
        ? { entries: Array.from({ length: 100 }, (_, i) => mov(`p${i}`)), nextCursor: "2" }
        : {
            entries: [mov("z", { effectiveDate: "2026-11-01", categoryId: categoria })],
            nextCursor: null,
          },
    );
    renderWithApi(<Entries />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Cargar más" }));
    const fila = () => screen.getByText("MOV z").closest("button")?.textContent;
    await screen.findByText("MOV z");
    expect(fila()).toContain("Sin categoría");
    categoria = "comida";
    notifyEntriesChanged();
    // Mientras llega lo nuevo, sigue ahí lo de antes.
    expect(fila()).toContain("Sin categoría");
    await waitFor(() => expect(fila()).toContain("Comida"));
    expect(screen.getAllByTestId("fila-mov")).toHaveLength(101);
  });

  it("el total del día no suma traspasos ni lo que está fuera del análisis", async () => {
    window.location.hash = "#/movimientos";
    const { api } = servidor(() => ({
      entries: [
        mov("a"),
        mov("b", { type: "TRANSFER", amountCents: -50000 }),
        mov("c", { excludedFromAnalysis: true, amountCents: -7000 }),
        mov("d", { effectiveDate: "2026-11-01", type: "TRANSFER" }),
      ],
      nextCursor: null,
    }));
    renderWithApi(<Entries />, api);
    await screen.findByText("MOV a");
    expect(screen.getAllByRole("heading", { level: 3 }).map(plano)).toEqual([
      "lunes 2 nov−10,00 €",
      "domingo 1 nov",
    ]);
  });

  it("«Movimientos» del menú, estando ya aquí, quita los filtros", async () => {
    window.location.hash = "#/movimientos?categoria=comida";
    const { api } = servidor((q) => ({
      entries: [mov(q.categoryId || "todo")],
      nextCursor: null,
    }));
    renderWithApi(<Entries />, api);
    await screen.findByText("MOV comida");
    window.location.hash = "#/movimientos";
    await screen.findByText("MOV todo");
  });
});

describe("Movimientos: filtro de categoría", () => {
  it("las opciones se ven como «Grupo › Detalle» (H17)", async () => {
    const cat = (id: string, name: string, parentId?: string) => ({
      id,
      name,
      kind: "EXPENSE",
      color: "#123456",
      archived: false,
      ...(parentId === undefined ? {} : { parentId }),
    });
    const { api } = fakeApi({
      "GET /api/accounts": { accounts: [] },
      "GET /api/categories": {
        categories: [cat("casa", "Casa"), cat("suministros", "Suministros", "casa")],
      },
      "GET /api/entries": { entries: [], nextCursor: null },
    });
    renderWithApi(<Entries />, api);
    expect(await screen.findByRole("option", { name: "Casa › Suministros" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Casa" })).toBeTruthy();
  });
});

describe("Movimientos: borradores", () => {
  it("enseña estado y origen, y filtra por estado", async () => {
    const draft = {
      ...base,
      id: "d1",
      status: "DRAFT",
      origin: "NOTIFICATION",
      description: "HAKUNA MATATA",
      amountCents: -780,
    };
    const posted = {
      ...base,
      id: "p1",
      status: "POSTED",
      origin: "FILE",
      description: "COMPRA SUPER",
      amountCents: -1000,
    };
    const { api, calls } = fakeApi({
      "GET /api/accounts": { accounts: [] },
      "GET /api/categories": { categories: [] },
      "GET /api/entries": (q: unknown) => ({
        entries: (q as { status?: string }).status === "DRAFT" ? [draft] : [draft, posted],
        nextCursor: null,
      }),
    });
    renderWithApi(<Entries />, api);
    await screen.findByText("COMPRA SUPER");
    const draftRow = screen.getByText("HAKUNA MATATA").closest("button");
    expect(draftRow?.textContent).toContain("Sin confirmar");
    expect(draftRow?.textContent).toContain("Del móvil");
    // Lo normal (confirmado) no se repite en cada fila.
    expect(screen.getByText("COMPRA SUPER").closest("button")?.textContent).not.toContain(
      "Sin confirmar",
    );

    fireEvent.change(screen.getByLabelText("Estado"), { target: { value: "DRAFT" } });
    await waitFor(() => expect(screen.queryByText("COMPRA SUPER")).toBeNull());
    expect(
      calls.some(
        (c) => c.key === "GET /api/entries" && (c.body as { status?: string }).status === "DRAFT",
      ),
    ).toBe(true);
  });
});

describe("Movimientos: «Convertir en recibo» (007, P3)", () => {
  const out = {
    ...base,
    id: "p1",
    status: "POSTED",
    origin: "FILE",
    description: "ADEUDO SEGURO HOGAR",
    amountCents: -12_000,
  };
  const income = { ...out, id: "i1", description: "NOMINA", amountCents: 100_000 };
  const routes = (extra: Record<string, unknown> = {}) => ({
    "GET /api/accounts": { accounts: [] },
    "GET /api/categories": { categories: [] },
    "GET /api/entries": { entries: [out, income], nextCursor: null },
    "GET /api/entries/p1": { ...out, splits: [], sourceEvents: [], reimbursements: [] },
    "GET /api/entries/i1": { ...income, splits: [], sourceEvents: [], reimbursements: [] },
    "GET /api/entries/p1/merchant": { merchant: null, others: 0, manual: 0, ruleId: null },
    "GET /api/entries/i1/merchant": { merchant: null, others: 0, manual: 0, ruleId: null },
    ...extra,
  });

  it("el importe que entra lleva «+» y jade; el que sale, «−» y tinta (012)", async () => {
    const { api } = fakeApi(routes());
    renderWithApi(<Entries />, api);
    const entra = (await screen.findByText("+1.000,00 €")) as HTMLElement;
    expect(entra.className).toBe("money entra");
    const sale = screen.getByText("−120,00 €");
    expect(sale.className).toBe("money");
  });

  it("solo en las salidas; con el periodo elegido y un enlace a Recibos", async () => {
    const { api, calls } = fakeApi(
      routes({ "POST /api/bills": { name: "Seguro hogar", id: "b1" } }),
    );
    renderWithApi(<Entries />, api);
    fireEvent.click(await screen.findByText("ADEUDO SEGURO HOGAR"));
    fireEvent.change(await screen.findByLabelText("Periodo"), { target: { value: "ANNUAL" } });
    fireEvent.click(screen.getByRole("button", { name: "Convertir en recibo" }));
    expect(await screen.findByText(/«Seguro hogar» ya es un recibo/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver Recibos" }).getAttribute("href")).toBe(
      "#/recibos",
    );
    expect(calls.find((c) => c.key === "POST /api/bills")?.body).toEqual({
      entryId: "p1",
      period: "ANNUAL",
    });
  });

  it("tras convertir, el botón queda desactivado (no se crea otro)", async () => {
    const { api, calls } = fakeApi(
      routes({ "POST /api/bills": { name: "Seguro hogar", id: "b1" } }),
    );
    renderWithApi(<Entries />, api);
    fireEvent.click(await screen.findByText("ADEUDO SEGURO HOGAR"));
    const button = await screen.findByRole("button", { name: "Convertir en recibo" });
    fireEvent.click(button);
    await screen.findByText(/ya es un recibo/);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(calls.filter((c) => c.key === "POST /api/bills")).toHaveLength(1);
  });

  it("si el servidor lo rechaza (ya es un recibo), enseña el motivo", async () => {
    const { api } = fakeApi(
      routes({ "POST /api/bills": new Error("Ese origen ya es un recibo.") }),
    );
    renderWithApi(<Entries />, api);
    fireEvent.click(await screen.findByText("ADEUDO SEGURO HOGAR"));
    fireEvent.click(await screen.findByRole("button", { name: "Convertir en recibo" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Ese origen ya es un recibo.");
  });
});

describe("Movimientos: por días (014)", () => {
  it("una cabecera por día, con su total si hay más de uno, del más reciente al más antiguo", async () => {
    const e = (id: string, date: string, amountCents: number) => ({
      ...base,
      id,
      status: "POSTED",
      origin: "FILE",
      description: `MOV ${id}`,
      effectiveDate: date,
      amountCents,
    });
    const { api } = fakeApi({
      "GET /api/accounts": { accounts: [{ id: "bbva", name: "BBVA" }] },
      "GET /api/categories": { categories: [] },
      "GET /api/entries": {
        entries: [
          e("a", "2026-11-03", -1000),
          e("b", "2026-11-03", -500),
          e("c", "2026-11-01", 2000),
        ],
        nextCursor: null,
      },
    });
    renderWithApi(<Entries />, api);
    await screen.findByText("MOV a");
    const dias = screen.getAllByRole("heading", { level: 3 });
    expect(dias.map((d) => d.textContent?.replace(/ /g, " "))).toEqual([
      "martes 3 nov−15,00 €",
      // Con uno solo, el total ya está en su fila (024).
      "domingo 1 nov",
    ]);
    expect(screen.getAllByTestId("fila-mov")[0]?.textContent).toContain("Sin categoría");
  });

  it("el mes rellena desde y hasta", async () => {
    window.location.hash = "#/movimientos";
    const { api, calls } = fakeApi({
      "GET /api/accounts": { accounts: [] },
      "GET /api/categories": { categories: [] },
      "GET /api/entries": { entries: [], nextCursor: null },
    });
    renderWithApi(<Entries />, api);
    await screen.findByText(/Aún no hay movimientos/);
    fireEvent.change(screen.getByLabelText("Mes"), { target: { value: "2026-02" } });
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.key === "GET /api/entries" &&
            (c.body as { from?: string; to?: string }).to === "2026-02-28",
        ),
      ).toBe(true),
    );
  });
});

describe("Movimientos: «Descargar CSV» (010, P4; H17)", () => {
  const routes = {
    "GET /api/accounts": { accounts: [] },
    "GET /api/categories": { categories: [] },
    "GET /api/entries": { entries: [], nextCursor: null },
  };
  const CSV =
    "﻿Fecha;Cuenta;Concepto;Categoría;Importe;Estado\r\n2026-11-02;A;B;;-1,00;Asentado\r\n";

  function stubFetch(respond: () => Response) {
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        urls.push(url);
        return respond();
      }),
    );
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    return urls;
  }
  afterEach(() => vi.unstubAllGlobals());

  it("sin movimientos no hay nada que descargar y el botón está desactivado", async () => {
    window.location.hash = "#/movimientos";
    const { api } = fakeApi(routes);
    renderWithApi(<Entries />, api);
    await screen.findByText(/Aún no hay movimientos/);
    expect(
      (screen.getByRole("button", { name: "Descargar CSV" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText("No hay nada que descargar.")).toBeTruthy();
  });

  it("pide la URL con los filtros puestos y dice el fichero y las filas", async () => {
    window.location.hash = "#/movimientos?desde=2026-11-01&hasta=2026-11-30";
    const urls = stubFetch(
      () =>
        new Response(CSV, {
          headers: {
            "Content-Disposition": 'attachment; filename="movimientos-2026-11-01_2026-11-30.csv"',
          },
        }),
    );
    const { api } = fakeApi({
      ...routes,
      "GET /api/entries": {
        entries: [{ ...base, id: "e1", status: "POSTED", description: "X", amountCents: -100 }],
        nextCursor: null,
      },
    });
    renderWithApi(<Entries />, api);
    expect(
      await screen.findByText("El CSV lleva lo que ves, con los filtros puestos."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Descargar CSV" }));
    expect(
      await screen.findByText("Descargado movimientos-2026-11-01_2026-11-30.csv (1 fila)."),
    ).toBeTruthy();
    expect(urls[0]).toBe("/api/entries.csv?from=2026-11-01&to=2026-11-30");
  });

  it("las filas son movimientos aunque un concepto lleve un salto de línea (011, H6)", async () => {
    window.location.hash = "#/movimientos?desde=2026-11-01&hasta=2026-11-30";
    stubFetch(
      () =>
        new Response(
          'Fecha;Cuenta;Concepto\r\n2026-11-02;A;"uno\r\ndos"\r\n2026-11-03;A;otro\r\n',
          {
            headers: { "Content-Disposition": 'attachment; filename="m.csv"' },
          },
        ),
    );
    const { api } = fakeApi({
      ...routes,
      "GET /api/entries": {
        entries: [{ ...base, id: "e1", status: "POSTED", description: "X", amountCents: -100 }],
        nextCursor: null,
      },
    });
    renderWithApi(<Entries />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Descargar CSV" }));
    expect(await screen.findByText("Descargado m.csv (2 filas).")).toBeTruthy();
  });

  it("si el servidor rechaza, sale su frase", async () => {
    window.location.hash = "#/movimientos";
    stubFetch(() => new Response(JSON.stringify({ error: "Fecha no válida" }), { status: 400 }));
    const { api } = fakeApi({
      ...routes,
      "GET /api/entries": {
        entries: [{ ...base, id: "e1", status: "POSTED", description: "X", amountCents: -100 }],
        nextCursor: null,
      },
    });
    renderWithApi(<Entries />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Descargar CSV" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Fecha no válida"));
  });
});

describe("Movimientos: fuera del análisis (020)", () => {
  it("se ve atenuado con su marca y hay un filtro para verlos juntos", async () => {
    window.location.hash = "#/movimientos";
    const { api, calls } = fakeApi({
      "GET /api/accounts": { accounts: [] },
      "GET /api/categories": { categories: [] },
      "GET /api/entries": {
        entries: [
          {
            ...base,
            id: "e1",
            status: "POSTED",
            description: "RECARGA INVENTADA",
            amountCents: -25000,
            excludedFromAnalysis: true,
          },
        ],
        nextCursor: null,
      },
    });
    renderWithApi(<Entries />, api);
    const fila = await screen.findByRole("button", { name: /RECARGA INVENTADA/ });
    expect(fila.className).toContain("fuera");
    expect(fila.textContent).toContain("Fuera del análisis");
    fireEvent.click(screen.getByLabelText("Solo los que están fuera del análisis"));
    await waitFor(() =>
      expect(calls.filter((c) => c.key === "GET /api/entries").at(-1)?.body).toMatchObject({
        excluded: "1",
      }),
    );
  });
});
