// @vitest-environment jsdom
/** «Adónde fue el dinero» de Inicio (encargo 010, P4; H17-H18). Datos inventados. */
import { setAmountsHidden } from "@finanzas/panel";
import type { FlowResponse } from "@finanzas/schema/api";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../../testUtils";
import { Flujo } from "./Flujo";

afterEach(() => {
  cleanup();
  setAmountsHidden(false);
});

const period = (month: string) => ({
  month,
  from: `${month}-01`,
  to: `${month}-30`,
  kind: "CALENDAR" as const,
  late: false,
  expectedOn: null,
  note: null,
});
const node = (
  kind: FlowResponse["uses"][number]["kind"],
  label: string,
  cents: number,
  pct: number,
) => ({ id: `${kind}-${label}`, kind, label, cents, pct }) as const;
const FULL: FlowResponse = {
  period: period("2026-11"),
  sources: [node("PAYROLL", "Nómina", 200_000, 100)],
  uses: [
    node("GROUP", "Vivienda", 90_000, 45),
    node("GROUP", "Comida", 40_000, 20),
    node("LEFT", "Te quedan", 70_000, 35),
  ],
  incomeCents: 200_000,
  empty: false,
};
const EMPTY: FlowResponse = { ...FULL, sources: [], uses: [], incomeCents: 0, empty: true };

describe("Flujo", () => {
  it("dibuja las dos barras, dice la frase y lista cada bloque con nombre, importe y %", async () => {
    const { api } = fakeApi({ "GET /api/reports/flow": FULL });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    const card = await screen.findByTestId("flujo");
    expect(within(card).getByRole("heading", { name: "Adónde fue el dinero" })).toBeTruthy();
    const summary = card.querySelector(".flujo-resumen")?.textContent ?? "";
    expect(summary).toMatch(/^En noviembre \(1 nov – 30 nov\) entraron 2\.000,00/);
    expect(summary).toContain("Lo que más: Vivienda (45 %), Comida (20 %)");
    const svg = within(card).getByRole("img");
    expect(svg.getAttribute("aria-label")).toBe(summary);
    expect(card.querySelectorAll("rect.flujo-seg")).toHaveLength(4);
    expect(within(card).getByText("Te quedan")).toBeTruthy();
    expect(within(card).getAllByText("45 %").length).toBeGreaterThan(0);
  });

  it("«Te quedan» lleva rayas (patrón), no solo color", async () => {
    const { api } = fakeApi({ "GET /api/reports/flow": FULL });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    const card = await screen.findByTestId("flujo");
    const left = card.querySelector("rect.k-left");
    expect(left?.getAttribute("fill")).toMatch(/^url\(#rayas/);
    expect(card.querySelector("pattern")).toBeTruthy();
  });

  it("«Ver las cifras en lista» muestra una tabla con todos los bloques y se puede ocultar", async () => {
    const { api } = fakeApi({ "GET /api/reports/flow": FULL });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    const button = await screen.findByRole("button", { name: "Ver las cifras en lista" });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(1 + 2 + 1 + 3);
    expect(within(table).getByRole("columnheader", { name: "Importe" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ocultar la lista" }));
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("modo privado: los importes salen tapados, también en la etiqueta del dibujo", async () => {
    setAmountsHidden(true);
    const { api } = fakeApi({ "GET /api/reports/flow": FULL });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    const card = await screen.findByTestId("flujo");
    expect(card.textContent).toContain("••••");
    expect(card.textContent).not.toMatch(/2\.000,00/);
    expect(within(card).getByRole("img").getAttribute("aria-label")).toContain("importe oculto");
  });

  it("mes vacío: lo dice y ofrece ver el mes anterior, y volver", async () => {
    const { api, calls } = fakeApi({
      "GET /api/reports/flow": (q: unknown) =>
        (q as { month?: string } | undefined)?.month === "2026-10"
          ? { ...FULL, period: period("2026-10") }
          : EMPTY,
    });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    expect(await screen.findByText("Este mes no hay movimientos")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ver octubre" }));
    await screen.findByTestId("flujo");
    await waitFor(() => expect(screen.queryByText("Este mes no hay movimientos")).toBeNull());
    expect(calls.map((c) => c.body)).toEqual([{ month: "2026-11" }, { month: "2026-10" }]);
  });

  it("un mes pasado pide el suyo, no el de hoy (022)", async () => {
    const { api, calls } = fakeApi({ "GET /api/reports/flow": FULL });
    renderWithApi(<Flujo version="v" month="2026-08" />, api);
    await screen.findByTestId("flujo");
    expect(calls.map((c) => c.body)).toEqual([{ month: "2026-08" }]);
  });

  it("mes anterior también vacío: ofrece volver al actual", async () => {
    const { api } = fakeApi({ "GET /api/reports/flow": EMPTY });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Ver octubre" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ver noviembre" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Ver octubre" })).toBeTruthy());
  });

  it("si el servidor falla, no se pinta nada", async () => {
    const { api, calls } = fakeApi({ "GET /api/reports/flow": new Error("boom") });
    const { container } = renderWithApi(<Flujo version="v" month="2026-11" />, api);
    await waitFor(() => expect(calls).toHaveLength(1));
    await waitFor(() => expect(container.querySelector("[data-area=flujo]")).toBeNull());
  });

  it("mientras carga enseña un esqueleto oculto a los lectores", () => {
    const { api } = fakeApi({ "GET /api/reports/flow": FULL });
    const { container } = renderWithApi(<Flujo version="v" month="2026-11" />, api);
    expect(container.querySelector("[data-area=flujo][aria-hidden=true]")).toBeTruthy();
  });
});
