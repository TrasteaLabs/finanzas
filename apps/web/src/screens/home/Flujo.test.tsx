// @vitest-environment jsdom
/** «Adónde fue el dinero» del detalle del mes (encargo 010, P4; H17-H18; plegado en el 024). Datos inventados. */
import { setAmountsHidden } from "@finanzas/panel";
import type { FlowResponse } from "@finanzas/schema/api";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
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
  id = `${kind}-${label}`,
) => ({ id, kind, label, cents, pct }) as const;
const FULL: FlowResponse = {
  period: period("2026-11"),
  sources: [node("PAYROLL", "Nómina", 200_000, 100)],
  uses: [
    node("GROUP", "Vivienda", 90_000, 45, "group:casa"),
    node("GROUP", "Comida", 40_000, 20),
    node("LEFT", "Te quedan", 70_000, 35),
  ],
  incomeCents: 200_000,
  empty: false,
};
const EMPTY: FlowResponse = { ...FULL, sources: [], uses: [], incomeCents: 0, empty: true };

/** Lo despliega: hasta entonces no pide nada. */
const abrir = () => fireEvent.click(screen.getByRole("button", { name: "Adónde fue el dinero" }));

describe("Flujo", () => {
  it("sale plegado, sin pedir nada; al abrirlo pide el mes que se ve (022)", async () => {
    const { api, calls } = fakeApi({ "GET /api/reports/flow": FULL });
    renderWithApi(<Flujo version="v" month="2026-08" />, api);
    expect(screen.getByRole("heading", { name: "Adónde fue el dinero" })).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(calls).toHaveLength(0);
    abrir();
    await screen.findByRole("img");
    expect(calls.map((c) => c.body)).toEqual([{ month: "2026-08" }]);
    abrir();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("dos barras con sus rótulos, la frase, y cada bloque con nombre, importe y %", async () => {
    const { api } = fakeApi({ "GET /api/reports/flow": FULL });
    renderWithApi(<Flujo version="v" month="2026-11" tonos={new Map([["casa", "s0"]])} />, api);
    abrir();
    const dibujo = await screen.findByRole("img");
    const card = screen.getByTestId("flujo");
    const summary = card.querySelector(".flujo-resumen")?.textContent ?? "";
    expect(summary).toMatch(/^En noviembre \(1 nov – 30 nov\) entraron 2\.000,00/);
    expect(summary).toContain("Lo que más: Vivienda (45 %), Comida (20 %)");
    expect(dibujo.getAttribute("aria-label")).toBe(summary);
    expect(dibujo.querySelectorAll(".flujo-seg")).toHaveLength(4);
    expect(within(dibujo).getByText("Vivienda")).toBeTruthy();
    // El color de cada categoría es el de la gráfica de 12 meses; lo que queda, con rayas.
    expect([...dibujo.querySelectorAll(".flujo-seg")].map((e) => e.className)).toEqual([
      "flujo-seg k-payroll",
      "flujo-seg k-group s0",
      "flujo-seg k-group so",
      "flujo-seg k-left",
    ]);
    expect(within(card).getByText("45 %")).toBeTruthy();
    // Las cifras ya están a la vista: no hay otra lista que abrir.
    expect(within(card).getAllByRole("button")).toHaveLength(1);
  });

  it("sin ingresos: solo la frase, sin dibujo", async () => {
    const { api } = fakeApi({ "GET /api/reports/flow": { ...FULL, sources: [], incomeCents: 0 } });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    abrir();
    expect(await screen.findByText(/no entró nada/)).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByText("Lo que entró")).toBeNull();
  });

  it("modo privado: los importes salen tapados, también en la etiqueta del dibujo", async () => {
    setAmountsHidden(true);
    const { api } = fakeApi({ "GET /api/reports/flow": FULL });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    abrir();
    const dibujo = await screen.findByRole("img");
    const card = screen.getByTestId("flujo");
    expect(card.textContent).toContain("••••");
    expect(card.textContent).not.toMatch(/2\.000,00/);
    expect(dibujo.getAttribute("aria-label")).toContain("importe oculto");
  });

  it("mes vacío: lo dice y ofrece ver el mes anterior; si también lo está, volver", async () => {
    const { api, calls } = fakeApi({ "GET /api/reports/flow": EMPTY });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    abrir();
    expect(await screen.findByText("Este mes no hay movimientos")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ver octubre" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ver noviembre" }));
    expect(await screen.findByRole("button", { name: "Ver octubre" })).toBeTruthy();
    expect(calls.map((c) => c.body).slice(0, 2)).toEqual([
      { month: "2026-11" },
      { month: "2026-10" },
    ]);
  });

  it("si el servidor falla, dice la causa y deja reintentar", async () => {
    const { api } = fakeApi({ "GET /api/reports/flow": new Error("boom") });
    renderWithApi(<Flujo version="v" month="2026-11" />, api);
    abrir();
    expect(await screen.findByText(/No he podido traerlo \(boom\)/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });
});
