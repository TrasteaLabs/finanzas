// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fakeApi, renderWithApi } from "../../testUtils";
import { Proposals } from "./Proposals";
import { detail, paid, proposal } from "./test-data";

const LUZ = proposal({
  key: "LUZ",
  bandCents: 0,
  name: "Luz",
  variable: true,
  minCents: 4800,
  maxCents: 7900,
  period: "BIMONTHLY",
});

function open(list = [proposal(), LUZ], routes: Record<string, unknown> = {}) {
  const f = fakeApi({ "GET /api/bills/proposals": list, ...routes });
  const onChanged = vi.fn();
  renderWithApi(<Proposals others={[paid()]} onChanged={onChanged} onClose={() => {}} />, f.api);
  return { ...f, onChanged };
}

describe("posibles recibos (H1-H3)", () => {
  it("una tarjeta por propuesta, con periodo, importe, nº de cargos y en qué se basa", async () => {
    open();
    expect(await screen.findByRole("article", { name: /Streamflix, cada mes/ })).toBeTruthy();
    expect(screen.getAllByText(/Basado en: 9 sep · 9 oct · 9 nov/)).toHaveLength(2);
    expect(screen.getByText(/Cada 2 meses · entre 48,00.* y 79,00/)).toBeTruthy();
  });

  it("Añadir crea el recibo y quita la tarjeta", async () => {
    const user = userEvent.setup();
    const t = open(undefined, { "POST /api/bills": detail() });
    await user.click((await screen.findAllByRole("button", { name: "Añadir" }))[0] as HTMLElement);
    expect(t.calls.find((c) => c.key === "POST /api/bills")?.body).toEqual({
      proposal: { key: "STREAMFLIX", bandCents: 999 },
    });
    expect(screen.queryByText("Streamflix")).toBeNull();
    expect(t.onChanged).toHaveBeenCalled();
  });

  it("«No es un recibo» la descarta y «Deshacer» la devuelve", async () => {
    const user = userEvent.setup();
    const t = open(undefined, {
      "POST /api/bills/proposals/dismiss": { ok: true },
      "POST /api/bills/proposals/undismiss": { ok: true },
    });
    await user.click(
      (await screen.findAllByRole("button", { name: "No es un recibo" }))[0] as HTMLElement,
    );
    expect(screen.queryByText("Streamflix")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Deshacer" }));
    expect(t.calls.some((c) => c.key === "POST /api/bills/proposals/undismiss")).toBe(true);
    expect(await screen.findByText("Streamflix")).toBeTruthy();
  });

  it("«Es el mismo que…» añade la propuesta y la une al recibo elegido", async () => {
    const user = userEvent.setup();
    const t = open(undefined, {
      "POST /api/bills": detail({ id: "nuevo" }),
      "POST /api/bills/gym/merge": detail(),
    });
    await user.click(
      (await screen.findAllByRole("button", { name: "Es el mismo que…" }))[0] as HTMLElement,
    );
    await user.selectOptions(screen.getByRole("combobox"), "gym");
    await user.click(screen.getByRole("button", { name: "Unir" }));
    expect(t.calls.find((c) => c.key === "POST /api/bills/gym/merge")?.body).toEqual({
      otherId: "nuevo",
    });
  });

  it("si falla la unión, el recibo ya creado se recarga y se enseña el error (no se duplica al reintentar)", async () => {
    const user = userEvent.setup();
    const t = open(undefined, {
      "POST /api/bills": detail({ id: "nuevo" }),
      "POST /api/bills/gym/merge": new Error("No pude unirlos."),
    });
    await user.click(
      (await screen.findAllByRole("button", { name: "Es el mismo que…" }))[0] as HTMLElement,
    );
    await user.selectOptions(screen.getByRole("combobox"), "gym");
    await user.click(screen.getByRole("button", { name: "Unir" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No pude unirlos.");
    expect(t.onChanged).toHaveBeenCalled();
    expect(screen.getAllByRole("article")).toHaveLength(1);
  });

  it("vacío", async () => {
    open([]);
    expect(await screen.findByText("No he visto nada nuevo que se repita.")).toBeTruthy();
  });

  it("un error al añadir se enseña", async () => {
    const user = userEvent.setup();
    open(undefined, { "POST /api/bills": new Error("Ya no existe.") });
    await user.click((await screen.findAllByRole("button", { name: "Añadir" }))[0] as HTMLElement);
    expect((await screen.findByRole("alert")).textContent).toBe("Ya no existe.");
  });

  it("un fallo al deshacer se enseña", async () => {
    const user = userEvent.setup();
    open(undefined, {
      "POST /api/bills/proposals/dismiss": { ok: true },
      "POST /api/bills/proposals/undismiss": new Error("No pude deshacer."),
    });
    await user.click(
      (await screen.findAllByRole("button", { name: "No es un recibo" }))[0] as HTMLElement,
    );
    await user.click(screen.getByRole("button", { name: "Deshacer" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No pude deshacer.");
  });
});
