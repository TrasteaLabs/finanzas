// @vitest-environment jsdom
/** Ajustes de avisos (encargo 008, P3; H14): nueve tipos y el resumen, ventana, cifras y validación. */
import { type AlertSettings, DEFAULT_ALERT_SETTINGS } from "@finanzas/schema";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ApiRequestError } from "../api";
import { fakeApi, renderWithApi } from "../testUtils";
import { Settings } from "./Settings";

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
    const { container } = renderWithApi(<Settings />, api);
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
    renderWithApi(<Settings />, api);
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

  it("apagar un tipo con el teclado y guardar manda los ajustes completos", async () => {
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
      "PUT /api/alerts/settings": (b: unknown) => b,
    });
    renderWithApi(<Settings />, api);
    const pace = await screen.findByRole("switch", { name: /Gasto fuera de ritmo/ });
    pace.focus();
    await userEvent.keyboard(" ");
    expect(pace.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    const put = calls.find((c) => c.key === "PUT /api/alerts/settings");
    expect(saved(put?.body).enabled.PACE).toBe(false);
    expect(saved(put?.body).enabled.BILL_LATE).toBe(true);
    expect(saved(put?.body).maxPerDay).toBe(DEFAULT_ALERT_SETTINGS.maxPerDay);
    await screen.findByText("Guardado");
  });

  it("una ventana vacía se rechaza con su frase y no se manda", async () => {
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
    });
    renderWithApi(<Settings />, api);
    const to = await screen.findByLabelText("Hasta");
    fireEvent.change(to, { target: { value: "08:00" } });
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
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
    renderWithApi(<Settings />, api);
    const amount = await screen.findByLabelText(/Importe mínimo/);
    fireEvent.change(amount, { target: { value: "0" } });
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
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
    renderWithApi(<Settings />, api);
    const amount = await screen.findByLabelText(/Importe mínimo/);
    expect((amount as HTMLInputElement).value).toBe("5000");
    fireEvent.change(amount, { target: { value: "7500,50" } });
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    const put = calls.find((c) => c.key === "PUT /api/alerts/settings");
    expect(saved(put?.body).idle.minCents).toBe(750_050);
  });

  it("«Volver al valor por defecto» de un grupo solo toca ese grupo", async () => {
    const custom = mine({ maxPerDay: 3, idle: { minCents: 900_000, days: 30 } });
    const { api } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": custom,
    });
    renderWithApi(<Settings />, api);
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
    renderWithApi(<Settings />, api);
    await screen.findByRole("switch", { name: /Resumen de la semana/ });
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText(/La hora del resumen tiene que caer dentro/)).toBeTruthy();
    expect(screen.queryByText("Guardado")).toBeNull();
  });

  it("si falla el guardado sin campos, lo dice y no pierde lo escrito", async () => {
    const { api } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
      "PUT /api/alerts/settings": () =>
        new ApiRequestError(0, "No se puede conectar con el servidor."),
    });
    renderWithApi(<Settings />, api);
    const max = (await screen.findByLabelText(/Máximo al día/)) as HTMLInputElement;
    fireEvent.change(max, { target: { value: "2" } });
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se puede conectar");
    expect(max.value).toBe("2");
  });

  it("los porcentajes de préstamo se escriben separados por comas y no pueden repetirse", async () => {
    const { api, calls } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
    });
    renderWithApi(<Settings />, api);
    const pcts = await screen.findByLabelText(/Porcentajes de préstamo/);
    expect((pcts as HTMLInputElement).value).toBe("25, 50, 75, 100");
    fireEvent.change(pcts, { target: { value: "25, 25" } });
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText(/no pueden repetirse/)).toBeTruthy();
    expect(calls.some((c) => c.key.startsWith("PUT"))).toBe(false);
  });

  it("el día del resumen es una lista con los siete días", async () => {
    const { api } = fakeApi({
      ...ASSISTANT,
      ...PERIODO,
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
    });
    renderWithApi(<Settings />, api);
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
    await waitFor(() => expect(screen.getByRole("heading", { name: "Ajustes" })).toBeTruthy());
  });
});

describe("Ajustes: «El mes empieza» y «Privacidad» (010, H22)", () => {
  const routes = {
    ...ASSISTANT,
    ...PERIODO,
    "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
  };

  it("enseña los dos grupos, y el modo privado es un interruptor con su palabra", async () => {
    const { api } = fakeApi(routes);
    renderWithApi(<Settings />, api);
    expect(await screen.findByRole("region", { name: "El mes empieza" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Modo privado" })).toBeTruthy();
    const modo = screen.getByRole("switch", { name: /Modo privado/ });
    expect(modo.getAttribute("aria-checked")).toBe("false");
    expect(modo.textContent).toContain("Apagado");
  });

  it("va por zonas, en este orden, y «Datos» lleva a lo que salió del raíl (013)", async () => {
    const { api } = fakeApi(routes);
    renderWithApi(<Settings />, api);
    await screen.findByRole("region", { name: "El mes empieza" });
    const zonas = [...document.querySelectorAll(".ajustes-zona")];
    expect(zonas.map((z) => z.querySelector("h3")?.textContent)).toEqual([
      "Plan",
      "Cuentas",
      "Avisos",
      "Privacidad",
      "Datos",
      "Asistente",
    ]);
    const datos = screen.getByRole("navigation", { name: "Datos" });
    expect(
      within(datos)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["#/importar", "#/banco", "#/categorias", "#/movimientos"]);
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
    renderWithApi(<Settings />, api);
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
});

describe("Ajustes: «Techo de gasto del mes» (010 P3, H14)", () => {
  const routes = { ...ASSISTANT, ...PERIODO, "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS };

  it("«Usar la media» pone la sugerencia y guarda el techo encendido", async () => {
    const { api, calls } = fakeApi({
      ...routes,
      "PUT /api/settings/app": PERIODO["GET /api/settings/app"],
    });
    renderWithApi(<Settings />, api);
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
    renderWithApi(<Settings />, api);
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

  it("encender sin importe pide el importe; con el techo encendido, apagar lo guarda", async () => {
    const on = { ...PLAN, cap: { ...PLAN.cap, on: true, cents: 50_000, suggestedCents: null } };
    const { api, calls } = fakeApi({
      ...routes,
      "GET /api/plan": on,
      "PUT /api/settings/app": PERIODO["GET /api/settings/app"],
    });
    renderWithApi(<Settings />, api);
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
    const view = renderWithApi(<Settings />, first.api);
    const line = await screen.findByTestId("techo");
    expect(line.textContent).toMatch(/Llevas .*200,00.* de .*500,00.* · quedan 20 días/);
    view.unmount();
    const second = fakeApi({ ...routes });
    renderWithApi(<Settings />, second.api);
    await screen.findByRole("switch", { name: /Techo de gasto del mes/ });
    expect(screen.queryByTestId("techo")).toBeNull();
  });

  it("encender con el campo vacío y sin sugerencia: pide el importe", async () => {
    const none = { ...PLAN, cap: { ...PLAN.cap, suggestedCents: null } };
    const { api, calls } = fakeApi({ ...routes, "GET /api/plan": none });
    renderWithApi(<Settings />, api);
    await userEvent.click(await screen.findByRole("switch", { name: /Techo de gasto del mes/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("importe del techo");
    expect(calls.some((c) => c.key === "PUT /api/settings/app")).toBe(false);
  });

  it("si el servidor rechaza, sale su frase", async () => {
    const { api } = fakeApi({
      ...routes,
      "PUT /api/settings/app": new Error("No se pudo guardar"),
    });
    renderWithApi(<Settings />, api);
    await userEvent.click(await screen.findByRole("button", { name: /Usar la media/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo guardar");
  });
});
