// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "../api";
import { fakeApi, renderWithApi } from "../testUtils";
import { Bank, BankBanner } from "./Bank";

const LISTA = {
  country: "ES",
  aspsps: [
    { name: "Banco Inventado", country: "ES", logo: null, maxConsentDays: 90, beta: false },
    { name: "BBVA", country: "ES", logo: null, maxConsentDays: 180, beta: false },
    { name: "Caja de Pruebas", country: "ES", logo: null, maxConsentDays: 90, beta: true },
  ],
  fetchedAt: "2026-11-05T09:00:00.000Z",
  stale: false,
};

const SETUP = {
  state: "DONE",
  start: { mode: "FROM_ZERO", cutoffDate: "2026-10-31", finishedAt: "2026-11-01T10:00:00.000Z" },
  accounts: [
    {
      id: "bbva-personal",
      name: "BBVA personal",
      type: "ASSET",
      institution: "BBVA",
      imported: true,
      balanceCents: 0,
      openingBalanceCents: 0,
      openingDate: "2026-11-01",
      lastMovementDate: null,
      setup: { template: "bbva", openingKind: "CUTOFF", pending: false, editable: true },
    },
    {
      id: "ahorro",
      name: "Ahorro inventado",
      type: "ASSET",
      institution: null,
      imported: true,
      balanceCents: 0,
      openingBalanceCents: 0,
      openingDate: "2026-11-01",
      lastMovementDate: null,
      setup: { template: "other", openingKind: "CUTOFF", pending: false, editable: true },
    },
  ],
  archived: [],
};

/** Rutas comunes de la pantalla: estado, lista de bancos y cuentas. */
const rutas = (over: Record<string, unknown> = {}) => ({
  "GET /api/bank/status": status(),
  "GET /api/bank/aspsps": LISTA,
  "GET /api/setup": SETUP,
  ...over,
});

const NOW = new Date("2026-11-05T10:00:00Z");

const conn = (over: Record<string, unknown> = {}) => ({
  aspsp: "bbva",
  name: "BBVA",
  country: "ES",
  label: null,
  status: "ACTIVE",
  validUntil: "2027-05-01T00:00:00Z",
  daysLeft: 177,
  lastSyncAt: "2026-11-05T06:00:00Z",
  lastSyncOk: true,
  lastError: null,
  authorizingSince: null,
  accounts: [{ ref: "r1", accountId: "bbva-personal", name: "BBVA personal", ibanLast4: "1234" }],
  unlinkedAccounts: [{ ref: "r2", name: "Tarjeta", ibanLast4: null }],
  ...over,
});

const status = (over: Record<string, unknown> = {}) => ({
  configured: true,
  connections: [conn()],
  authorizing: [],
  mismatches: [],
  recentRuns: [],
  ...over,
});

/** «Añadir un banco» vive en una hoja (024): se abre con su botón. */
const abrirAnadir = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Añadir un banco" }));
  return screen.getByRole("dialog", { name: "Añadir un banco" });
};

describe("Banda del banco", () => {
  it("a 16 días no sale; a 15 sí", async () => {
    const a = fakeApi({
      "GET /api/bank/status": status({ connections: [conn({ daysLeft: 16 })] }),
    });
    const { unmount } = renderWithApi(<BankBanner now={NOW} />, a.api);
    await waitFor(() => expect(a.calls.length).toBe(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("status")).toBeNull();
    unmount();

    const b = fakeApi({
      "GET /api/bank/status": status({ connections: [conn({ daysLeft: 15, status: "EXPIRING" })] }),
    });
    renderWithApi(<BankBanner now={NOW} />, b.api);
    const band = await screen.findByRole("status");
    expect(band.textContent).toContain("15 días");
    expect(screen.getByRole("link", { name: "Renovar" })).toBeTruthy();
  });

  it("conexión caída (revocada) sale", async () => {
    const { api } = fakeApi({
      "GET /api/bank/status": status({ connections: [conn({ status: "REVOKED" })] }),
    });
    renderWithApi(<BankBanner now={NOW} />, api);
    expect((await screen.findByRole("status")).textContent).toContain("revocado");
  });

  it("más de 48 h sin sincronizar sale", async () => {
    const { api } = fakeApi({
      "GET /api/bank/status": status({
        connections: [conn({ lastSyncAt: "2026-11-02T06:00:00Z" })],
      }),
    });
    renderWithApi(<BankBanner now={NOW} />, api);
    expect((await screen.findByRole("status")).textContent).toContain("48 h");
  });

  it("descuadre con las dos cifras", async () => {
    const { api } = fakeApi({
      "GET /api/bank/status": status({
        mismatches: [
          {
            accountId: "bbva-personal",
            accountName: "BBVA personal",
            date: "2026-11-05",
            bankBalanceCents: 123456,
            ledgerBalanceCents: 120000,
            checkedAt: "2026-11-05T06:00:00Z",
          },
        ],
      }),
    });
    renderWithApi(<BankBanner now={NOW} />, api);
    const t = (await screen.findByRole("status")).textContent ?? "";
    expect(t).toContain("BBVA personal");
    expect(t).toContain("1.234,56");
    expect(t).toContain("1.200,00");
  });

  it("sin configurar no enseña nada", async () => {
    const { api, calls } = fakeApi({
      "GET /api/bank/status": status({ configured: false, connections: [] }),
    });
    renderWithApi(<BankBanner now={NOW} />, api);
    await waitFor(() => expect(calls.length).toBe(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("Pantalla Bancos", () => {
  it("un descuadre lleva a los movimientos de la cuenta y dice las causas habituales (023)", async () => {
    const mismatch = {
      accountId: "bbva-personal",
      accountName: "BBVA personal",
      date: "2026-11-05",
      bankBalanceCents: 123456,
      ledgerBalanceCents: 120000,
      checkedAt: "2026-11-05T06:00:00Z",
    };
    const { api } = fakeApi(rutas({ "GET /api/bank/status": status({ mismatches: [mismatch] }) }));
    renderWithApi(<Bank now={NOW} />, api);
    const link = await screen.findByRole("link", { name: "Ver sus movimientos" });
    expect(link.getAttribute("href")).toBe("#/movimientos?cuenta=bbva-personal");
    expect(screen.getByText(/Suele pasar porque faltan días por importar/)).toBeTruthy();
  });

  it("enseña la conexión con su estado en palabras, y las cuentas con y sin pareja", async () => {
    const { api } = fakeApi(rutas());
    renderWithApi(<Bank now={NOW} />, api);
    expect(await screen.findByText(/BBVA personal · ···1234/)).toBeTruthy();
    expect(screen.getByText("Conectado")).toBeTruthy();
    expect(screen.getByText(/Sin pareja en la app/)).toBeTruthy();
    expect(screen.queryByText("ACTIVE")).toBeNull();
  });

  it("con quién en el nombre: «BBVA · mía»", async () => {
    const { api } = fakeApi(
      rutas({ "GET /api/bank/status": status({ connections: [conn({ label: "mía" })] }) }),
    );
    renderWithApi(<Bank now={NOW} />, api);
    expect(await screen.findByRole("heading", { name: /BBVA · mía/ })).toBeTruthy();
  });

  it("sin configurar lo dice, manda a Importar y no deja añadir", async () => {
    const { api } = fakeApi(
      rutas({ "GET /api/bank/status": status({ configured: false, connections: [] }) }),
    );
    renderWithApi(<Bank now={NOW} />, api);
    expect(await screen.findByText(/sin configurar/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Importar" }).getAttribute("href")).toBe("#/importar");
    expect(screen.queryByRole("button", { name: "Añadir un banco" })).toBeNull();
  });

  it("sin bancos: lo dice y ofrece añadir uno", async () => {
    const { api } = fakeApi(rutas({ "GET /api/bank/status": status({ connections: [] }) }));
    renderWithApi(<Bank now={NOW} />, api);
    expect(await screen.findByText("Aún no hay ningún banco conectado.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Añadir un banco" }).className).toContain("prim");
    expect(screen.queryByRole("searchbox")).toBeNull();
    await abrirAnadir();
    expect(await screen.findByRole("searchbox", { name: "Buscar banco" })).toBeTruthy();
  });

  it("Renovar pide la URL (WEB) y la abre en pestaña nueva", async () => {
    const open = vi.fn();
    const { api, calls } = fakeApi(
      rutas({ "POST /api/bank/bbva/authorize": { url: "https://banco.example/auth" } }),
    );
    renderWithApi(<Bank now={NOW} open={open} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Renovar" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://banco.example/auth"));
    expect(calls.find((c) => c.key === "POST /api/bank/bbva/authorize")?.body).toEqual({
      client: "WEB",
    });
  });

  it("409 al renovar enseña el mensaje del servidor", async () => {
    const open = vi.fn();
    const { api } = fakeApi(
      rutas({
        "GET /api/bank/status": status({
          connections: [conn({ status: "EXPIRING", daysLeft: 3 })],
        }),
        "POST /api/bank/bbva/authorize": new ApiRequestError(
          409,
          "Ya hay una autorización en marcha desde las 10:00",
        ),
      }),
    );
    renderWithApi(<Bank now={NOW} open={open} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Renovar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("autorización en marcha");
    expect(open).not.toHaveBeenCalled();
  });

  it("Sincronizar ahora llama; un 429 enseña el aviso", async () => {
    const { api, calls } = fakeApi(
      rutas({
        "POST /api/bank/sync": new ApiRequestError(429, "Espera 10 minutos entre sincronizaciones"),
      }),
    );
    renderWithApi(<Bank now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Sincronizar ahora" }));
    expect((await screen.findByRole("alert")).textContent).toContain("10 minutos");
    expect(calls.some((c) => c.key === "POST /api/bank/sync")).toBe(true);
  });

  it("tras desconectar la banda se recarga", async () => {
    let connected = true;
    const { api } = fakeApi(
      rutas({
        "GET /api/bank/status": () =>
          status({ connections: connected ? [conn({ status: "REVOKED" })] : [] }),
        "DELETE /api/bank/bbva": () => {
          connected = false;
          return { ok: true };
        },
      }),
    );
    renderWithApi(
      <>
        <BankBanner now={NOW} />
        <Bank now={NOW} confirm={() => true} />
      </>,
      api,
    );
    expect(await screen.findByRole("status")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Desconectar" }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("Desconectar pide confirmación", async () => {
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { api, calls } = fakeApi(rutas({ "DELETE /api/bank/bbva": { ok: true } }));
    renderWithApi(<Bank now={NOW} confirm={confirm} />, api);
    const btn = await screen.findByRole("button", { name: "Desconectar" });
    fireEvent.click(btn);
    expect(calls.some((c) => c.key === "DELETE /api/bank/bbva")).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(calls.some((c) => c.key === "DELETE /api/bank/bbva")).toBe(true));
  });

  it("enseña el historial de ejecuciones", async () => {
    const { api } = fakeApi(
      rutas({
        "GET /api/bank/status": status({
          recentRuns: [
            {
              id: "r1",
              trigger: "SCHEDULED",
              startedAt: "2026-11-05T06:00:00Z",
              finishedAt: "2026-11-05T06:00:09Z",
              result: "PARTIAL",
              accounts: [
                {
                  accountId: "bbva-personal",
                  newCount: 3,
                  matchedCount: 5,
                  ignoredCount: 0,
                  error: null,
                  balanceCheck: null,
                },
              ],
              error: null,
            },
          ],
        }),
      }),
    );
    renderWithApi(<Bank now={NOW} />, api);
    expect(await screen.findByText("Parcial")).toBeTruthy();
  });

  it("el motivo de una ejecución con error está escrito en su fila (024)", async () => {
    const run = {
      id: "r1",
      trigger: "SCHEDULED",
      startedAt: "2026-11-05T06:00:00Z",
      finishedAt: "2026-11-05T06:00:09Z",
      result: "ERROR",
      accounts: [],
      error: "El banco no ha contestado",
    };
    const { api } = fakeApi(rutas({ "GET /api/bank/status": status({ recentRuns: [run] }) }));
    renderWithApi(<Bank now={NOW} />, api);
    const cell = await screen.findByRole("cell", { name: /El banco no ha contestado/ });
    expect(cell.textContent).toContain("Error");
  });

  it("la hora es la de Madrid, también cuando allí ya es el día siguiente", async () => {
    const { api } = fakeApi(
      rutas({
        "GET /api/bank/status": status({
          recentRuns: [
            {
              id: "r1",
              trigger: "SCHEDULED",
              startedAt: "2026-11-04T23:30:00Z",
              finishedAt: "2026-11-04T23:30:09Z",
              result: "OK",
              accounts: [],
              error: null,
            },
          ],
        }),
      }),
    );
    renderWithApi(<Bank now={NOW} />, api);
    expect(await screen.findByRole("cell", { name: "05/11/2026 00:30" })).toBeTruthy();
  });
});

describe("Añadir un banco", () => {
  it("busca sin tildes, elige, dice de quién es y va al banco", async () => {
    const open = vi.fn();
    const { api, calls } = fakeApi(
      rutas({ "POST /api/bank/connect": { url: "https://banco.example/nuevo" } }),
    );
    renderWithApi(<Bank now={NOW} open={open} />, api);
    await abrirAnadir();
    const buscar = await screen.findByRole("searchbox", { name: "Buscar banco" });
    expect(await screen.findByText("3 bancos.")).toBeTruthy();
    fireEvent.change(buscar, { target: { value: "PRUEBAS" } });
    expect(screen.getByText("1 banco.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Caja de Pruebas/ }));
    expect(screen.getByRole("heading", { name: "Conectar Caja de Pruebas" })).toBeTruthy();
    expect(screen.getByText(/solo deja leer las cuentas que hayas vinculado/)).toBeTruthy();
    expect(screen.getByText(/otra persona de la casa/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Panel de Enable Banking" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("De quién es (opcional)"), {
      target: { value: " de casa " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ir a Caja de Pruebas" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://banco.example/nuevo"));
    expect(calls.find((c) => c.key === "POST /api/bank/connect")?.body).toEqual({
      client: "WEB",
      name: "Caja de Pruebas",
      country: "ES",
      label: "de casa",
    });
    expect(screen.getByRole("button", { name: "Ya he vuelto" })).toBeTruthy();
  });

  it("si ya hay uno de ese banco, lo dice antes de añadir otro", async () => {
    const { api } = fakeApi(rutas());
    renderWithApi(<Bank now={NOW} />, api);
    await abrirAnadir();
    fireEvent.click(await screen.findByRole("button", { name: "BBVA" }));
    expect(screen.getByText(/Ya tienes BBVA/)).toBeTruthy();
  });

  it("nada que case lo dice; cambiar de país pide su lista", async () => {
    const { api, calls } = fakeApi(rutas());
    renderWithApi(<Bank now={NOW} />, api);
    await abrirAnadir();
    await screen.findByText("3 bancos.");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(screen.getByText("Ningún banco con ese nombre.")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "País" }), { target: { value: "PT" } });
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.key === "GET /api/bank/aspsps" && (c.body as { country?: string })?.country === "PT",
        ),
      ).toBe(true),
    );
  });

  it("lista vieja: lo dice; sin lista: el error con Reintentar", async () => {
    const vieja = fakeApi(rutas({ "GET /api/bank/aspsps": { ...LISTA, stale: true } }));
    const { unmount } = renderWithApi(<Bank now={NOW} />, vieja.api);
    await abrirAnadir();
    expect(await screen.findByText(/Enable Banking no contesta/)).toBeTruthy();
    unmount();
    const mala = fakeApi(
      rutas({
        "GET /api/bank/aspsps": new ApiRequestError(502, "No se pudo contactar con Enable Banking"),
      }),
    );
    renderWithApi(<Bank now={NOW} />, mala.api);
    await abrirAnadir();
    expect(await screen.findByText(/No se pudo contactar con Enable Banking/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });
});

describe("Cuentas sin pareja", () => {
  it("se asocian a una cuenta que ya hay (solo las libres) y se desasocian", async () => {
    const { api, calls } = fakeApi(
      rutas({
        "POST /api/bank/bbva/accounts/r2/link": { ok: true },
        "POST /api/bank/bbva/accounts/r1/link": { ok: true },
      }),
    );
    renderWithApi(<Bank now={NOW} />, api);
    const select = await screen.findByRole("combobox", { name: "Asociar Tarjeta a" });
    await waitFor(() => expect(select.querySelectorAll("option")).toHaveLength(2));
    // «BBVA personal» ya está asociada: no sale.
    expect(select.textContent).not.toContain("BBVA personal");
    const asociar = screen.getByRole("button", { name: "Asociar Tarjeta" }) as HTMLButtonElement;
    expect(asociar.disabled).toBe(true);
    fireEvent.change(select, { target: { value: "ahorro" } });
    fireEvent.click(asociar);
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/bank/bbva/accounts/r2/link")?.body).toEqual({
        accountId: "ahorro",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Desasociar BBVA personal" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/bank/bbva/accounts/r1/link")?.body).toEqual({
        accountId: null,
      }),
    );
  });

  it("dar de alta abre la hoja de cuenta con el nombre del banco y luego la asocia", async () => {
    const { api, calls } = fakeApi(
      rutas({
        "POST /api/accounts": { ...SETUP.accounts[1], id: "tarjeta-nueva", name: "Tarjeta" },
        "POST /api/bank/bbva/accounts/r2/link": { ok: true },
      }),
    );
    renderWithApi(<Bank now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Dar de alta Tarjeta" }));
    expect((screen.getByLabelText("Nombre") as HTMLInputElement).value).toBe("Tarjeta");
    fireEvent.change(screen.getByLabelText("Saldo"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Añadir cuenta" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/bank/bbva/accounts/r2/link")?.body).toEqual({
        accountId: "tarjeta-nueva",
      }),
    );
    expect(calls.find((c) => c.key === "POST /api/accounts")?.body).toMatchObject({
      name: "Tarjeta",
    });
  });
});
