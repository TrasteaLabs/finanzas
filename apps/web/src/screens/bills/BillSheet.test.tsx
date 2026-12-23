// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fakeApi, renderWithApi } from "../../testUtils";
import { BillSheet } from "./BillSheet";
import { detail, paid, phone, row } from "./test-data";

function open(r = phone(), routes: Record<string, unknown> = {}, others = [paid(), r]) {
  const f = fakeApi({ "GET /api/bills/tel": detail(), ...routes });
  const onChanged = vi.fn();
  const onClose = vi.fn();
  renderWithApi(
    <BillSheet row={r} others={others} onChanged={onChanged} onClose={onClose} />,
    f.api,
  );
  return { ...f, onChanged, onClose };
}

describe("hoja de un recibo (H3, H5, H6)", () => {
  it("estado con fecha, periodo y media, la subida con su porcentaje y la gráfica con su resumen", async () => {
    open();
    expect(await screen.findByText(/Pendiente, vence el 26 nov/)).toBeTruthy();
    expect(screen.getByText(/Cada mes · media 40,90/)).toBeTruthy();
    expect(screen.getByText(/Sube: de 39,90.* a 42,90.* desde el 26 oct \(\+7,5/)).toBeTruthy();
    const chart = screen.getByRole("img", {
      name: /Últimos 3 cargos de Movitel telecom: entre 39,90/,
    });
    expect(chart.querySelectorAll("i")).toHaveLength(4); // 3 cargos + el esperado
    expect(chart.querySelector("i.prev")).toBeTruthy();
    expect(screen.getByText(/Últimos cargos/)).toBeTruthy();
  });

  it("un recibo pagado no pinta barra esperada; uno variable dice el rango", async () => {
    open(paid({ id: "tel", variable: true, minCents: 3000, maxCents: 4000 }), {
      "GET /api/bills/tel": detail({
        status: "PAID",
        paidCents: 3500,
        paidOn: "2026-11-01",
        change: null,
        changes: [],
        variable: true,
        minCents: 3000,
        maxCents: 4000,
      }),
    });
    expect(await screen.findByText(/entre 30,00.* y 40,00/)).toBeTruthy();
    expect(screen.getByRole("img").querySelector("i.prev")).toBeNull();
  });

  it("Parar recibo lo para y cierra", async () => {
    const user = userEvent.setup();
    const t = open(phone(), { "PATCH /api/bills/tel": detail() });
    await user.click(await screen.findByRole("button", { name: "Parar recibo" }));
    expect(t.calls.find((c) => c.key === "PATCH /api/bills/tel")?.body).toEqual({ paused: true });
    expect(t.onChanged).toHaveBeenCalled();
    expect(t.onClose).toHaveBeenCalled();
  });

  it("«Cambiar» manda solo lo que cambia y el título pasa al nombre nuevo (024)", async () => {
    const user = userEvent.setup();
    let name = "Movitel telecom";
    const t = open(phone(), {
      "GET /api/bills/tel": () => detail({ name }),
      "PATCH /api/bills/tel": (b: { name?: string }) => {
        name = b.name ?? name;
        return detail({ name });
      },
    });
    await user.click(await screen.findByRole("button", { name: "Cambiar" }));
    const guardar = screen.getByRole("button", { name: "Guardar" }) as HTMLButtonElement;
    expect(guardar.disabled).toBe(true);
    await user.selectOptions(screen.getByLabelText("Cada cuánto"), "ANNUAL");
    await user.click(guardar);
    await waitFor(() => expect(t.onChanged).toHaveBeenCalledTimes(1));
    const campo = () => screen.findByLabelText("Nombre");
    // Guardado: el formulario se cierra y la hoja sigue.
    await waitFor(() => expect(screen.queryByLabelText("Nombre")).toBeNull());
    await user.click(await screen.findByRole("button", { name: "Cambiar" }));
    await user.clear(await campo());
    expect((screen.getByRole("button", { name: "Guardar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    await user.type(await campo(), "Móvil");
    await user.selectOptions(screen.getByLabelText("Cada cuánto"), "MONTHLY");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByRole("dialog", { name: "Móvil" })).toBeTruthy();
    expect(t.calls.filter((c) => c.key === "PATCH /api/bills/tel").map((c) => c.body)).toEqual([
      { period: "ANNUAL" },
      { name: "Móvil" },
    ]);
    expect(t.onClose).not.toHaveBeenCalled();
  });

  it("Reactivar manda paused: false", async () => {
    const user = userEvent.setup();
    const t = open(phone({ status: "STOPPED" }), {
      "GET /api/bills/tel": detail({ status: "STOPPED" }),
      "PATCH /api/bills/tel": detail(),
    });
    await user.click(await screen.findByRole("button", { name: "Reactivar" }));
    expect(t.calls.find((c) => c.key === "PATCH /api/bills/tel")?.body).toEqual({ paused: false });
  });

  it("Reactivar uno que se paró solo dice por qué sigue parado y no cierra la hoja (024)", async () => {
    const user = userEvent.setup();
    const t = open(phone({ status: "STOPPED" }), {
      "GET /api/bills/tel": detail({ status: "STOPPED" }),
      "PATCH /api/bills/tel": detail({ status: "STOPPED" }),
    });
    await user.click(await screen.findByRole("button", { name: "Reactivar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("hace tiempo que no llega");
    expect(t.onClose).not.toHaveBeenCalled();
  });

  it("«No es un recibo» lo quita y lo descarta", async () => {
    const user = userEvent.setup();
    const t = open(phone(), { "DELETE /api/bills/tel?dismiss=1": { ok: true } });
    await user.click(await screen.findByRole("button", { name: "No es un recibo" }));
    expect(t.calls.some((c) => c.key === "DELETE /api/bills/tel?dismiss=1")).toBe(true);
  });

  it("«Es el mismo que otro» une este en el elegido", async () => {
    const user = userEvent.setup();
    const t = open(phone(), { "POST /api/bills/gym/merge": detail() });
    await user.click(await screen.findByRole("button", { name: "Es el mismo que otro" }));
    expect((screen.getByRole("button", { name: "Unir" }) as HTMLButtonElement).disabled).toBe(true);
    await user.selectOptions(screen.getByRole("combobox", { name: "El otro recibo" }), "gym");
    await user.click(screen.getByRole("button", { name: "Unir" }));
    expect(t.calls.find((c) => c.key === "POST /api/bills/gym/merge")?.body).toEqual({
      otherId: "tel",
    });
  });

  it("sin otros recibos no ofrece unir; un error de la acción se enseña y no cierra", async () => {
    const user = userEvent.setup();
    const t = open(phone(), { "PATCH /api/bills/tel": new Error("No he podido.") }, [phone()]);
    expect(await screen.findByRole("button", { name: "Parar recibo" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Es el mismo que otro" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Parar recibo" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No he podido.");
    expect(t.onClose).not.toHaveBeenCalled();
  });

  it("una cuota de préstamo es de solo lectura y lleva a Patrimonio", () => {
    const t = open(
      row({
        id: "loan:h",
        kind: "LOAN",
        name: "Hipoteca de prueba",
        loanId: "h",
        expectedCents: 50_000,
        sharePct: 50,
      }),
    );
    expect(screen.getByText(/se gestiona en Patrimonio/)).toBeTruthy();
    expect(screen.getByText(/tu parte, el 50 %/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Abrir préstamo" }).getAttribute("href")).toBe(
      "#/prestamo/h",
    );
    expect(t.calls).toEqual([]);
  });

  it("«A tus cuentas» dice que no es gasto; un cargo de otro recibo se marca", async () => {
    open(row({ id: "tel", kind: "OWN_TRANSFER", name: "Traspaso" }), {
      "GET /api/bills/tel": detail({
        kind: "OWN_TRANSFER",
        charges: [{ entryId: "x", date: "2026-10-05", amountCents: 20_000, linked: false }],
      }),
    });
    expect(
      await screen.findByText(/No es gasto: es dinero que pasa a otra cuenta tuya/),
    ).toBeTruthy();
    expect(screen.getByText(/de otro recibo del mismo origen/)).toBeTruthy();
  });

  it("añadido a mano y precio que baja", async () => {
    open(phone(), {
      "GET /api/bills/tel": detail({
        origin: "MANUAL",
        averageCents: null,
        changes: [],
        change: { on: "2026-10-26", fromCents: 4290, toCents: 3990, direction: "DOWN" },
        charges: [],
      }),
    });
    expect(await screen.findByText(/añadido a mano/)).toBeTruthy();
    expect(screen.getByText(/Baja: de 42,90/)).toBeTruthy();
  });

  it("error al cargar la hoja", async () => {
    open(phone(), { "GET /api/bills/tel": new Error("Sin hoja.") });
    expect(await screen.findByText("Sin hoja.")).toBeTruthy();
  });
});

describe("hoja de un recibo: su categoría (014)", () => {
  const categories = [
    { id: "casa", name: "Casa", kind: "EXPENSE", color: "#336699", archived: false, position: 0 },
    { id: "ocio", name: "Ocio", kind: "EXPENSE", color: "#336699", archived: false, position: 1 },
  ] as never;

  it("dice la categoría y de dónde sale; elegir otra la guarda y «volver» la quita", async () => {
    const user = userEvent.setup();
    const f = fakeApi({
      "GET /api/bills/tel": detail({ categoryId: "casa", categoryManual: true }),
      "PATCH /api/bills/tel": detail({ categoryId: "ocio", categoryManual: true }),
    });
    renderWithApi(
      <BillSheet
        row={phone()}
        others={[]}
        categories={categories}
        onChanged={() => {}}
        onClose={() => {}}
      />,
      f.api,
    );
    expect((await screen.findByTestId("recibo-categoria")).textContent).toContain(
      "Casa · puesta a mano",
    );
    await user.type(screen.getByLabelText("Cambiar la categoría del recibo"), "oci{Enter}");
    await waitFor(() =>
      expect(f.calls.find((c) => c.key === "PATCH /api/bills/tel")?.body).toEqual({
        categoryId: "ocio",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Volver a la de sus cargos" }));
    await waitFor(() =>
      expect(f.calls.filter((c) => c.key === "PATCH /api/bills/tel")[1]?.body).toEqual({
        categoryId: null,
      }),
    );
  });
});
