// @vitest-environment jsdom
/**
 * Ajustes de avisos (encargo 008, P3; H14): nueve tipos y el resumen, ventana, cifras y validación.
 * La portada de Ajustes y sus páginas (021): que nada de lo de antes se pierda.
 */
import { GOAL_TEXTS } from "@finanzas/panel";
import { type AlertSettings, DEFAULT_ALERT_SETTINGS } from "@finanzas/schema";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ApiRequestError } from "../api";
import { PrivacyProvider } from "../privacy";
import { fakeApi, renderWithApi } from "../testUtils";
import { month, payday } from "./bills/test-data";
import { AjustesAsistente, AjustesAvisos, AjustesCuentas, AjustesPlan, Settings } from "./Settings";

const mine = (over: Partial<AlertSettings> = {}): AlertSettings => ({
  ...DEFAULT_ALERT_SETTINGS,
  ...over,
});

const saved = (body: unknown) => body as AlertSettings;

/** La sección «Asistente» (009) también carga su perfil: aquí no es lo que se prueba. */
const ASSISTANT = {
  "GET /api/assistant/profile": {
    written: null,
    updatedAt: null,
    generated: {},
    text: "Perfil de prueba.",
  },
};

/** El plan (techo, 010 P3): lo carga el grupo «Techo de gasto del mes». */
const PLAN = {
  shared: null,
  candidates: [],
  goals: [],
  cap: {
    on: false,
    cents: null,
    suggestedCents: 80_000,
    spentCents: 0,
    leftCents: 0,
    pct: 0,
    state: "OK",
    daysLeft: 20,
    perDayCents: null,
    period: {
      month: "2026-11",
      from: "2026-11-01",
      to: "2026-11-30",
      kind: "CALENDAR",
      late: false,
      expectedOn: null,
      note: null,
    },
  },
};

/** «El mes empieza» (010) también carga sus ajustes y el periodo: aquí no es lo que se prueba. */
const PERIODO = {
  // «Mi nómina» (023) lee la nómina de los recibos.
  "GET /api/bills": month(),
  // «Cuentas» (019) carga las cuentas: aquí no es lo que se prueba.
  "GET /api/setup": { state: "DONE", start: null, accounts: [], archived: [] },
  "GET /api/plan": PLAN,
  "GET /api/settings/app": {
    monthStart: "DAY_1",
    sharedAccountId: null,
    spendCap: { on: false, cents: null },
  },
  "GET /api/period": {
    month: "2026-11",
    from: "2026-11-01",
    to: "2026-11-30",
    kind: "CALENDAR",
    late: false,
    expectedOn: null,
    note: null,
  },
};

describe("Ajustes de avisos", () => {
  it("cargando: esqueleto; error al cargar: la causa y «Reintentar» vuelve a pedir", async () => {
    let fail = true;
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": () => {
        if (fail) {
          fail = false;
          return new Error("No se pudo");
        }
        return DEFAULT_ALERT_SETTINGS;
      },
    });
    const { container } = renderWithApi(<AjustesAvisos />, api);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No se pudo");
    await userEvent.click(
      within(alert.parentElement as HTMLElement).getByRole("button", { name: "Reintentar" }),
    );
    await screen.findByRole("switch", { name: /Gasto fuera de ritmo/ });
    expect(calls.filter((c) => c.key === "GET /api/alerts/settings")).toHaveLength(2);
  });

  it("los nueve tipos y el resumen son interruptores con su palabra «Activado» o «Apagado»", async () => {
    const off = mine({ enabled: { ...DEFAULT_ALERT_SETTINGS.enabled, IDLE_MONEY: false } });
    const { api } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": off,
    });
    renderWithApi(<AjustesAvisos />, api);
    await screen.findByRole("switch", { name: /Gasto fuera de ritmo/ });
    const switches = screen
      .getAllByRole("switch")
      .filter((el) => !/Modo privado|Techo de gasto del mes/.test(el.textContent ?? ""));
    expect(switches).toHaveLength(10);
    const idle = screen.getByRole("switch", { name: /Dinero parado/ });
    expect(idle.getAttribute("aria-checked")).toBe("false");
    expect(idle.textContent).toContain("Apagado");
    const pace = screen.getByRole("switch", { name: /Gasto fuera de ritmo/ });
    expect(pace.getAttribute("aria-checked")).toBe("true");
    expect(pace.textContent).toContain("Activado");
  });

  it("apagar un tipo con el teclado guarda al momento los ajustes completos, sin botón (024)", async () => {
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
      "PUT /api/alerts/settings": (b: unknown) => b,
    });
    renderWithApi(<AjustesAvisos />, api);
    const pace = await screen.findByRole("switch", { name: /Gasto fuera de ritmo/ });
    pace.focus();
    await userEvent.keyboard(" ");
    expect(pace.getAttribute("aria-checked")).toBe("false");
    const put = calls.find((c) => c.key === "PUT /api/alerts/settings");
    expect(saved(put?.body).enabled.PACE).toBe(false);
    expect(saved(put?.body).enabled.BILL_LATE).toBe(true);
    expect(saved(put?.body).maxPerDay).toBe(DEFAULT_ALERT_SETTINGS.maxPerDay);
    await screen.findByText("Guardado");
    expect(screen.queryByRole("button", { name: "Guardar" })).toBeNull();
  });

  it("una ventana vacía se rechaza con su frase y no se manda", async () => {
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
    });
    renderWithApi(<AjustesAvisos />, api);
    const to = await screen.findByLabelText("Hasta");
    fireEvent.change(to, { target: { value: "08:00" } });
    fireEvent.blur(to);
    expect(await screen.findByText(/La ventana está vacía/)).toBeTruthy();
    expect(to.getAttribute("aria-invalid")).toBe("true");
    expect(calls.some((c) => c.key.startsWith("PUT"))).toBe(false);
  });

  it("un importe de 0 se rechaza con su frase y no se manda", async () => {
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
    });
    renderWithApi(<AjustesAvisos />, api);
    const amount = await screen.findByLabelText(/Importe mínimo/);
    fireEvent.change(amount, { target: { value: "0" } });
    fireEvent.blur(amount);
    expect(await screen.findByText(/El importe tiene que ser mayor que 0/)).toBeTruthy();
    expect(calls.some((c) => c.key.startsWith("PUT"))).toBe(false);
  });

  it("los importes se escriben en euros y se mandan en céntimos", async () => {
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
      "PUT /api/alerts/settings": (b: unknown) => b,
    });
    renderWithApi(<AjustesAvisos />, api);
    const amount = await screen.findByLabelText(/Importe mínimo/);
    expect((amount as HTMLInputElement).value).toBe("5000");
    fireEvent.change(amount, { target: { value: "7500,50" } });
    fireEvent.blur(amount);
    const put = calls.find((c) => c.key === "PUT /api/alerts/settings");
    expect(saved(put?.body).idle.minCents).toBe(750_050);
  });

  it("«7.500» en un importe de Avisos son 7500 €, no 7,50 €", async () => {
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
      "PUT /api/alerts/settings": (b: unknown) => b,
    });
    renderWithApi(<AjustesAvisos />, api);
    const amount = await screen.findByLabelText(/Importe mínimo/);
    fireEvent.change(amount, { target: { value: "7.500" } });
    fireEvent.blur(amount);
    const put = calls.find((c) => c.key === "PUT /api/alerts/settings");
    expect(saved(put?.body).idle.minCents).toBe(750_000);
  });

  it("«Volver al valor por defecto» de un grupo solo toca ese grupo", async () => {
    const custom = mine({ maxPerDay: 3, idle: { minCents: 900_000, days: 30 } });
    const { api } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": custom,
    });
    renderWithApi(<AjustesAvisos />, api);
    const max = (await screen.findByLabelText(/Máximo al día/)) as HTMLInputElement;
    expect(max.value).toBe("3");
    await userEvent.click(
      screen.getByRole("button", { name: "Volver al valor por defecto: Cuándo te aviso" }),
    );
    expect(max.value).toBe(String(DEFAULT_ALERT_SETTINGS.maxPerDay));
    // El de dinero parado no se ha tocado.
    expect((screen.getByLabelText(/Días sin moverse/) as HTMLInputElement).value).toBe("30");
  });

  it("un 400 del servidor deja su frase en el campo", async () => {
    const { api } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
      "PUT /api/alerts/settings": () =>
        new ApiRequestError(400, "Petición no válida", {
          "weekly.from":
            "La hora del resumen tiene que caer dentro de la ventana de notificaciones.",
        }),
    });
    renderWithApi(<AjustesAvisos />, api);
    const resumen = await screen.findByRole("switch", { name: /Resumen de la semana/ });
    await userEvent.click(resumen);
    expect(await screen.findByText(/La hora del resumen tiene que caer dentro/)).toBeTruthy();
    expect(screen.queryByText("Guardado")).toBeNull();
    expect(resumen.getAttribute("aria-checked")).toBe("true");
  });

  it("si falla el guardado sin campos, lo dice y no pierde lo escrito", async () => {
    const { api } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
      "PUT /api/alerts/settings": () =>
        new ApiRequestError(0, "No se puede conectar con el servidor."),
    });
    renderWithApi(<AjustesAvisos />, api);
    const max = (await screen.findByLabelText(/Máximo al día/)) as HTMLInputElement;
    fireEvent.change(max, { target: { value: "2" } });
    fireEvent.blur(max);
    expect((await screen.findByRole("alert")).textContent).toContain("No se puede conectar");
    expect(max.value).toBe("2");
  });

  it("los porcentajes de préstamo se escriben separados por comas y no pueden repetirse", async () => {
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
    });
    renderWithApi(<AjustesAvisos />, api);
    const pcts = await screen.findByLabelText(/Porcentajes de préstamo/);
    expect((pcts as HTMLInputElement).value).toBe("25, 50, 75, 100");
    fireEvent.change(pcts, { target: { value: "25, 25" } });
    fireEvent.blur(pcts);
    expect(await screen.findByText(/no pueden repetirse/)).toBeTruthy();
    expect(calls.some((c) => c.key.startsWith("PUT"))).toBe(false);
  });

  const montar = (put: unknown = (b: unknown) => b) => {
    const f = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
      "PUT /api/alerts/settings": put,
    });
    renderWithApi(<AjustesAvisos />, f.api);
    const puts = () => f.calls.filter((c) => c.key === "PUT /api/alerts/settings");
    return { puts };
  };

  it("si falla el servidor, dice la causa y el interruptor vuelve a lo guardado (024)", async () => {
    montar(new ApiRequestError(500, "El servidor no pudo guardar."));
    const pace = await screen.findByRole("switch", { name: /Gasto fuera de ritmo/ });
    await userEvent.click(pace);
    expect((await screen.findByRole("alert")).textContent).toContain("no pudo guardar");
    expect(pace.getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText("Guardado")).toBeNull();
  });

  it("un campo a medias que no vale no impide guardar un interruptor (024)", async () => {
    const { puts } = montar();
    const max = await screen.findByLabelText(/Máximo al día/);
    fireEvent.change(max, { target: { value: "9" } });
    fireEvent.blur(max);
    expect(await screen.findByText("Entre 1 y 5 avisos al día.")).toBeTruthy();
    expect(puts()).toHaveLength(0);
    await userEvent.click(screen.getByRole("switch", { name: /Gasto fuera de ritmo/ }));
    expect(puts()).toHaveLength(1);
    expect(saved(puts()[0]?.body).enabled.PACE).toBe(false);
    expect(saved(puts()[0]?.body).maxPerDay).toBe(DEFAULT_ALERT_SETTINGS.maxPerDay);
    expect(screen.getByText("Entre 1 y 5 avisos al día.")).toBeTruthy();
  });

  it("salir de un campo sin cambiarlo no manda nada; Enter guarda (024)", async () => {
    const { puts } = montar();
    const max = await screen.findByLabelText(/Máximo al día/);
    fireEvent.blur(max);
    expect(puts()).toHaveLength(0);
    fireEvent.change(max, { target: { value: "4" } });
    expect(puts()).toHaveLength(0);
    fireEvent.keyDown(max, { key: "Enter" });
    expect(puts()).toHaveLength(1);
    expect(saved(puts()[0]?.body).maxPerDay).toBe(4);
  });

  it("los guardados van de uno en uno y gana el último estado (024)", async () => {
    const soltar: (() => void)[] = [];
    const { puts } = montar((b: unknown) => new Promise((ok) => soltar.push(() => ok(b))));
    const pace = await screen.findByRole("switch", { name: /Gasto fuera de ritmo/ });
    await userEvent.click(pace);
    await userEvent.click(screen.getByRole("switch", { name: /Dinero parado/ }));
    await userEvent.click(pace);
    expect(puts()).toHaveLength(1);
    soltar[0]?.();
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(saved(puts()[1]?.body).enabled.PACE).toBe(true);
    expect(saved(puts()[1]?.body).enabled.IDLE_MONEY).toBe(false);
    soltar[1]?.();
    expect(await screen.findByText("Guardado")).toBeTruthy();
    expect(puts()).toHaveLength(2);
  });

  it("el día del resumen es una lista con los siete días", async () => {
    const { api } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
    });
    renderWithApi(<AjustesAvisos />, api);
    const day = (await screen.findByLabelText("Día")) as HTMLSelectElement;
    expect(Array.from(day.options).map((o) => o.text)).toEqual([
      "Lunes",
      "Martes",
      "Miércoles",
      "Jueves",
      "Viernes",
      "Sábado",
      "Domingo",
    ]);
    expect(day.value).toBe("1");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Avisos" })).toBeTruthy());
  });
});

describe("Ajustes: «El mes empieza» y «Modo privado» (010, H22)", () => {
  const routes = {
    ...ASSISTANT,
    ...PERIODO,
    "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
  };

  it("el modo privado es una fila con interruptor en la portada, sin página (024)", async () => {
    const { api } = fakeApi(routes);
    const plan = renderWithApi(<AjustesPlan />, api);
    expect(await screen.findByRole("region", { name: "El mes empieza" })).toBeTruthy();
    plan.unmount();
    renderWithApi(
      <PrivacyProvider>
        <Settings />
      </PrivacyProvider>,
      api,
    );
    const modo = screen.getByRole("switch", { name: /Modo privado/ });
    expect(modo.getAttribute("aria-checked")).toBe("false");
    expect(modo.textContent).toContain("Apagado");
    await userEvent.click(modo);
    expect(modo.getAttribute("aria-checked")).toBe("true");
    expect(modo.textContent).toContain("Activado");
    await userEvent.click(modo);
  });

  it("cambiar a «El día que cobro» guarda y vuelve a leer el mes", async () => {
    let settings: unknown = PERIODO["GET /api/settings/app"];
    const { api, calls } = fakeApi({
      ...routes,
      "GET /api/settings/app": () => settings,
      "PUT /api/settings/app": (b: unknown) => {
        settings = { ...(settings as object), ...(b as object) };
        return settings;
      },
    });
    renderWithApi(<AjustesPlan />, api);
    const radio = await screen.findByRole("radio", { name: "El día que cobro" });
    await userEvent.click(radio);
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PUT /api/settings/app")?.body).toEqual({
        monthStart: "PAYDAY",
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getByRole("radio", { name: "El día que cobro" }) as HTMLInputElement).checked,
      ).toBe(true),
    );
    expect(calls.filter((c) => c.key === "GET /api/period").length).toBeGreaterThan(1);
  });

  it("«Mi nómina» sale siempre: se cambia, se vuelve a la automática y se relee el mes (023)", async () => {
    const user = userEvent.setup();
    let bills = month();
    const { api, calls } = fakeApi({
      ...routes,
      "GET /api/bills": () => bills,
      "GET /api/bills/payday-candidates": {
        candidates: [
          {
            key: "OTRA",
            name: "Otra empresa inventada",
            lastOn: "2026-11-02",
            lastCents: 90_000,
            count: 3,
            payroll: true,
          },
        ],
      },
      "PUT /api/bills/payday": () => {
        bills = month({ payday: { ...payday, chosen: true } });
        return { ok: true };
      },
      "DELETE /api/bills/payday": { ok: true },
    });
    renderWithApi(<AjustesPlan />, api);
    const zona = await screen.findByRole("region", { name: "Mi nómina" });
    expect(await within(zona).findByText(/Cobras el viernes 4 dic \(estimada\)/)).toBeTruthy();
    expect(zona.textContent).toContain("Es la automática.");
    const lecturas = calls.filter((c) => c.key === "GET /api/period").length;
    await user.click(within(zona).getByRole("button", { name: "Cambiar mi nómina" }));
    await user.click(await within(zona).findByRole("button", { name: /Otra empresa inventada/ }));
    expect(calls.find((c) => c.key === "PUT /api/bills/payday")?.body).toEqual({ key: "OTRA" });
    await waitFor(() => expect(zona.textContent).toContain("La has elegido tú."));
    await waitFor(() =>
      expect(calls.filter((c) => c.key === "GET /api/period").length).toBeGreaterThan(lecturas),
    );
    await user.click(within(zona).getByRole("button", { name: "Volver a la automática" }));
    expect(calls.some((c) => c.key === "DELETE /api/bills/payday")).toBe(true);
  });

  it("sin nómina: «Elegir mi nómina», y «El mes empieza» no repite el botón (023)", async () => {
    const { api } = fakeApi({
      ...routes,
      "GET /api/bills": month({ payday: null, free: null }),
      "GET /api/period": { ...PERIODO["GET /api/period"], note: "NO_PAYDAY" },
    });
    renderWithApi(<AjustesPlan />, api);
    expect(await screen.findByRole("button", { name: "Elegir mi nómina" })).toBeTruthy();
    expect(screen.getByText("Aún no sé cuándo cobras.")).toBeTruthy();
    expect(await screen.findByTestId("mes-resultante")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Marcar mi nómina" })).toBeNull();
  });
});

describe("Ajustes: la portada (021)", () => {
  const PORTADA = {
    "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
    "GET /api/accounts": {
      accounts: [
        { id: "a", name: "Cuenta A", type: "ASSET", iban: null, imported: true },
        { id: "b", name: "Cuenta B", type: "ASSET", iban: null, imported: true },
      ],
    },
    "GET /api/bank/status": {
      configured: true,
      connections: [
        {
          aspsp: "bbva",
          name: "BBVA",
          country: "ES",
          label: null,
          status: "ACTIVE",
          validUntil: "2027-02-12T10:00:00.000Z",
          daysLeft: 60,
          lastSyncAt: null,
          lastSyncOk: null,
          lastError: null,
          authorizingSince: null,
          accounts: [],
          unlinkedAccounts: [],
        },
      ],
      authorizing: [],
      runs: [],
      lastSync: null,
    },
  };

  it("dos grupos con sus entradas, cada una con lo que hay dentro, su estado y su enlace", async () => {
    const { api } = fakeApi(PORTADA);
    renderWithApi(<Settings />, api);
    expect(await screen.findByTestId("estado-cuentas")).toBeTruthy();
    const zonas = [...document.querySelectorAll(".ajustes-zona")];
    expect(zonas.map((z) => z.querySelector("h3")?.textContent)).toEqual(["Tu dinero", "La app"]);
    const enlaces = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(enlaces).toEqual([
      "#/ajustes/cuentas",
      "#/banco",
      "#/importar",
      "#/categorias",
      "#/ajustes/plan",
      "#/ajustes/avisos",
      "#/ajustes/asistente",
    ]);
    expect(screen.getByTestId("estado-cuentas").textContent).toBe("2 cuentas");
    await waitFor(() =>
      expect(screen.getByTestId("estado-bancos").textContent).toBe("BBVA hasta el 12 feb"),
    );

    await waitFor(() =>
      expect(screen.getByTestId("estado-avisos").textContent).toMatch(/encendidos, de/),
    );
    const bancos = screen.getByRole("navigation", { name: "Tu dinero" });
    expect(within(bancos).getByRole("link", { name: /Bancos/ })).toBeTruthy();
  });

  it("si una petición falla, esa entrada se queda con su texto y las demás siguen", async () => {
    const { api } = fakeApi({
      ...PORTADA,
      "GET /api/bank/status": new ApiRequestError(502, "No contesta"),
    });
    renderWithApi(<Settings />, api);
    expect(await screen.findByTestId("estado-cuentas")).toBeTruthy();
    expect(screen.queryByTestId("estado-bancos")).toBeNull();
    expect(
      screen.getByText("Conectar un banco para que traiga los movimientos solo."),
    ).toBeTruthy();
  });

  it("sin el banco configurado, lo dice", async () => {
    const { api } = fakeApi({
      ...PORTADA,
      "GET /api/bank/status": {
        configured: false,
        connections: [],
        authorizing: [],
        runs: [],
        lastSync: null,
      },
    });
    renderWithApi(<Settings />, api);
    expect((await screen.findByTestId("estado-bancos")).textContent).toBe(
      "Sin configurar en el servidor",
    );
  });

  it("no se pierde ningún ajuste de antes: cada uno está en su página", async () => {
    const { api } = fakeApi({ ...ASSISTANT, ...PERIODO, ...PORTADA });
    const paginas: Array<[React.ReactElement, string, string[]]> = [
      [<AjustesPlan key="p" />, "El mes y el techo", ["El mes empieza", "Techo de gasto del mes"]],
      [<AjustesCuentas key="c" />, "Cuentas", ["Tus cuentas"]],
      [
        <AjustesAvisos key="a" />,
        "Avisos",
        ["Qué te aviso", "Cuándo te aviso", "Dinero parado", "Hitos", "Resumen de la semana"],
      ],
    ];
    for (const [ui, titulo, regiones] of paginas) {
      const view = renderWithApi(ui, api);
      expect(screen.getByRole("heading", { name: titulo, level: 2 })).toBeTruthy();
      expect(screen.getByRole("link", { name: "Volver a Ajustes" }).getAttribute("href")).toBe(
        "#/ajustes",
      );
      for (const r of regiones) expect(await screen.findByRole("region", { name: r })).toBeTruthy();
      view.unmount();
    }
    const plan = renderWithApi(<AjustesPlan />, api);
    expect(await screen.findByRole("heading", { name: GOAL_TEXTS.sharedTitle })).toBeTruthy();
    plan.unmount();
    renderWithApi(<AjustesAsistente />, api);
    expect(await screen.findByRole("button", { name: "Guardar lo del asistente" })).toBeTruthy();
  });
});

describe("Ajustes: «Techo de gasto del mes» (010 P3, H14)", () => {
  const routes = { ...ASSISTANT, ...PERIODO, "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS };

  it("«Usar la media» pone la sugerencia y guarda el techo encendido", async () => {
    const { api, calls } = fakeApi({
      ...routes,
      "PUT /api/settings/app": PERIODO["GET /api/settings/app"],
    });
    renderWithApi(<AjustesPlan />, api);
    await userEvent.click(await screen.findByRole("button", { name: /Usar la media/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PUT /api/settings/app")?.body).toEqual({
        spendCap: { on: true, cents: 80_000 },
      }),
    );
    expect(await screen.findByText("Guardado.")).toBeTruthy();
  });

  it("guardar un importe lo manda en céntimos; uno que no es importe da su frase y no guarda", async () => {
    const { api, calls } = fakeApi({
      ...routes,
      "PUT /api/settings/app": PERIODO["GET /api/settings/app"],
    });
    renderWithApi(<AjustesPlan />, api);
    const field = await screen.findByLabelText("Importe del techo (€)");
    await userEvent.type(field, "abc");
    await userEvent.click(screen.getByRole("button", { name: "Guardar techo" }));
    expect((await screen.findByRole("alert")).textContent).toContain("mayor que 0");
    expect(calls.some((c) => c.key === "PUT /api/settings/app")).toBe(false);
    await userEvent.clear(field);
    await userEvent.type(field, "450,50");
    await userEvent.click(screen.getByRole("button", { name: "Guardar techo" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PUT /api/settings/app")?.body).toEqual({
        spendCap: { on: true, cents: 45_050 },
      }),
    );
  });

  it("«7.500» en el techo son 7500 €", async () => {
    const { api, calls } = fakeApi({
      ...routes,
      "PUT /api/settings/app": PERIODO["GET /api/settings/app"],
    });
    renderWithApi(<AjustesPlan />, api);
    await userEvent.type(await screen.findByLabelText("Importe del techo (€)"), "7.500");
    await userEvent.click(screen.getByRole("button", { name: "Guardar techo" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PUT /api/settings/app")?.body).toEqual({
        spendCap: { on: true, cents: 750_000 },
      }),
    );
  });

  it("encender sin importe pide el importe; con el techo encendido, apagar lo guarda", async () => {
    const on = { ...PLAN, cap: { ...PLAN.cap, on: true, cents: 50_000, suggestedCents: null } };
    const { api, calls } = fakeApi({
      ...routes,
      "GET /api/plan": on,
      "PUT /api/settings/app": PERIODO["GET /api/settings/app"],
    });
    renderWithApi(<AjustesPlan />, api);
    const sw = await screen.findByRole("switch", { name: /Techo de gasto del mes/ });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(sw);
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PUT /api/settings/app")?.body).toEqual({
        spendCap: { on: false, cents: 50_000 },
      }),
    );
  });

  it("con el techo encendido enseña su línea de estado; apagado, no", async () => {
    const on = { ...PLAN, cap: { ...PLAN.cap, on: true, cents: 50_000, spentCents: 20_000 } };
    const first = fakeApi({ ...routes, "GET /api/plan": on });
    const view = renderWithApi(<AjustesPlan />, first.api);
    const line = await screen.findByTestId("techo");
    expect(line.textContent).toMatch(/Llevas .*200,00.* de .*500,00.* · quedan 20 días/);
    view.unmount();
    const second = fakeApi({ ...routes });
    renderWithApi(<AjustesPlan />, second.api);
    await screen.findByRole("switch", { name: /Techo de gasto del mes/ });
    expect(screen.queryByTestId("techo")).toBeNull();
  });

  it("encender con el campo vacío y sin sugerencia: pide el importe", async () => {
    const none = { ...PLAN, cap: { ...PLAN.cap, suggestedCents: null } };
    const { api, calls } = fakeApi({ ...routes, "GET /api/plan": none });
    renderWithApi(<AjustesPlan />, api);
    await userEvent.click(await screen.findByRole("switch", { name: /Techo de gasto del mes/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("importe del techo");
    expect(calls.some((c) => c.key === "PUT /api/settings/app")).toBe(false);
  });

  it("si el servidor rechaza, sale su frase", async () => {
    const { api } = fakeApi({
      ...routes,
      "PUT /api/settings/app": new Error("No se pudo guardar"),
    });
    renderWithApi(<AjustesPlan />, api);
    await userEvent.click(await screen.findByRole("button", { name: /Usar la media/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo guardar");
  });
});
