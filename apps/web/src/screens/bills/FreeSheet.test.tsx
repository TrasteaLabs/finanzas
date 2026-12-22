// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fakeApi, renderWithApi } from "../../testUtils";
import { FreeSheet } from "./FreeSheet";
import { free, payday } from "./test-data";

const NB = " ";

const candidates = {
  candidates: [
    {
      key: "BETA",
      name: "Empresa beta",
      lastOn: "2026-11-06",
      lastCents: 230_000,
      count: 2,
      payroll: true,
    },
    {
      key: "ALFA",
      name: "Empresa alfa",
      lastOn: "2026-07-31",
      lastCents: 210_000,
      count: 12,
      payroll: true,
    },
  ],
};

function open(
  props: Partial<Parameters<typeof FreeSheet>[0]> = {},
  routes: Record<string, unknown> = {},
) {
  const f = fakeApi({ "GET /api/bills/payday-candidates": candidates, ...routes });
  const onChanged = vi.fn();
  const onClose = vi.fn();
  renderWithApi(
    <FreeSheet
      free={free}
      payday={payday as never}
      onChanged={onChanged}
      onClose={onClose}
      {...props}
    />,
    f.api,
  );
  return { ...f, onChanged, onClose };
}

describe("libre hasta la nómina: el desglose (H8)", () => {
  it("saldo − recibos − cuotas − a tus cuentas = libre, sin contar el día a día", () => {
    open();
    expect(screen.getByRole("dialog", { name: "Libre hasta la nómina" })).toBeTruthy();
    expect(screen.getByText("Saldo de hoy")).toBeTruthy();
    expect(screen.getAllByText(`2.257,10${NB}€`)).toHaveLength(2);
    expect(screen.getByText("Recibos")).toBeTruthy();
    expect(screen.getByText("A tus cuentas")).toBeTruthy();
    // Las cuotas valen cero: esa línea no sale.
    expect(screen.queryByText("Préstamos")).toBeNull();
    expect(screen.getByText(/^Tus otras cuentas y el gasto del día a día/)).toBeTruthy();
    expect(screen.getByText(/^De hoy al viernes 4 dic, cuando espero que cobres/)).toBeTruthy();
  });

  it("nómina retrasada: lo dice", () => {
    open({ payday: { ...payday, late: true } as never });
    expect(screen.getByText(/La nómina se retrasa/)).toBeTruthy();
  });

  it("«Esa no es mi nómina» enseña los ingresos y elegir uno lo guarda", async () => {
    const user = userEvent.setup();
    const t = open({}, { "PUT /api/bills/payday": { ok: true } });
    await user.click(screen.getByRole("button", { name: "Esa no es mi nómina" }));
    await user.click(await screen.findByRole("button", { name: /Empresa alfa.*Último cobro/ }));
    expect(t.calls.find((c) => c.key === "PUT /api/bills/payday")?.body).toEqual({ key: "ALFA" });
    expect(t.onChanged).toHaveBeenCalled();
    expect(t.onClose).toHaveBeenCalled();
  });

  it("si ya está elegida a mano, se puede volver a la automática", async () => {
    const user = userEvent.setup();
    const t = open(
      { payday: { ...payday, chosen: true } as never },
      { "DELETE /api/bills/payday": { ok: true } },
    );
    await user.click(screen.getByRole("button", { name: "Volver a la automática" }));
    expect(t.calls.some((c) => c.key === "DELETE /api/bills/payday")).toBe(true);
  });

  it("al elegir nómina salen primero los de categoría Nómina, aunque otros sean más recientes", async () => {
    const other = {
      key: "OTRO",
      name: "Ingreso suelto",
      lastOn: "2026-11-10",
      lastCents: 5_000,
      count: 1,
      payroll: false,
    };
    open(
      { free: null, payday: null },
      { "GET /api/bills/payday-candidates": { candidates: [other, ...candidates.candidates] } },
    );
    await screen.findByRole("button", { name: /Empresa beta/ });
    const names = screen
      .getAllByRole("button", { name: /Último cobro/ })
      .map((b) => b.textContent ?? "");
    expect(names[0]).toMatch(/Empresa beta/);
    expect(names[2]).toMatch(/Ingreso suelto/);
  });

  it("sin ingresos en el libro, la elección dice que no hay entre qué elegir", async () => {
    open({ free: null, payday: null }, { "GET /api/bills/payday-candidates": { candidates: [] } });
    expect(await screen.findByText(/Todavía no hay ingresos entre los que elegir/)).toBeTruthy();
  });

  it("sin nómina: sin cifra y directo a elegirla; un error se enseña", async () => {
    const user = userEvent.setup();
    open({ free: null, payday: null }, { "PUT /api/bills/payday": new Error("No va.") });
    expect(screen.getByText(/Aún no sé cuándo cobras/)).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: /Empresa beta.*Último cobro/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("No va.");
  });

  it("con nómina pero sin saldo: dice que no sabe el saldo", () => {
    open({ free: null });
    expect(screen.getByText("No sé el saldo de esa cuenta.")).toBeTruthy();
  });
});
