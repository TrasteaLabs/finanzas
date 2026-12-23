// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ApiRequestError } from "../api";
import { fakeApi, renderWithApi } from "../testUtils";
import { formatUnits, Investment, parseUnits } from "./Investment";

const TODAY = new Date("2026-11-12T10:00:00Z");

/** Números de mentira: nada de esto es de nadie. */
const position = (over: Record<string, unknown> = {}) => ({
  fundId: "fidelity-msci-world",
  isin: "IE00BYX5NX33",
  name: "Fidelity MSCI World Index Fund EUR P Acc",
  unitsE6: 700_000_000,
  plannedUnitsE6: 0,
  contributedCents: 120_000,
  plannedCents: 0,
  price: { date: "2026-11-10", navE4: 143_854, source: "YAHOO" },
  valueCents: 100_700,
  gainCents: -19_300,
  gainBasisPoints: -1_608,
  pendingPriceCount: 0,
  lastStatementDate: "2026-10-30",
  ...over,
});
const rule = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  amountCents: 5_000,
  weekday: 1,
  validFrom: "2026-11-02",
  paused: false,
  ...over,
});
const buy = (id: string, dueDate: string, status: string, unitsE6: number | null) => ({
  id,
  dueDate,
  amountCents: 5_000,
  status,
  unitsE6,
});
const fund = (over: Record<string, unknown> = {}) => ({
  position: position(),
  rule: rule(),
  planned: [
    buy("p3", "2026-11-09", "PLANNED", 347_000),
    buy("p2", "2026-11-02", "CONFIRMED", 348_000),
    buy("p1", "2026-10-26", "MISSED", null),
  ],
  ...over,
});

describe("ayudas de números", () => {
  it("parseUnits: hasta 6 decimales, sin perder ninguno", () => {
    expect(parseUnits("695,513")).toBe(695_513_000);
    expect(parseUnits("0.000001")).toBe(1);
    expect(parseUnits("12")).toBe(12_000_000);
    expect(parseUnits("1,2345678")).toBeNull();
    expect(parseUnits("")).toBeNull();
    expect(parseUnits("a")).toBeNull();
  });

  it("formatUnits: tres decimales, redondeo a la mitad hacia arriba, y signo", () => {
    expect(formatUnits(695_513_000)).toBe("695,513");
    expect(formatUnits(1_234_567_890)).toBe("1234,568");
    expect(formatUnits(12_345_678_900)).toBe("12.345,679");
    expect(formatUnits(500)).toBe("0,001");
    expect(formatUnits(499)).toBe("0,000");
    expect(formatUnits(-4_487_000)).toBe("−4,487");
    expect(formatUnits(-100)).toBe("0,000");
    expect(formatUnits(0)).toBe("0,000");
  });
});

describe("Investment", () => {
  it("sin regla ni previstas: lo dice y deja programar", async () => {
    const { api } = fakeApi({
      "GET /api/fund": fund({ rule: null, planned: [], position: position({ price: null }) }),
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await screen.findByText("Aún no hay ninguna aportación programada.");
    expect(screen.getByText("Aún no hay ninguna compra prevista.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Configurar" }));
    expect(screen.getByRole("button", { name: "Programar" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pausar" })).toBeNull();
    expect(screen.getByText(/Aún no hay precio del fondo/)).toBeTruthy();
  });

  it("define la aportación con el teclado: importe, día y Enter en el botón", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi({
      "GET /api/fund": fund({ rule: null, planned: [] }),
      "PUT /api/fund/rule": fund(),
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await screen.findByText("Aún no hay ninguna aportación programada.");
    await user.click(screen.getByRole("button", { name: "Configurar" }));
    await user.type(screen.getByLabelText("Importe (€)"), "50,5");
    await user.selectOptions(screen.getByLabelText("Cada"), "viernes");
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Programar" }));
    await user.keyboard("{Enter}");
    await screen.findByText("Aportación guardada.");
    const put = calls.find((c) => c.key === "PUT /api/fund/rule");
    expect(put?.body).toEqual({ amountCents: 5050, weekday: 5 });
  });

  it("«7.500» son siete mil quinientos euros, no siete y medio", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi({
      "GET /api/fund": fund({ rule: null, planned: [] }),
      "PUT /api/fund/rule": fund(),
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await screen.findByText("Aún no hay ninguna aportación programada.");
    await user.click(screen.getByRole("button", { name: "Configurar" }));
    await user.type(screen.getByLabelText("Importe (€)"), "7.500");
    await user.click(screen.getByRole("button", { name: "Programar" }));
    await screen.findByText("Aportación guardada.");
    const put = calls.find((c) => c.key === "PUT /api/fund/rule");
    expect(put?.body).toMatchObject({ amountCents: 750_000 });
  });

  it("un importe que no es un importe no se manda", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi({ "GET /api/fund": fund({ rule: null, planned: [] }) });
    renderWithApi(<Investment today={TODAY} />, api);
    await screen.findByText("Aún no hay ninguna aportación programada.");
    await user.click(screen.getByRole("button", { name: "Configurar" }));
    await user.type(screen.getByLabelText("Importe (€)"), "mucho");
    await user.click(screen.getByRole("button", { name: "Programar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("importe válido");
    expect(calls.some((c) => c.key.startsWith("PUT"))).toBe(false);
  });

  it("con regla: la enseña, cambia el día y la pausa y la reanuda", async () => {
    const user = userEvent.setup();
    let state: unknown = fund();
    const { api, calls } = fakeApi({
      "GET /api/fund": () => state,
      "PUT /api/fund/rule": () => {
        state = fund({ rule: rule({ weekday: 3, validFrom: "2026-11-13" }) });
        return state;
      },
      "POST /api/fund/rule/pause": (body: unknown) => {
        state = fund({ rule: rule({ paused: (body as { paused: boolean }).paused }) });
        return state;
      },
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await screen.findByText(/Aportación de 50,00.€ cada lunes\./);
    await user.click(screen.getByRole("button", { name: "Configurar" }));
    expect((screen.getByLabelText("Importe (€)") as HTMLInputElement).value).toBe("50,00");
    expect((screen.getByLabelText("Cada") as HTMLSelectElement).value).toBe("1");

    await user.selectOptions(screen.getByLabelText("Cada"), "miércoles");
    await user.click(screen.getByRole("button", { name: "Cambiar" }));
    await screen.findByText("Aportación guardada.");
    expect(calls.find((c) => c.key === "PUT /api/fund/rule")?.body).toEqual({
      amountCents: 5000,
      weekday: 3,
    });

    await user.click(screen.getByRole("button", { name: "Configurar" }));
    await user.click(screen.getByRole("button", { name: "Pausar" }));
    await screen.findByText(/cada lunes: pausada\./);
    await user.click(screen.getByRole("button", { name: "Configurar" }));
    await user.click(screen.getByRole("button", { name: "Reanudar" }));
    await screen.findByText("Aportación reanudada.");
    expect(calls.filter((c) => c.key === "POST /api/fund/rule/pause").map((c) => c.body)).toEqual([
      { paused: true },
      { paused: false },
    ]);
  });

  it("las previstas salen con su estado y sus participaciones", async () => {
    const { api } = fakeApi({
      "GET /api/fund": fund({
        position: position({ plannedUnitsE6: 347_000, plannedCents: 5_000, pendingPriceCount: 2 }),
      }),
    });
    renderWithApi(<Investment today={TODAY} />, api);
    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(
      rows.map((r) =>
        within(r)
          .getAllByRole("cell")
          .map((c) => c.textContent),
      ),
    ).toEqual([
      ["09/11/2026", expect.stringMatching(/50,00/), "0,347", "Prevista"],
      ["02/11/2026", expect.stringMatching(/50,00/), "0,348", "Confirmada por el extracto"],
      ["26/10/2026", expect.stringMatching(/50,00/), "—", "No hecha"],
    ]);
    expect(screen.getByText(/Participaciones:/).textContent).toContain("700,000");
    expect(screen.getByText(/Participaciones:/).textContent).toContain("previstas: 0,347");
    expect(screen.getByText(/Precio del 10\/11\/2026\./).textContent).toContain(
      "Último extracto: 30/10/2026.",
    );
    expect(screen.getByText("2 compras pendientes de precio.")).toBeTruthy();
  });

  it("sin extracto importado lo dice", async () => {
    const { api } = fakeApi({
      "GET /api/fund": fund({ position: position({ lastStatementDate: null }) }),
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await screen.findByText(/Aún no has importado el extracto de MyInvestor\./);
  });

  it("el ajuste va en dos pasos: escribir, ver la diferencia y guardar", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi({
      "GET /api/fund": fund(),
      "POST /api/fund/adjustment": (body: unknown) => ({
        asOf: "2026-11-12",
        computedUnitsE6: 700_000_000,
        unitsE6: (body as { unitsE6: number }).unitsE6,
        diffUnitsE6: (body as { unitsE6: number }).unitsE6 - 700_000_000,
      }),
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await user.click(await screen.findByRole("button", { name: "Actualizar" }));
    await user.type(screen.getByLabelText("Participaciones"), "695,513");
    await user.click(screen.getByRole("button", { name: "Ver la diferencia" }));

    const box = await screen.findByTestId("ajuste");
    expect(box.textContent).toContain("La app calculaba 700,000, tú dices 695,513");
    expect(box.textContent).toContain("diferencia: −4,487");
    const adjustments = () =>
      calls.filter((c) => c.key === "POST /api/fund/adjustment").map((c) => c.body);
    expect(adjustments()).toEqual([{ asOf: "2026-11-12", unitsE6: 695_513_000, confirm: false }]);

    await user.click(within(box).getByRole("button", { name: "Guardar" }));
    await screen.findByText("Participaciones guardadas.");
    expect(adjustments().at(-1)).toEqual({
      asOf: "2026-11-12",
      unitsE6: 695_513_000,
      confirm: true,
    });
    expect(screen.queryByTestId("ajuste")).toBeNull();
  });

  it("una diferencia positiva lleva «+»; cancelar la quita sin guardar; cambiar el número también", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi({
      "GET /api/fund": fund(),
      "POST /api/fund/adjustment": {
        asOf: "2026-11-12",
        computedUnitsE6: 700_000_000,
        unitsE6: 701_000_000,
        diffUnitsE6: 1_000_000,
      },
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await user.click(await screen.findByRole("button", { name: "Actualizar" }));
    await user.type(screen.getByLabelText("Participaciones"), "701");
    await user.click(screen.getByRole("button", { name: "Ver la diferencia" }));
    expect((await screen.findByTestId("ajuste")).textContent).toContain("diferencia: +1,000");
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByTestId("ajuste")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Ver la diferencia" }));
    await screen.findByTestId("ajuste");
    await user.type(screen.getByLabelText("Participaciones"), "1");
    expect(screen.queryByTestId("ajuste")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Ver la diferencia" }));
    await screen.findByTestId("ajuste");
    fireEvent.change(screen.getByLabelText("A fecha de"), { target: { value: "2026-11-05" } });
    expect(screen.queryByTestId("ajuste")).toBeNull();
    expect(calls.some((c) => (c.body as { confirm?: boolean } | undefined)?.confirm === true)).toBe(
      false,
    );
  });

  it("H4b: con lo invertido, la vista previa enseña también la diferencia de aportado", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi({
      "GET /api/fund": fund(),
      "POST /api/fund/adjustment": (body: unknown) => ({
        asOf: "2026-11-12",
        computedUnitsE6: 700_000_000,
        unitsE6: 695_513_000,
        diffUnitsE6: -4_487_000,
        computedContributedCents: 120_000,
        investedCents: (body as { investedCents: number }).investedCents,
        diffInvestedCents: (body as { investedCents: number }).investedCents - 120_000,
      }),
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await user.click(await screen.findByRole("button", { name: "Actualizar" }));
    await user.type(screen.getByLabelText("Participaciones"), "695,513");
    await user.type(screen.getByLabelText("Invertido (€, opcional)"), "1450,50");
    await user.click(screen.getByRole("button", { name: "Ver la diferencia" }));

    const box = await screen.findByTestId("ajuste");
    expect(box.textContent).toContain("La app calculaba 700,000, tú dices 695,513");
    expect(box.textContent).toMatch(
      /Aportado: la app calculaba 1\.200,00\s€, tú dices 1\.450,50\s€ \(diferencia: \+250,50\s€\)/,
    );
    const posts = () =>
      calls.filter((c) => c.key === "POST /api/fund/adjustment").map((c) => c.body);
    expect(posts()).toEqual([
      { asOf: "2026-11-12", unitsE6: 695_513_000, investedCents: 145_050, confirm: false },
    ]);

    await user.click(within(box).getByRole("button", { name: "Guardar" }));
    await screen.findByText("Participaciones guardadas.");
    expect(posts().at(-1)).toEqual({
      asOf: "2026-11-12",
      unitsE6: 695_513_000,
      investedCents: 145_050,
      confirm: true,
    });
    // La hoja se cierra al guardar y, al volver, no queda nada escrito.
    await user.click(screen.getByRole("button", { name: "Actualizar" }));
    expect((screen.getByLabelText("Invertido (€, opcional)") as HTMLInputElement).value).toBe("");
  });

  it("H4b: sin lo invertido no se manda el campo ni se enseña la línea de aportado", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi({
      "GET /api/fund": fund(),
      "POST /api/fund/adjustment": {
        asOf: "2026-11-12",
        computedUnitsE6: 700_000_000,
        unitsE6: 701_000_000,
        diffUnitsE6: 1_000_000,
      },
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await user.click(await screen.findByRole("button", { name: "Actualizar" }));
    await user.type(screen.getByLabelText("Participaciones"), "701");
    await user.click(screen.getByRole("button", { name: "Ver la diferencia" }));
    expect((await screen.findByTestId("ajuste")).textContent).not.toContain("Aportado");
    expect(calls.find((c) => c.key === "POST /api/fund/adjustment")?.body).toEqual({
      asOf: "2026-11-12",
      unitsE6: 701_000_000,
      confirm: false,
    });
  });

  it("H4b: lo invertido que no es un importe no se manda; cambiar el importe quita la vista previa", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi({
      "GET /api/fund": fund(),
      "POST /api/fund/adjustment": {
        asOf: "2026-11-12",
        computedUnitsE6: 1,
        unitsE6: 1,
        diffUnitsE6: 0,
        computedContributedCents: 5,
        investedCents: 5,
        diffInvestedCents: 0,
      },
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await user.click(await screen.findByRole("button", { name: "Actualizar" }));
    await user.type(screen.getByLabelText("Participaciones"), "1");
    await user.type(screen.getByLabelText("Invertido (€, opcional)"), "mucho");
    await user.click(screen.getByRole("button", { name: "Ver la diferencia" }));
    expect((await screen.findByRole("alert")).textContent).toContain("importe");
    expect(calls.some((c) => c.key.startsWith("POST"))).toBe(false);

    await user.clear(screen.getByLabelText("Invertido (€, opcional)"));
    await user.type(screen.getByLabelText("Invertido (€, opcional)"), "0,05");
    await user.click(screen.getByRole("button", { name: "Ver la diferencia" }));
    const box = await screen.findByTestId("ajuste");
    expect(box.textContent).toMatch(/diferencia: 0,00\s€/);
    await user.type(screen.getByLabelText("Invertido (€, opcional)"), "1");
    expect(screen.queryByTestId("ajuste")).toBeNull();
  });

  it("unas participaciones que no son un número no se mandan", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi({ "GET /api/fund": fund() });
    renderWithApi(<Investment today={TODAY} />, api);
    await user.click(await screen.findByRole("button", { name: "Actualizar" }));
    await user.type(screen.getByLabelText("Participaciones"), "muchas");
    await user.click(screen.getByRole("button", { name: "Ver la diferencia" }));
    expect((await screen.findByRole("alert")).textContent).toContain("como un número");
    expect(calls.some((c) => c.key.startsWith("POST"))).toBe(false);
  });

  it("si el servidor rechaza algo, enseña su frase", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi({
      "GET /api/fund": fund(),
      "POST /api/fund/rule/pause": new ApiRequestError(
        409,
        "No hay ninguna aportación programada.",
      ),
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await user.click(await screen.findByRole("button", { name: "Configurar" }));
    await user.click(screen.getByRole("button", { name: "Pausar" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("No hay ninguna aportación programada."),
    );
  });

  it("si no se puede cargar, lo dice y deja reintentar", async () => {
    const { api } = fakeApi({
      "GET /api/fund": new ApiRequestError(404, "MyInvestor aún no está dado de alta."),
    });
    renderWithApi(<Investment today={TODAY} />, api);
    await screen.findByText("MyInvestor aún no está dado de alta.");
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });
});
