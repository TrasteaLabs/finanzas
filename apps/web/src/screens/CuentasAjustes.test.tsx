// @vitest-environment jsdom
/** Ajustes, «Cuentas» (encargo 019): alta con el arranque terminado, cambio y archivo. */
import type { AccountSummary, SetupResponse } from "@finanzas/schema/api";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApiRequestError } from "../api";
import { fakeApi, renderWithApi } from "../testUtils";
import { CuentasAjustes } from "./CuentasAjustes";
import { readAccountId } from "./Setup";

const NOW = () => new Date("2026-11-20T10:00:00Z");

const cuenta = (over: Partial<AccountSummary> = {}): AccountSummary => ({
  id: "bbva-nomina",
  name: "BBVA nómina",
  type: "ASSET",
  institution: "BBVA",
  imported: true,
  balanceCents: 123456,
  openingBalanceCents: 100000,
  openingDate: "2026-11-01",
  lastMovementDate: "2026-11-10",
  setup: { template: "bbva", openingKind: "CUTOFF", pending: false, editable: false },
  ...over,
});

const hecho = (accounts: AccountSummary[], archived = [] as SetupResponse["archived"]) => ({
  state: "DONE",
  start: { mode: "FROM_ZERO", cutoffDate: "2026-10-31", finishedAt: "2026-11-01T10:00:00.000Z" },
  accounts,
  archived,
});

describe("readAccountId", () => {
  it("separa un IBAN de unos últimos dígitos", () => {
    expect(readAccountId("es00 9999 0001 0000 0000 0001")).toEqual({
      iban: "ES0099990001000000000001",
      digits: null,
    });
    expect(readAccountId(" 12 34 ")).toEqual({ iban: null, digits: "1234" });
    expect(readAccountId("")).toEqual({ iban: null, digits: null });
  });
});

describe("Ajustes, «Cuentas»", () => {
  it("subir y bajar cambia el orden entero; en los extremos no se puede (020)", async () => {
    const { api, calls } = fakeApi({
      "GET /api/setup": hecho([
        cuenta(),
        cuenta({ id: "ahorro", name: "Ahorro" }),
        cuenta({ id: "fondo", name: "Fondo" }),
      ]),
      "PUT /api/accounts/order": { accounts: [] },
    });
    renderWithApi(<CuentasAjustes now={NOW} />, api);
    expect(await screen.findByText("Ahorro")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Subir BBVA nómina" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Bajar Fondo" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Subir Fondo" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PUT /api/accounts/order")?.body).toEqual({
        ids: ["bbva-nomina", "fondo", "ahorro"],
      }),
    );
  });

  it("una cuenta nueva pide su saldo y su fecha, no la de corte del arranque", async () => {
    const { api, calls } = fakeApi({
      "GET /api/setup": hecho([cuenta()]),
      "POST /api/accounts": {},
    });
    renderWithApi(<CuentasAjustes now={NOW} />, api);
    expect(await screen.findByText("BBVA nómina")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Añadir una cuenta" }));
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Ahorro" } });
    fireEvent.change(screen.getByLabelText(/IBAN o últimos dígitos/), {
      target: { value: "0002" },
    });
    fireEvent.change(screen.getByLabelText("Saldo"), { target: { value: "1.500,25" } });
    fireEvent.change(screen.getByLabelText("A día"), { target: { value: "2026-11-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Añadir cuenta" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/accounts")?.body).toEqual({
        template: "bbva",
        name: "Ahorro",
        digits: "0002",
        opening: { kind: "CUTOFF", balanceAsOf: "2026-11-15", balanceCents: 150025 },
      }),
    );
  });

  it("cambiar una cuenta con movimientos no enseña su saldo de inicio", async () => {
    const { api } = fakeApi({ "GET /api/setup": hecho([cuenta()]) });
    renderWithApi(<CuentasAjustes now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Cambiar BBVA nómina" }));
    expect(screen.getByLabelText("Nombre")).toBeTruthy();
    expect(screen.queryByLabelText(/Saldo/)).toBeNull();
  });

  it("una cuenta que espera su extracto no enseña cifra", async () => {
    const { api } = fakeApi({
      "GET /api/setup": hecho([
        cuenta({
          balanceCents: 0,
          setup: { template: "bbva", openingKind: "FROM_EXTRACT", pending: true, editable: true },
        }),
      ]),
    });
    renderWithApi(<CuentasAjustes now={NOW} />, api);
    expect(await screen.findByText("BBVA · esperando el primer extracto")).toBeTruthy();
  });

  it("archivar y recuperar; si el servidor no deja, dice por qué", async () => {
    let archived = false;
    let refused = false;
    const { api, calls } = fakeApi({
      "GET /api/setup": () =>
        archived ? hecho([], [{ id: "bbva-nomina", name: "BBVA nómina" }]) : hecho([cuenta()]),
      "PATCH /api/accounts/bbva-nomina": (body: unknown) => {
        if ((body as { archived: boolean }).archived && !refused) {
          refused = true;
          return new ApiRequestError(409, "Esta cuenta aún tiene dinero.");
        }
        archived = (body as { archived: boolean }).archived;
        return {};
      },
    });
    renderWithApi(<CuentasAjustes now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Archivar BBVA nómina" }));
    expect((await screen.findByRole("alert")).textContent).toContain("aún tiene dinero");
    fireEvent.click(screen.getByRole("button", { name: "Archivar BBVA nómina" }));
    fireEvent.click(await screen.findByRole("button", { name: "Recuperar BBVA nómina" }));
    await waitFor(() =>
      expect(calls.filter((c) => c.key === "PATCH /api/accounts/bbva-nomina").at(-1)?.body).toEqual(
        { archived: false },
      ),
    );
  });
});

describe("reglas de cuentas que ya no están", () => {
  it("se pasan a una cuenta de ahora y dice cuántas", async () => {
    let orphans = [{ accountId: "bbva-personal", count: 3 }];
    const { api, calls } = fakeApi({
      "GET /api/setup": hecho([cuenta()]),
      "GET /api/rules/orphans": () => ({ orphans }),
      "POST /api/rules/orphans/move": () => {
        orphans = [];
        return { moved: 3, applied: 2 };
      },
    });
    renderWithApi(<CuentasAjustes now={NOW} />, api);
    expect(await screen.findByText("3 reglas de «bbva-personal»")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Pasarlas a/), { target: { value: "bbva-nomina" } });
    fireEvent.click(screen.getByRole("button", { name: "Pasar las reglas de bbva-personal" }));
    expect(
      await screen.findByText("3 reglas pasadas; han clasificado 2 movimientos."),
    ).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/rules/orphans/move")?.body).toEqual({
      from: "bbva-personal",
      to: "bbva-nomina",
    });
  });
});
