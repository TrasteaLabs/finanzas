// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiRequestError } from "../api";
import { fakeApi, renderWithApi } from "../testUtils";
import { Bank, BankBanner } from "./Bank";

const NOW = new Date("2026-11-05T10:00:00Z");

const conn = (over: Record<string, unknown> = {}) => ({
  aspsp: "bbva",
  name: "BBVA",
  status: "ACTIVE",
  validUntil: "2027-05-01T00:00:00Z",
  daysLeft: 177,
  lastSyncAt: "2026-11-05T06:00:00Z",
  lastSyncOk: true,
  lastError: null,
  authorizingSince: null,
  accounts: [{ accountId: "bbva-personal", name: "BBVA personal", ibanLast4: "1234" }],
  unlinkedAccounts: [{ name: "Tarjeta", ibanLast4: null }],
  ...over,
});

const never = {
  status: "NOT_CONFIGURED",
  validUntil: null,
  daysLeft: null,
  lastSyncAt: null,
  accounts: [],
  unlinkedAccounts: [],
};

const status = (over: Record<string, unknown> = {}) => ({
  configured: true,
  connections: [conn()],
  mismatches: [],
  recentRuns: [],
  ...over,
});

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
      "GET /api/bank/status": status({ configured: false, connections: [conn(never)] }),
    });
    renderWithApi(<BankBanner now={NOW} />, api);
    await waitFor(() => expect(calls.length).toBe(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("Pantalla Banco", () => {
  it("enseña conexión, cuentas asociadas y sin asociar", async () => {
    const { api } = fakeApi({ "GET /api/bank/status": status() });
    renderWithApi(<Bank now={NOW} />, api);
    expect(await screen.findByText(/BBVA personal/)).toBeTruthy();
    expect(screen.getByText(/1234/)).toBeTruthy();
    expect(screen.getByText(/Tarjeta/)).toBeTruthy();
  });

  it("sin configurar lo dice y no deja conectar", async () => {
    const { api } = fakeApi({
      "GET /api/bank/status": status({ configured: false, connections: [conn(never)] }),
    });
    renderWithApi(<Bank now={NOW} />, api);
    expect(await screen.findByText(/sin configurar/i)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Conectar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("Conectar pide la URL (WEB) y la abre en pestaña nueva", async () => {
    const open = vi.fn();
    const { api, calls } = fakeApi({
      "GET /api/bank/status": status({ connections: [conn(never)] }),
      "POST /api/bank/bbva/authorize": { url: "https://banco.example/auth" },
    });
    renderWithApi(<Bank now={NOW} open={open} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Conectar" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://banco.example/auth"));
    expect(calls.find((c) => c.key === "POST /api/bank/bbva/authorize")?.body).toEqual({
      client: "WEB",
    });
  });

  it("409 al conectar enseña el mensaje del servidor", async () => {
    const open = vi.fn();
    const { api } = fakeApi({
      "GET /api/bank/status": status({ connections: [conn({ status: "EXPIRING", daysLeft: 3 })] }),
      "POST /api/bank/bbva/authorize": new ApiRequestError(
        409,
        "Ya hay una autorización en marcha desde las 10:00",
      ),
    });
    renderWithApi(<Bank now={NOW} open={open} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Renovar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("autorización en marcha");
    expect(open).not.toHaveBeenCalled();
  });

  it("Sincronizar ahora llama; un 429 enseña el aviso", async () => {
    const { api, calls } = fakeApi({
      "GET /api/bank/status": status(),
      "POST /api/bank/sync": new ApiRequestError(429, "Espera 10 minutos entre sincronizaciones"),
    });
    renderWithApi(<Bank now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Sincronizar ahora" }));
    expect((await screen.findByRole("alert")).textContent).toContain("10 minutos");
    expect(calls.some((c) => c.key === "POST /api/bank/sync")).toBe(true);
  });

  it("tras desconectar la banda se recarga", async () => {
    let connected = true;
    const { api } = fakeApi({
      "GET /api/bank/status": () =>
        status({ connections: [conn(connected ? { status: "REVOKED" } : never)] }),
      "DELETE /api/bank/bbva": () => {
        connected = false;
        return { ok: true };
      },
    });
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
    const { api, calls } = fakeApi({
      "GET /api/bank/status": status(),
      "DELETE /api/bank/bbva": { ok: true },
    });
    renderWithApi(<Bank now={NOW} confirm={confirm} />, api);
    const btn = await screen.findByRole("button", { name: "Desconectar" });
    fireEvent.click(btn);
    expect(calls.some((c) => c.key === "DELETE /api/bank/bbva")).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(calls.some((c) => c.key === "DELETE /api/bank/bbva")).toBe(true));
  });

  it("enseña el historial de ejecuciones", async () => {
    const { api } = fakeApi({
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
    });
    renderWithApi(<Bank now={NOW} />, api);
    expect(await screen.findByText("Parcial")).toBeTruthy();
  });
});
