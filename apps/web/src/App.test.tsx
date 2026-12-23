// @vitest-environment jsdom
import { DEFAULT_ALERT_SETTINGS } from "@finanzas/schema";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "./App";
import { type Api, ApiRequestError, tokenStore } from "./api";

afterEach(cleanup);

/** Un panel sin movimientos (Inicio enseña su estado vacío). */
const EMPTY_PANEL = {
  today: "2026-11-07",
  month: "2026-11",
  dataAsOf: null,
  balance: {
    totalCents: 0,
    previousCloseCents: null,
    previousCloseDate: null,
    excludesInvestments: true,
    investmentsPriceDate: null,
  },
  accounts: [],
  history: [],
  incomeExpense: { incomeCents: 0, expenseCents: 0, previous: null },
  groups: [],
  recent: [],
  reviewPendingCount: 0,
  investments: null,
};

/** Lo que dice `/api/setup` (018): por defecto, el arranque ya está hecho. */
let setupResponse: unknown = { state: "DONE", start: null, accounts: [] };

/** Los avisos importantes que dice `/api/alerts` en la api falsa (`null`: no lo simula). */
let alertsImportant: number | null = null;

/** Api falsa que solo acepta `validToken`; con otro avisa como la real (401). */
function factoryWith(validToken: string) {
  return (getToken: () => string | null, onUnauthorized: () => void) =>
    ({
      get: async (path: string) => {
        if (getToken() !== validToken) {
          onUnauthorized();
          throw new ApiRequestError(401, "El token no es válido.");
        }
        if (path === "/api/bank/status")
          return {
            configured: false,
            connections: [],
            authorizing: [],
            mismatches: [],
            recentRuns: [],
          };
        if (path === "/api/review")
          return {
            uncategorized: [],
            pending: [],
            transfers: [],
            matches: [],
            notifications: [],
            months: [{ month: "2026-11", count: 3 }],
            decisions: 3,
            total: 3,
          };
        if (path === "/api/panel") return EMPTY_PANEL;
        if (path === "/api/stats/review-rate") return [];
        if (path === "/api/proposals") return { entries: [], rules: [] };
        if (path === "/api/reports/flow")
          return {
            period: {
              month: "2026-11",
              from: "2026-11-01",
              to: "2026-11-30",
              kind: "CALENDAR",
              late: false,
              expectedOn: null,
              note: null,
            },
            sources: [],
            uses: [],
            incomeCents: 0,
            empty: true,
          };
        if (path === "/api/reports/month")
          return {
            month: "2026-11",
            period: {
              month: "2026-11",
              from: "2026-11-01",
              to: "2026-11-30",
              kind: "CALENDAR",
              late: false,
              expectedOn: null,
              note: null,
            },
            months: ["2026-11"],
            totalCents: 0,
            normalCents: null,
            incomeCents: 0,
            categories: [],
          };
        if (path === "/api/alerts/settings") return DEFAULT_ALERT_SETTINGS;
        if (path === "/api/alerts" && alertsImportant !== null)
          return {
            open: [],
            recent: [],
            importantCount: alertsImportant,
            lastRunAt: null,
            allOff: false,
          };
        if (path === "/api/fund")
          return {
            position: {
              fundId: "fidelity-msci-world",
              isin: "IE00BYX5NX33",
              name: "Fondo de prueba",
              unitsE6: 0,
              plannedUnitsE6: 0,
              contributedCents: 0,
              plannedCents: 0,
              price: null,
              valueCents: null,
              gainCents: null,
              gainBasisPoints: null,
              pendingPriceCount: 0,
              lastStatementDate: null,
            },
            rule: null,
            planned: [],
          };
        if (path === "/api/dashboard")
          return { month: "2026-11", categories: [], totals: { expenseCents: 0, incomeCents: 0 } };
        if (path === "/api/transfer-rules") return { rules: [] };
        if (path === "/api/valuations")
          return { target: "home", valueCents: null, asOf: null, stale: false, history: [] };
        if (path === "/api/entries") return { entries: [], nextCursor: null };
        if (path === "/api/categories") return { categories: [] };
        if (path === "/api/accounts") return { accounts: [] };
        if (path === "/api/setup") return setupResponse;
        if (path === "/api/settings/app")
          return {
            monthStart: "DAY_1",
            sharedAccountId: null,
            spendCap: { on: false, cents: null },
          };
        if (path === "/api/plan")
          return {
            shared: null,
            candidates: [],
            goals: [],
            cap: {
              on: false,
              cents: null,
              suggestedCents: null,
              spentCents: 0,
              leftCents: 0,
              pct: 0,
              state: "OK",
              daysLeft: 10,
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
        if (path === "/api/period")
          return {
            month: "2026-11",
            from: "2026-11-01",
            to: "2026-11-30",
            kind: "CALENDAR",
            late: false,
            expectedOn: null,
            note: null,
          };
        if (path === "/api/net-worth")
          return {
            netCents: 0,
            assetsCents: 0,
            debtsCents: 0,
            assets: [],
            loans: [],
            paidOff: [],
            missingPending: [],
            previousNetCents: null,
            dataAt: "2026-11-07T06:02:00.000Z",
          };
        if (path === "/api/loans/hipoteca-de-prueba") throw new Error("No existe el préstamo.");
        return { accounts: [] };
      },
    }) as unknown as Api;
}

describe("App", () => {
  beforeEach(() => {
    setupResponse = { state: "DONE", start: null, accounts: [] };
    alertsImportant = null;
    localStorage.clear();
    window.location.hash = "";
  });

  it("sin token pide el token", () => {
    render(<App apiFactory={factoryWith("bueno")} />);
    expect(screen.getByRole("heading", { name: "Finanzas" })).toBeTruthy();
    expect(screen.getByLabelText("Token de acceso")).toBeTruthy();
  });

  it("un token erróneo no se guarda y avisa", async () => {
    render(<App apiFactory={factoryWith("bueno")} />);
    fireEvent.change(screen.getByLabelText("Token de acceso"), { target: { value: "malo" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("token no es válido"),
    );
    expect(tokenStore.get()).toBeNull();
  });

  it("dice dónde está el token y, mientras lo comprueba, «Comprobando…» sin dejar repetir (024)", async () => {
    let calls = 0;
    const lenta = () =>
      ({
        get: () => {
          calls++;
          return new Promise(() => {});
        },
      }) as unknown as Api;
    render(<App apiFactory={lenta} />);
    expect(screen.getByText("FINANZAS_TOKEN")).toBeTruthy();
    const input = screen.getByLabelText("Token de acceso");
    fireEvent.change(input, { target: { value: "bueno" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    const boton = screen.getByRole("button", { name: "Comprobando…" }) as HTMLButtonElement;
    expect(boton.disabled).toBe(true);
    fireEvent.submit(input.closest("form") as HTMLFormElement);
    expect(calls).toBe(1);
  });

  it("#/ajustes/privacidad (ya sin página) lleva a la portada de Ajustes (024)", async () => {
    tokenStore.set("bueno");
    window.location.hash = "#/ajustes/privacidad";
    render(<App apiFactory={factoryWith("bueno")} />);
    await waitFor(() => expect(window.location.hash).toBe("#/ajustes"));
    expect(await screen.findByRole("switch", { name: /Modo privado/ })).toBeTruthy();
  });

  it("un token bueno se guarda y muestra la navegación", async () => {
    render(<App apiFactory={factoryWith("bueno")} />);
    fireEvent.change(screen.getByLabelText("Token de acceso"), { target: { value: "bueno" } });
    fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "Ajustes" })).toBeTruthy());
    expect(tokenStore.get()).toBe("bueno");
  });

  it("una ruta con consulta abre su pantalla: #/movimientos?desde=… abre Movimientos (010, H9)", async () => {
    window.location.hash = "#/movimientos?desde=2026-10-30&hasta=2026-11-29";
    tokenStore.set("bueno");
    render(<App apiFactory={factoryWith("bueno")} />);
    expect(await screen.findByRole("heading", { name: "Movimientos" })).toBeTruthy();
    expect((screen.getByLabelText("Desde") as HTMLInputElement).value).toBe("2026-10-30");
  });

  it("sin cuentas, la primera vez enseña el asistente y no el raíl (018)", async () => {
    setupResponse = { state: "NEEDED", start: null, accounts: [] };
    tokenStore.set("bueno");
    render(<App apiFactory={factoryWith("bueno")} />);
    expect(await screen.findByRole("heading", { name: "¿Cómo quieres empezar?" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Secciones" })).toBeNull();
  });

  it("si el servidor no sabe decir cómo va el arranque (uno de antes), se entra como siempre (018)", async () => {
    setupResponse = { otra: "cosa" };
    tokenStore.set("bueno");
    render(<App apiFactory={factoryWith("bueno")} />);
    expect(await screen.findByRole("navigation", { name: "Secciones" })).toBeTruthy();
  });

  it("un 401 con sesión abierta vuelve a la pantalla del token", async () => {
    tokenStore.set("caducado");
    render(<App apiFactory={factoryWith("bueno")} />);
    await waitFor(() => expect(screen.getByLabelText("Token de acceso")).toBeTruthy());
    expect(tokenStore.get()).toBeNull();
  });

  it("abre en Inicio; el raíl tiene cinco secciones (023), y Movimientos lleva lo que hay por decidir", async () => {
    tokenStore.set("bueno");
    render(<App apiFactory={factoryWith("bueno")} />);
    await waitFor(() => expect(screen.getByText("Aún no hay ninguna cuenta")).toBeTruthy());
    const rail = screen.getByRole("navigation", { name: "Secciones" });
    const links = Array.from(rail.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(links).toEqual(["#/inicio", "#/movimientos", "#/recibos", "#/patrimonio", "#/ajustes"]);
    // Cada una con su icono, distinto de los demás.
    const iconos = Array.from(rail.querySelectorAll("a svg path")).map((p) => p.getAttribute("d"));
    expect(new Set(iconos).size).toBe(5);
    expect(screen.getByRole("link", { name: "Inicio" }).getAttribute("aria-current")).toBe("page");
    expect(screen.queryByRole("link", { name: /Dashboard/ })).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole("link", { name: "Movimientos, 3 por decidir" }).textContent,
      ).toContain("3"),
    );
  });

  it("#/cola (la de antes) lleva a Movimientos con «Por decidir» abierto (023)", async () => {
    tokenStore.set("bueno");
    window.location.hash = "#/cola";
    render(<App apiFactory={factoryWith("bueno")} />);
    await waitFor(() => expect(window.location.hash).toBe("#/movimientos?decidir=1"));
    const abrir = await screen.findByRole("button", { name: /Por decidir/ });
    expect(abrir.getAttribute("aria-expanded")).toBe("true");
    // El mismo número en el menú y en la zona.
    expect((await screen.findByTestId("review-count")).textContent).toBe("3");
    expect(await screen.findByRole("link", { name: "Movimientos, 3 por decidir" })).toBeTruthy();
  });

  it("«Inicio» lleva la insignia con los avisos importantes y los dice en su etiqueta; «Ajustes» abre", async () => {
    alertsImportant = 2;
    tokenStore.set("bueno");
    window.location.hash = "#/ajustes";
    render(<App apiFactory={factoryWith("bueno")} />);
    const home = await screen.findByRole("link", { name: "Inicio, 2 avisos importantes" });
    expect(home.textContent).toContain("2");
    expect(screen.getByRole("link", { name: "Ajustes" }).getAttribute("aria-current")).toBe("page");
    expect(await screen.findByRole("heading", { name: "Ajustes" })).toBeTruthy();
  });

  it("sin avisos importantes «Inicio» se llama solo «Inicio» y no lleva insignia", async () => {
    alertsImportant = 0;
    tokenStore.set("bueno");
    render(<App apiFactory={factoryWith("bueno")} />);
    const home = await screen.findByRole("link", { name: "Inicio" });
    expect(home.querySelector(".insignia")).toBeNull();
  });

  it("#/inversion (el de antes) lleva a #/patrimonio/inversion y enciende Patrimonio (013)", async () => {
    tokenStore.set("bueno");
    window.location.hash = "#/inversion";
    render(<App apiFactory={factoryWith("bueno")} />);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Inversión" })).toBeTruthy());
    await screen.findByText("Aún no hay ninguna aportación programada.");
    expect(window.location.hash).toBe("#/patrimonio/inversion");
    expect(screen.getByRole("link", { name: "Patrimonio" }).getAttribute("aria-current")).toBe(
      "page",
    );
    expect(screen.getByRole("link", { name: "Volver a Patrimonio" }).getAttribute("href")).toBe(
      "#/patrimonio",
    );
  });

  it("#/cuentas (el de antes) lleva a Patrimonio, donde viven ahora las cuentas (013)", async () => {
    tokenStore.set("bueno");
    window.location.hash = "#/cuentas";
    render(<App apiFactory={factoryWith("bueno")} />);
    await waitFor(() => expect(window.location.hash).toBe("#/patrimonio"));
    expect(screen.getByRole("link", { name: "Patrimonio" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("lo que salió del raíl y las páginas de Ajustes se abren y encienden la sección de la que cuelgan (013, 021)", async () => {
    tokenStore.set("bueno");
    for (const [hash, title, parent] of [
      ["#/movimientos", "Movimientos", "Movimientos"],
      ["#/importar", "Importar", "Ajustes"],
      ["#/banco", "Bancos", "Ajustes"],
      ["#/categorias", "Categorías y reglas", "Ajustes"],
      ["#/ajustes/cuentas", "Cuentas", "Ajustes"],
      ["#/ajustes/plan", "El mes y el techo", "Ajustes"],
      ["#/ajustes/avisos", "Avisos", "Ajustes"],
      ["#/ajustes/asistente", "Asistente", "Ajustes"],
      ["#/mes", "Gasto del mes", "Inicio"],
    ] as const) {
      window.location.hash = hash;
      const view = render(<App apiFactory={factoryWith("bueno")} />);
      await waitFor(() =>
        expect(screen.getAllByRole("heading", { name: title }).length).toBeGreaterThan(0),
      );
      // «Movimientos» puede llevar ya su número en el nombre.
      const seccion = screen.getByRole("link", { name: new RegExp(`^${parent}(,|$)`) });
      expect(seccion.getAttribute("aria-current"), hash).toBe("page");
      view.unmount();
    }
  });

  it("#/patrimonio abre Patrimonio y se marca en el raíl; #/prestamo/<id> cuelga de él", async () => {
    tokenStore.set("bueno");
    window.location.hash = "#/patrimonio";
    const view = render(<App apiFactory={factoryWith("bueno")} />);
    await screen.findByText(/Aún no me has contado tus deudas/);
    expect(screen.getByRole("link", { name: "Patrimonio" }).getAttribute("aria-current")).toBe(
      "page",
    );
    view.unmount();
    window.location.hash = "#/prestamo/hipoteca-de-prueba";
    render(<App apiFactory={factoryWith("bueno")} />);
    await screen.findByText(/No existe el préstamo/);
    expect(screen.getByRole("link", { name: "Patrimonio" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("#/prestamo-nuevo abre el alta de un préstamo, sin entrada propia en el raíl", async () => {
    tokenStore.set("bueno");
    window.location.hash = "#/prestamo-nuevo";
    render(<App apiFactory={factoryWith("bueno")} />);
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Nuevo préstamo" })).toBeTruthy(),
    );
    expect(screen.queryByRole("link", { name: "Nuevo préstamo" })).toBeNull();
    expect(screen.getByRole("link", { name: "Patrimonio" }).getAttribute("aria-current")).toBe(
      "page",
    );
  });

  it("#/pias y #/vivienda abren sus pantallas, sin entrada en el raíl", async () => {
    tokenStore.set("bueno");
    for (const [hash, title] of [
      ["#/pias", "PIAS"],
      ["#/vivienda", "Vivienda"],
    ] as const) {
      window.location.hash = hash;
      const view = render(<App apiFactory={factoryWith("bueno")} />);
      await waitFor(() => expect(screen.getByRole("heading", { name: title })).toBeTruthy());
      expect(screen.queryByRole("link", { name: title })).toBeNull();
      view.unmount();
    }
  });

  it("#/dashboard (borrada en el 013) lleva a Inicio sin dejar rastro en el historial", async () => {
    tokenStore.set("bueno");
    window.location.hash = "#/dashboard";
    const largo = window.history.length;
    render(<App apiFactory={factoryWith("bueno")} />);
    await waitFor(() => expect(window.location.hash).toBe("#/inicio"));
    expect(window.history.length).toBe(largo);
    expect(screen.getByRole("link", { name: "Inicio" }).getAttribute("aria-current")).toBe("page");
  });
});
