// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { Pias, Vivienda } from "./ManualAsset";

const TODAY = new Date("2026-11-12T10:00:00Z");

/** Cifras de mentira: nada de esto es de nadie. */
const info = (over: Record<string, unknown> = {}) => ({
  target: "account:bbva-pias",
  valueCents: 71_340,
  asOf: "2026-11-03",
  stale: false,
  history: [],
  ...over,
});
const rule = (over: Record<string, unknown> = {}) => ({
  id: "tr_pias",
  pattern: "cuotas sucesivas",
  toAccountId: "bbva-pias",
  active: true,
  ...over,
});
const entry = (id: string, date: string, status: string, inferred = false) => ({
  id,
  type: "TRANSFER",
  status,
  effectiveDate: date,
  description: "APORT. PERIOD.",
  amountCents: 5_000,
  accountId: "bbva-pias",
  ...(inferred ? { inferred: true } : {}),
});
const piasRoutes = (over: Record<string, unknown> = {}) => ({
  "GET /api/valuations": info(),
  "GET /api/transfer-rules": {
    rules: [
      rule(),
      { ...rule(), id: "tr_inversion", pattern: "inversion", toAccountId: "myinvestor-cuenta" },
    ],
  },
  "GET /api/entries": {
    entries: [entry("e2", "2026-11-05", "POSTED", true), entry("e1", "2026-10-05", "RECONCILED")],
    nextCursor: null,
  },
  "PUT /api/valuations": info(),
  "PUT /api/transfer-rules/tr_pias": rule(),
  ...over,
});

describe("Pias", () => {
  it("el valor con su fecha, la regla y las últimas aportaciones con su estado en palabras", async () => {
    const { api } = fakeApi(piasRoutes());
    renderWithApi(<Pias today={TODAY} />, api);
    expect(await screen.findByRole("heading", { name: "Lo que valen hoy" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Volver a Patrimonio" }).getAttribute("href")).toBe(
      "#/patrimonio",
    );
    expect(screen.getByText(/valor del 03\/11\/2026 · lo escribiste tú/)).toBeTruthy();
    const list = await screen.findByRole("heading", { name: "Últimas aportaciones" });
    const section = list.closest("section") as HTMLElement;
    expect(within(section).getByText(/Esperando el extracto de los PIAS/)).toBeTruthy();
    expect(within(section).getByText(/Emparejada con el extracto/)).toBeTruthy();
    // La regla, en su hoja (024).
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    expect(screen.getByRole("heading", { name: "Regla de aportación" })).toBeTruthy();
    expect(screen.getByText(/«cuotas sucesivas»/)).toBeTruthy();
  });

  it("sin valor a mano dice que es el saldo de lo aportado", async () => {
    const { api } = fakeApi(
      piasRoutes({ "GET /api/valuations": info({ asOf: null, valueCents: 5_000 }) }),
    );
    renderWithApi(<Pias today={TODAY} />, api);
    expect(await screen.findByText(/aún no has puesto el valor que ves en BBVA/)).toBeTruthy();
  });

  it("un valor de más de 35 días sale con su aviso amarillo y los días", async () => {
    const { api } = fakeApi(
      piasRoutes({ "GET /api/valuations": info({ asOf: "2026-10-02", stale: true }) }),
    );
    renderWithApi(<Pias today={TODAY} />, api);
    expect(
      await screen.findByText("Este valor tiene 41 días. Mira la app de BBVA y ponlo al día."),
    ).toBeTruthy();
  });

  it("guardar el valor que ves en BBVA: lo manda con su fecha y lo dice (con el teclado)", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(piasRoutes());
    renderWithApi(<Pias today={TODAY} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Actualizar" }));
    const value = screen.getByLabelText("Valor que ves en BBVA (€)") as HTMLInputElement;
    expect(screen.getByText(/no cuenta como ingreso ni gasto del mes/)).toBeTruthy();
    await user.clear(value);
    await user.type(value, "6.700,50");
    value.focus();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText("A fecha de"));
    await user.click(screen.getByRole("button", { name: "Guardar el valor" }));
    await screen.findByText("Valor guardado.");
    expect(calls.find((c) => c.key === "PUT /api/valuations")?.body).toEqual({
      target: "account:bbva-pias",
      valueCents: 670_050,
      asOf: "2026-11-12",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("un valor mal escrito o una fecha de mañana no llaman a la API", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(piasRoutes());
    renderWithApi(<Pias today={TODAY} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Actualizar" }));
    const value = screen.getByLabelText("Valor que ves en BBVA (€)");
    await user.clear(value);
    await user.type(value, "mucho");
    await user.click(screen.getByRole("button", { name: "Guardar el valor" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Escribe el valor/);
    await user.clear(value);
    await user.type(value, "100");
    fireEvent.change(screen.getByLabelText("A fecha de"), { target: { value: "2026-11-13" } });
    // El campo de fecha lleva `max` = hoy: el navegador no deja enviar una fecha de mañana.
    await user.click(screen.getByRole("button", { name: "Guardar el valor" }));
    expect(calls.some((c) => c.key === "PUT /api/valuations")).toBe(false);
  });

  it("la regla: el interruptor la apaga y avisa de qué pasa; el texto se guarda con su botón", async () => {
    const user = userEvent.setup();
    let active = true;
    const { api, calls } = fakeApi(
      piasRoutes({
        "GET /api/transfer-rules": () => ({ rules: [rule({ active })] }),
        "PUT /api/transfer-rules/tr_pias": (b: { active?: boolean; pattern?: string }) => {
          if (b.active !== undefined) active = b.active;
          return rule({ active, ...(b.pattern ? { pattern: b.pattern } : {}) });
        },
      }),
    );
    renderWithApi(<Pias today={TODAY} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    const toggle = screen.getByRole("switch", { name: "Regla activa" });
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    expect((toggle as HTMLInputElement).checked).toBe(true);
    await user.click(toggle);
    await screen.findByText("Regla desactivada.");
    await screen.findByText(/La regla de aportación está apagada/);
    expect(calls.find((c) => c.key === "PUT /api/transfer-rules/tr_pias")?.body).toEqual({
      active: false,
    });
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    const save = screen.getByRole("button", { name: "Guardar la regla" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const pattern = screen.getByLabelText("Concepto del cargo");
    await user.clear(pattern);
    await user.type(pattern, "aportacion mensual");
    expect(save.disabled).toBe(false);
    await user.click(save);
    await screen.findByText("Regla guardada.");
    expect(
      calls.filter((c) => c.key === "PUT /api/transfer-rules/tr_pias").map((c) => c.body),
    ).toContainEqual({
      pattern: "aportacion mensual",
    });
  });

  it("sin aportaciones lo dice; sin la regla de los PIAS no hay nada que configurar", async () => {
    const { api } = fakeApi(
      piasRoutes({
        "GET /api/entries": { entries: [], nextCursor: null },
        "GET /api/transfer-rules": { rules: [] },
      }),
    );
    renderWithApi(<Pias today={TODAY} />, api);
    expect(await screen.findByText("Aún no hay aportaciones a los PIAS.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Configurar" })).toBeNull();
  });

  it("un error del servidor se enseña", async () => {
    const { api } = fakeApi(
      piasRoutes({
        "PUT /api/valuations": new Error("La fecha del valor no puede ser de mañana."),
      }),
    );
    renderWithApi(<Pias today={TODAY} />, api);
    const user = userEvent.setup();
    fireEvent.click(await screen.findByRole("button", { name: "Actualizar" }));
    const value = screen.getByLabelText("Valor que ves en BBVA (€)");
    await user.clear(value);
    await user.type(value, "100");
    await user.click(screen.getByRole("button", { name: "Guardar el valor" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "La fecha del valor no puede ser de mañana.",
    );
  });

  it("si no se pueden leer los datos, dice la causa con «Reintentar»", async () => {
    const { api } = fakeApi(
      piasRoutes({ "GET /api/valuations": new Error("El servidor de casa no contesta.") }),
    );
    renderWithApi(<Pias today={TODAY} />, api);
    expect(await screen.findByText(/no contesta/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Reintentar" }).length).toBeGreaterThan(0);
  });
});

/** Tu parte de la casa (022): sin decirla, la del préstamo. */
const patrimonio = (over: Record<string, unknown> = {}) => ({
  netCents: 1,
  assetsCents: 1,
  debtsCents: 0,
  assets: [
    {
      id: "home",
      kind: "HOME",
      name: "Vivienda",
      valueCents: 10_750_000,
      fullValueCents: 21_500_000,
      sharePct: 50,
      asOf: "2026-03-14",
      stale: false,
      note: null,
      loanIds: ["hipoteca"],
      ...over,
    },
  ],
  loans: [],
  paidOff: [],
  missingPending: [],
  previousNetCents: null,
  dataAt: "2026-11-12T10:00:00.000Z",
});
const ajustes = (homeSharePct: number | null = null) => ({
  monthStart: "DAY_1",
  sharedAccountId: null,
  spendCap: { on: false, cents: null },
  start: null,
  homeSharePct,
});
const PARTE = { "GET /api/net-worth": patrimonio(), "GET /api/settings/app": ajustes() };

describe("Vivienda", () => {
  const home = (over: Record<string, unknown> = {}) => ({
    target: "home",
    valueCents: 21_500_000,
    asOf: "2026-03-14",
    stale: false,
    history: [],
    ...over,
  });
  const sola = (over: Record<string, unknown> = {}) => ({
    enabled: false,
    region: null,
    base: { valueCents: 21_500_000, asOf: "2026-03-14" },
    quarter: null,
    waitingBaseQuarter: false,
    lastCheck: null,
    ...over,
  });

  it("con valor: la cifra con su fecha y el formulario para cambiarla", async () => {
    const { api } = fakeApi({
      ...PARTE,
      "GET /api/valuations": home(),
      "GET /api/home-estimate": sola(),
    });
    renderWithApi(<Vivienda today={TODAY} />, api);
    expect(await screen.findByRole("heading", { name: "Lo que vale la casa" })).toBeTruthy();
    expect(screen.getByText(/valor del 14\/03\/2026 · lo escribiste tú/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Volver a Patrimonio" }).getAttribute("href")).toBe(
      "#/patrimonio",
    );
    expect(screen.queryByText(/más de 12 meses/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Actualizar" }));
    expect((screen.getByLabelText("Valor de la casa (€)") as HTMLInputElement).value).toBe(
      "215000,00",
    );
  });

  it("con más de 12 meses sale el aviso", async () => {
    const { api } = fakeApi({
      ...PARTE,
      "GET /api/valuations": home({ asOf: "2025-10-09", stale: true }),
      "GET /api/home-estimate": sola(),
    });
    renderWithApi(<Vivienda today={TODAY} />, api);
    expect(
      await screen.findByText(
        "Este valor tiene más de 12 meses (399 días). Revísalo cuando puedas.",
      ),
    ).toBeTruthy();
  });

  it("tu parte: dice de dónde sale, se cambia y se puede volver a la del préstamo", async () => {
    const user = userEvent.setup();
    let set: number | null = null;
    const { api, calls } = fakeApi({
      "GET /api/valuations": home(),
      "GET /api/home-estimate": sola(),
      "GET /api/net-worth": () => patrimonio({ sharePct: set ?? 50 }),
      "GET /api/settings/app": () => ajustes(set),
      "PUT /api/settings/app": (b: { homeSharePct: number | null }) => {
        set = b.homeSharePct;
        return ajustes(set);
      },
    });
    renderWithApi(<Vivienda today={TODAY} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    expect(
      await screen.findByText(/Cuento el 50.%, tu misma parte del préstamo al que va unida/),
    ).toBeTruthy();
    const field = screen.getByLabelText("¿Qué parte de la casa es tuya? (%)");
    await user.clear(field);
    await user.type(field, "0");
    await user.click(screen.getByRole("button", { name: "Guardar mi parte" }));
    expect(screen.getByRole("alert").textContent).toMatch(/de 1 a 100/);
    await user.clear(field);
    await user.type(field, "30");
    await user.click(screen.getByRole("button", { name: "Guardar mi parte" }));
    await screen.findByText("Tu parte está guardada.");
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    expect(await screen.findByText(/Cuento el 30.%, como me has dicho/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Usar la del préstamo" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    expect(await screen.findByText(/tu misma parte del préstamo/)).toBeTruthy();
    expect(calls.filter((c) => c.key === "PUT /api/settings/app").map((c) => c.body)).toEqual([
      { homeSharePct: 30 },
      { homeSharePct: null },
    ]);
  });

  it("sin valor no pone 0 €: lo pide con un solo botón y lo guarda", async () => {
    const user = userEvent.setup();
    let state: unknown = home({ valueCents: null, asOf: null });
    const { api, calls } = fakeApi({
      ...PARTE,
      "GET /api/valuations": () => state,
      "GET /api/home-estimate": sola({ base: null }),
      "PUT /api/valuations": () => {
        state = home({ valueCents: 21_500_000 });
        return state;
      },
    });
    renderWithApi(<Vivienda today={TODAY} />, api);
    expect(await screen.findByText(/Aún no me has dicho cuánto vale la casa/)).toBeTruthy();
    expect(screen.queryByText(/0,00/)).toBeNull();
    const ask = screen.getByRole("button", { name: "Poner el valor" });
    ask.focus();
    expect(document.activeElement).toBe(ask);
    await user.click(ask);
    await user.type(screen.getByLabelText("Valor de la casa (€)"), "215000");
    await user.click(screen.getByRole("button", { name: "Guardar el valor" }));
    await screen.findByText("Valor guardado.");
    expect(calls.find((c) => c.key === "PUT /api/valuations")?.body).toEqual({
      target: "home",
      valueCents: 21_500_000,
      asOf: "2026-11-12",
    });
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Lo que vale la casa" })).toBeTruthy(),
    );
  });

  it("estimada: dice de dónde sale la cifra y no avisa de valor viejo", async () => {
    const { api } = fakeApi({
      ...PARTE,
      "GET /api/valuations": home({
        valueCents: 23_000_000,
        asOf: "2026-06-30",
        source: "ESTIMATED",
        quarter: "2026T2",
      }),
      "GET /api/home-estimate": sola({ enabled: true, region: "madrid", quarter: "2026T2" }),
    });
    renderWithApi(<Vivienda today={TODAY} />, api);
    expect(
      await screen.findByText(
        "Estimado con el índice de precios de vivienda del INE, 2.º trimestre de 2026",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/más de 12 meses/)).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    expect(await screen.findByText(/Comunidad de Madrid/)).toBeTruthy();
    expect(screen.getByText("Último trimestre usado: 2.º trimestre de 2026.")).toBeTruthy();
  });

  it("«Actualizar sola»: pide comunidad, enciende con el valor de partida y dice qué pasó", async () => {
    const user = userEvent.setup();
    let estado = sola();
    const { api, calls } = fakeApi({
      ...PARTE,
      "GET /api/valuations": home(),
      "GET /api/home-estimate": () => estado,
      "PUT /api/home-estimate": () => {
        estado = sola({ enabled: true, region: "galicia", quarter: "2026T3" });
        return estado;
      },
    });
    renderWithApi(<Vivienda today={TODAY} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    await user.click(await screen.findByRole("button", { name: "Actualizar sola" }));
    // Viene relleno con el último valor a mano.
    expect((screen.getByLabelText("Valor de partida (€)") as HTMLInputElement).value).toBe(
      "215000,00",
    );
    expect((screen.getByLabelText("Con fecha de") as HTMLInputElement).value).toBe("2026-03-14");
    await user.click(screen.getByRole("button", { name: "Encender" }));
    expect(screen.getByRole("alert").textContent).toBe("Elige la comunidad autónoma.");
    await user.selectOptions(screen.getByLabelText("Comunidad autónoma"), "galicia");
    await user.click(screen.getByRole("button", { name: "Encender" }));
    expect(
      await screen.findByText("Encendida. Valor estimado con el 3.er trimestre de 2026."),
    ).toBeTruthy();
    // El valor de partida es el mismo que ya había: no se vuelve a guardar.
    expect(calls.find((c) => c.key === "PUT /api/home-estimate")?.body).toEqual({
      enabled: true,
      region: "galicia",
    });
  });

  it("con otro valor de partida, lo manda; y se puede apagar", async () => {
    const user = userEvent.setup();
    let estado = sola();
    const { api, calls } = fakeApi({
      ...PARTE,
      "GET /api/valuations": home(),
      "GET /api/home-estimate": () => estado,
      "PUT /api/home-estimate": (body: unknown) => {
        const on = (body as { enabled: boolean }).enabled;
        estado = on
          ? sola({
              enabled: true,
              region: "rioja",
              lastCheck: { date: "2026-11-12", ok: false, error: "No se pudo hablar con el INE." },
            })
          : sola({ region: "rioja" });
        return estado;
      },
    });
    renderWithApi(<Vivienda today={TODAY} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    await user.click(await screen.findByRole("button", { name: "Actualizar sola" }));
    const valor = screen.getByLabelText("Valor de partida (€)");
    await user.clear(valor);
    await user.type(valor, "180000");
    fireEvent.change(screen.getByLabelText("Con fecha de"), { target: { value: "2019-06-01" } });
    await user.selectOptions(screen.getByLabelText("Comunidad autónoma"), "rioja");
    await user.click(screen.getByRole("button", { name: "Encender" }));
    expect(await screen.findByText(/El INE no ha contestado/)).toBeTruthy();
    expect(calls.find((c) => c.key === "PUT /api/home-estimate")?.body).toEqual({
      enabled: true,
      region: "rioja",
      base: { valueCents: 18_000_000, asOf: "2019-06-01" },
    });
    expect(await screen.findByText(/no se pudo actualizar/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Configurar" }));
    await user.click(await screen.findByRole("button", { name: "Apagar" }));
    expect(await screen.findByText("Apagada: el valor se queda como está.")).toBeTruthy();
    expect(calls.filter((c) => c.key === "PUT /api/home-estimate").at(-1)?.body).toEqual({
      enabled: false,
    });
  });
});
