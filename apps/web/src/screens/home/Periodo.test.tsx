// @vitest-environment jsdom
/** El chip del mes y «El mes empieza» (encargo 010, P2; H9, H22). Datos inventados. */
import type { Period } from "@finanzas/schema";
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, renderWithApi } from "../../testUtils";
import { ChipMes, entriesHref, MesEmpieza, PeriodoHoja } from "./Periodo";

afterEach(cleanup);

const payday: Period = {
  month: "2026-11",
  from: "2026-10-30",
  to: "2026-11-29",
  kind: "PAYDAY",
  late: false,
  expectedOn: null,
  note: null,
};
const SETTINGS = {
  monthStart: "PAYDAY",
  sharedAccountId: null,
  spendCap: { on: false, cents: null },
};

describe("ChipMes", () => {
  it("es un botón con el mes y su rango que abre la hoja", async () => {
    const open = vi.fn();
    const { api } = fakeApi({});
    renderWithApi(<ChipMes label="Noviembre · 30 oct – 29 nov" onOpen={open} />, api);
    await userEvent.click(screen.getByRole("button", { name: "Noviembre · 30 oct – 29 nov" }));
    expect(open).toHaveBeenCalledOnce();
  });
});

describe("MesEmpieza", () => {
  it("cambiar el ajuste guarda, vuelve a leer el periodo y avisa", async () => {
    let settings: unknown = { ...SETTINGS, monthStart: "DAY_1" };
    let period: unknown = { ...payday, kind: "CALENDAR", from: "2026-11-01", to: "2026-11-30" };
    const onChanged = vi.fn();
    const { api, calls } = fakeApi({
      "GET /api/settings/app": () => settings,
      "GET /api/period": () => period,
      "PUT /api/settings/app": (b: unknown) => {
        settings = { ...(settings as object), ...(b as object) };
        period = payday;
        return settings;
      },
    });
    renderWithApi(<MesEmpieza onChanged={onChanged} />, api);
    await screen.findByText("Ahora: Noviembre");
    await userEvent.click(screen.getByRole("radio", { name: "El día que cobro" }));
    await screen.findByText("Ahora: Noviembre · 30 oct – 29 nov");
    expect(calls.find((c) => c.key === "PUT /api/settings/app")?.body).toEqual({
      monthStart: "PAYDAY",
    });
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("un error al guardar se dice con su frase", async () => {
    const { api } = fakeApi({
      "GET /api/settings/app": SETTINGS,
      "GET /api/period": payday,
      "PUT /api/settings/app": new Error("No se pudo guardar"),
    });
    renderWithApi(<MesEmpieza />, api);
    await userEvent.click(await screen.findByRole("radio", { name: "El día 1" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo guardar");
  });

  it("sin nómina conocida: la frase y «Marcar mi nómina», que la elige y vuelve a leer", async () => {
    let period: unknown = { ...payday, kind: "CALENDAR", note: "NO_PAYDAY" };
    const onChanged = vi.fn();
    const { api, calls } = fakeApi({
      "GET /api/settings/app": SETTINGS,
      "GET /api/period": () => period,
      "GET /api/bills/payday-candidates": {
        candidates: [
          {
            key: "A",
            name: "Empresa A",
            lastOn: "2026-10-30",
            lastCents: 200_000,
            count: 4,
            payroll: true,
          },
          {
            key: "B",
            name: "Empresa B",
            lastOn: "2026-10-15",
            lastCents: 90_000,
            count: 2,
            payroll: false,
          },
        ],
      },
      "PUT /api/bills/payday": () => {
        period = payday;
        return { ok: true };
      },
    });
    renderWithApi(<MesEmpieza onChanged={onChanged} />, api);
    expect(
      await screen.findByText("Aún no sé cuál es tu nómina, así que uso el mes natural."),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Marcar mi nómina" }));
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Mi nómina" }), "B");
    await userEvent.click(screen.getByRole("button", { name: "Usar esta nómina" }));
    await screen.findByText("Ahora: Noviembre · 30 oct – 29 nov");
    expect(calls.find((c) => c.key === "PUT /api/bills/payday")?.body).toEqual({ key: "B" });
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("sin candidatas lo dice, y un error al pedirlas también", async () => {
    const noPay = { ...payday, kind: "CALENDAR", note: "NO_PAYDAY" };
    const { api } = fakeApi({
      "GET /api/settings/app": SETTINGS,
      "GET /api/period": noPay,
      "GET /api/bills/payday-candidates": { candidates: [] },
    });
    renderWithApi(<MesEmpieza />, api);
    await userEvent.click(await screen.findByRole("button", { name: "Marcar mi nómina" }));
    expect(await screen.findByText(/No encuentro ningún ingreso/)).toBeTruthy();
    cleanup();
    const bad = fakeApi({
      "GET /api/settings/app": SETTINGS,
      "GET /api/period": noPay,
      "GET /api/bills/payday-candidates": new Error("sin servidor"),
    });
    renderWithApi(<MesEmpieza />, bad.api);
    await userEvent.click(await screen.findByRole("button", { name: "Marcar mi nómina" }));
    expect((await screen.findByRole("alert")).textContent).toContain("sin servidor");
  });

  it("un error al elegir la nómina se dice", async () => {
    const noPay = { ...payday, kind: "CALENDAR", note: "NO_PAYDAY" };
    const { api } = fakeApi({
      "GET /api/settings/app": SETTINGS,
      "GET /api/period": noPay,
      "GET /api/bills/payday-candidates": {
        candidates: [
          {
            key: "A",
            name: "Empresa A",
            lastOn: "2026-10-30",
            lastCents: 1,
            count: 1,
            payroll: true,
          },
        ],
      },
      "PUT /api/bills/payday": new Error("No se pudo"),
    });
    renderWithApi(<MesEmpieza />, api);
    await userEvent.click(await screen.findByRole("button", { name: "Marcar mi nómina" }));
    await userEvent.click(await screen.findByRole("button", { name: "Usar esta nómina" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo");
  });

  it("nómina retrasada: dice que se esperaba y que el mes sigue abierto", async () => {
    const { api } = fakeApi({
      "GET /api/settings/app": SETTINGS,
      "GET /api/period": { ...payday, to: "2026-12-05", late: true, expectedOn: "2026-11-27" },
    });
    renderWithApi(<MesEmpieza />, api);
    expect(
      await screen.findByText("Se esperaba el viernes 27 nov; el mes sigue abierto."),
    ).toBeTruthy();
    expect(screen.getByTestId("mes-resultante").textContent).toContain("nómina retrasada");
  });
});

describe("PeriodoHoja", () => {
  it("lleva a los movimientos del periodo", async () => {
    const { api } = fakeApi({ "GET /api/settings/app": SETTINGS, "GET /api/period": payday });
    renderWithApi(
      <PeriodoHoja period={payday} onClose={() => undefined} onChanged={() => undefined} />,
      api,
    );
    const link = await screen.findByRole("link", { name: "Ver los movimientos del mes" });
    expect(link.getAttribute("href")).toBe("#/movimientos?desde=2026-10-30&hasta=2026-11-29");
    await waitFor(() => expect(entriesHref(payday)).toBe(link.getAttribute("href")));
  });
});
