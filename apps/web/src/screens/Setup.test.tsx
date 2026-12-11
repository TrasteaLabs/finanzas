// @vitest-environment jsdom
import type { AccountSummary, SetupResponse } from "@finanzas/schema/api";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { huecoBanco, lastDayOfPreviousMonth, parseBalance, Setup } from "./Setup";

const NOW = () => new Date("2026-11-20T10:00:00Z");

const cuenta = (over: Partial<AccountSummary> = {}): AccountSummary => ({
  id: "bbva-nomina",
  name: "BBVA nómina",
  type: "ASSET",
  institution: "BBVA",
  imported: true,
  balanceCents: 123456,
  openingBalanceCents: 123456,
  openingDate: "2026-11-01",
  lastMovementDate: null,
  setup: { template: "bbva", openingKind: "CUTOFF", pending: false, editable: true },
  ...over,
});

const deCero = (accounts: AccountSummary[] = []): SetupResponse => ({
  state: "IN_PROGRESS",
  start: { mode: "FROM_ZERO", cutoffDate: "2026-10-31", finishedAt: null },
  accounts,
});

const conHistorial = (accounts: AccountSummary[] = []): SetupResponse => ({
  state: "IN_PROGRESS",
  start: { mode: "WITH_HISTORY", cutoffDate: null, finishedAt: null },
  accounts,
});

const bancoSin = { configured: false, connections: [], mismatches: [], recentRuns: [] };
const bancoCon = {
  configured: true,
  connections: [
    {
      aspsp: "bbva",
      name: "BBVA",
      status: "NOT_CONFIGURED",
      validUntil: null,
      daysLeft: null,
      lastSyncAt: null,
      lastSyncOk: null,
      lastError: null,
      authorizingSince: null,
      accounts: [],
      unlinkedAccounts: [],
    },
  ],
  mismatches: [],
  recentRuns: [],
};

describe("ayudas", () => {
  it("la fecha que se propone es el último día del mes anterior, también en enero", () => {
    expect(lastDayOfPreviousMonth("2026-11-20")).toBe("2026-10-31");
    expect(lastDayOfPreviousMonth("2027-01-05")).toBe("2026-12-31");
    expect(lastDayOfPreviousMonth("2028-03-01")).toBe("2028-02-29");
  });

  it("el saldo se escribe a la española, con signo si es negativo", () => {
    expect(parseBalance("1.234,56")).toBe(123456);
    expect(parseBalance("1234,5 €")).toBe(123450);
    expect(parseBalance("-50")).toBe(-5000);
    expect(parseBalance("0")).toBe(0);
    expect(parseBalance("12,345")).toBeNull();
    expect(parseBalance("mucho")).toBeNull();
  });
});

describe("paso 1: cómo empezar", () => {
  it("de cero propone fin del mes pasado y lo guarda", async () => {
    let state: SetupResponse = { state: "NEEDED", start: null, accounts: [] };
    const { api, calls } = fakeApi({
      "GET /api/setup": () => state,
      "PUT /api/setup": (body: unknown) => {
        state = deCero();
        return { body };
      },
    });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    await screen.findByRole("heading", { name: "¿Cómo quieres empezar?" });
    const seguir = screen.getByRole("button", { name: "Seguir" }) as HTMLButtonElement;
    expect(seguir.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /^De cero/ }));
    const fecha = screen.getByLabelText(/Saldos a día/) as HTMLInputElement;
    expect(fecha.value).toBe("2026-10-31");
    expect(screen.getByText(/Contará desde el 1 de noviembre de 2026/)).toBeTruthy();
    fireEvent.click(seguir);
    const titulo = await screen.findByRole("heading", { name: "Tus cuentas" });
    // El foco pasa al título del paso nuevo (el botón pulsado ya no existe).
    await waitFor(() => expect(document.activeElement).toBe(titulo));
    expect(calls.find((c) => c.key === "PUT /api/setup")?.body).toEqual({
      mode: "FROM_ZERO",
      cutoffDate: "2026-10-31",
    });
  });

  it("de cero no deja una fecha que aún no ha terminado", async () => {
    const { api } = fakeApi({ "GET /api/setup": { state: "NEEDED", start: null, accounts: [] } });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: /^De cero/ }));
    fireEvent.change(screen.getByLabelText(/Saldos a día/), { target: { value: "2026-11-20" } });
    expect((screen.getByRole("button", { name: "Seguir" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText("Tiene que ser un día que ya haya terminado.")).toBeTruthy();
  });

  it("con el historial no manda fecha", async () => {
    const { api, calls } = fakeApi({
      "GET /api/setup": { state: "NEEDED", start: null, accounts: [] },
      "PUT /api/setup": conHistorial(),
    });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: /^Con el historial/ }));
    expect(screen.queryByLabelText(/Saldos a día/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Seguir" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PUT /api/setup")?.body).toEqual({
        mode: "WITH_HISTORY",
        cutoffDate: null,
      }),
    );
  });

  it("si el servidor falla, lo dice y se queda en el paso", async () => {
    const { api } = fakeApi({
      "GET /api/setup": { state: "NEEDED", start: null, accounts: [] },
      "PUT /api/setup": new Error("No se puede conectar con el servidor. ¿Está en marcha?"),
    });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: /^Con el historial/ }));
    fireEvent.click(screen.getByRole("button", { name: "Seguir" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se puede conectar");
    expect(screen.getByRole("heading", { name: "¿Cómo quieres empezar?" })).toBeTruthy();
  });
});

describe("paso 2: tus cuentas", () => {
  it("de cero: añade una cuenta con su saldo a la fecha de corte", async () => {
    let state = deCero();
    const { api, calls } = fakeApi({
      "GET /api/setup": () => state,
      "POST /api/accounts": () => {
        state = deCero([cuenta()]);
        return cuenta();
      },
    });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    await screen.findByRole("heading", { name: "Tus cuentas" });
    expect((screen.getByLabelText("Nombre") as HTMLInputElement).value).toBe("BBVA cuenta");
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "BBVA nómina" } });
    const saldo = screen.getByLabelText("Saldo al terminar el 31 de octubre de 2026");
    fireEvent.change(saldo, { target: { value: "1.234,56" } });
    fireEvent.click(screen.getByRole("button", { name: "Añadir cuenta" }));
    const fila = await screen.findByText("BBVA nómina");
    expect(fila.closest("li")?.textContent).toMatch(/1\.234,56\s€ al terminar el 31 de octubre/);
    expect(calls.find((c) => c.key === "POST /api/accounts")?.body).toEqual({
      template: "bbva",
      name: "BBVA nómina",
      opening: { kind: "CUTOFF", balanceAsOf: "2026-10-31", balanceCents: 123456 },
    });
  });

  it("un saldo que no se entiende no se manda", async () => {
    const { api, calls } = fakeApi({ "GET /api/setup": deCero() });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    await screen.findByRole("heading", { name: "Tus cuentas" });
    fireEvent.change(screen.getByLabelText(/^Saldo al terminar/), { target: { value: "mil" } });
    fireEvent.click(screen.getByRole("button", { name: "Añadir cuenta" }));
    expect((await screen.findByRole("alert")).textContent).toContain("1.234,56");
    expect(calls.some((c) => c.key === "POST /api/accounts")).toBe(false);
  });

  it("con el historial, una cuenta de banco no pide saldo; el efectivo sí, con su fecha", async () => {
    const { api, calls } = fakeApi({
      "GET /api/setup": conHistorial(),
      "POST /api/accounts": cuenta(),
    });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    await screen.findByRole("heading", { name: "Tus cuentas" });
    expect(screen.queryByLabelText(/^Saldo/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Banco o tipo de cuenta/), {
      target: { value: "cash" },
    });
    expect((screen.getByLabelText("Nombre") as HTMLInputElement).value).toBe("Efectivo");
    fireEvent.change(screen.getByLabelText("Saldo"), { target: { value: "40" } });
    expect((screen.getByLabelText("A día") as HTMLInputElement).value).toBe("2026-11-19");
    fireEvent.click(screen.getByRole("button", { name: "Añadir cuenta" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/accounts")?.body).toEqual({
        template: "cash",
        name: "Efectivo",
        opening: { kind: "CUTOFF", balanceAsOf: "2026-11-19", balanceCents: 4000 },
      }),
    );
  });

  it("una cuenta se quita, y las de identificador fijo ya puestas no se ofrecen otra vez", async () => {
    const mi = cuenta({
      id: "myinvestor-cuenta",
      name: "MyInvestor",
      setup: { template: "myinvestor", openingKind: "CUTOFF", pending: false, editable: true },
    });
    const { api, calls } = fakeApi({
      "GET /api/setup": deCero([mi]),
      "DELETE /api/accounts/myinvestor-cuenta": null,
    });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Añadir otra cuenta" }));
    // De cero con MyInvestor: el fondo empieza sin participaciones y se dice dónde ponerlas.
    expect(screen.getByTestId("aviso-fondo").textContent).toMatch(/Mis participaciones/);
    const opciones = within(screen.getByLabelText(/Banco o tipo de cuenta/))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(opciones).toEqual(["BBVA", "BBVA PIAS", "Otro banco", "Efectivo"]);
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    fireEvent.click(screen.getByRole("button", { name: "Quitar MyInvestor" }));
    await waitFor(() =>
      expect(calls.some((c) => c.key === "DELETE /api/accounts/myinvestor-cuenta")).toBe(true),
    );
  });

  it("sin cuentas no se sigue", async () => {
    const { api } = fakeApi({ "GET /api/setup": deCero() });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    await screen.findByRole("heading", { name: "Tus cuentas" });
    expect((screen.getByRole("button", { name: "Seguir" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("renombrar una cuenta que ya tiene su extracto no toca su inicio", async () => {
    const resuelta = cuenta({
      setup: { template: "bbva", openingKind: "FROM_EXTRACT", pending: false, editable: true },
    });
    const { api, calls } = fakeApi({
      "GET /api/setup": conHistorial([resuelta]),
      "PATCH /api/accounts/bbva-nomina": resuelta,
    });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    fireEvent.click(await screen.findByRole("button", { name: "Cambiar BBVA nómina" }));
    fireEvent.change(screen.getByLabelText("Nombre"), { target: { value: "Nómina" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PATCH /api/accounts/bbva-nomina")?.body).toEqual({
        name: "Nómina",
        iban: null,
        digits: null,
      }),
    );
  });
});

describe("paso 3: tus movimientos", () => {
  async function irAlPaso3(routes: Record<string, unknown>, accounts = [cuenta()]) {
    const fake = fakeApi({ "GET /api/setup": deCero(accounts), ...routes });
    const onDone = vi.fn();
    const open = vi.fn();
    renderWithApi(<Setup onDone={onDone} now={NOW} open={open} />, fake.api);
    fireEvent.click(await screen.findByRole("button", { name: "Seguir" }));
    await screen.findByRole("heading", { name: "Trae tus movimientos" });
    return { ...fake, onDone, open };
  }

  it("sin el banco configurado lo dice y deja subir un extracto", async () => {
    await irAlPaso3({ "GET /api/bank/status": bancoSin });
    expect(await screen.findByText(/no está configurada en este servidor/)).toBeTruthy();
    expect(screen.getByLabelText(/Fichero/)).toBeTruthy();
  });

  it("conectar abre la web del banco; si falla, lo dice con la salida", async () => {
    const ok = await irAlPaso3({
      "GET /api/bank/status": bancoCon,
      "POST /api/bank/bbva/authorize": { url: "https://banco.example/permiso" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Conectar con BBVA" }));
    await waitFor(() => expect(ok.open).toHaveBeenCalledWith("https://banco.example/permiso"));
    expect(screen.getByRole("button", { name: "Ya he vuelto" })).toBeTruthy();
  });

  it("un fallo del banco se explica y deja seguir", async () => {
    await irAlPaso3({
      "GET /api/bank/status": bancoCon,
      "POST /api/bank/bbva/authorize": new Error("El banco no responde."),
    });
    fireEvent.click(await screen.findByRole("button", { name: "Conectar con BBVA" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "El banco no responde. Puedes subir un extracto o dejarlo para luego.",
    );
    expect(
      (screen.getByRole("button", { name: "Ir al panel" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("subir un extracto enseña lo que entró y lo de antes del inicio, en llano", async () => {
    const { calls } = await irAlPaso3({
      "GET /api/bank/status": bancoSin,
      "POST /api/imports": {
        fileName: "movs.xlsx",
        parserId: "bbva-cuenta",
        firstTime: true,
        accounts: [
          {
            accountId: "bbva-nomina",
            openingDate: "2026-11-01",
            movements: 30,
            newCount: 18,
            duplicateCount: 0,
            ignoredCount: 12,
          },
        ],
        warnings: [],
        categorizedCount: 0,
        transfersProposed: 0,
      },
    });
    fireEvent.change(screen.getByLabelText(/Fichero/), {
      target: { files: [new File(["x"], "movs.xlsx")] },
    });
    const nota = await screen.findByTestId("antes-del-inicio");
    expect(nota.textContent).toBe(
      "BBVA nómina: 12 movimientos de antes del 1 de noviembre de 2026 no se han traído porque ya están dentro del saldo de inicio.",
    );
    const form = calls.find((c) => c.key === "POST /api/imports")?.body as FormData;
    expect(form.get("accountId")).toBe("bbva-nomina");
  });

  it("con el historial, dice qué cuentas esperan su primer extracto", async () => {
    const pendiente = cuenta({
      setup: { template: "bbva", openingKind: "FROM_EXTRACT", pending: true, editable: true },
    });
    const fake = fakeApi({
      "GET /api/setup": conHistorial([pendiente]),
      "GET /api/bank/status": bancoSin,
    });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, fake.api);
    expect(await screen.findByText(/Su saldo saldrá del primer extracto/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Seguir" }));
    expect((await screen.findByTestId("pendientes")).textContent).toBe(
      "Falta el primer extracto de BBVA nómina.",
    );
  });

  it("«Ir al panel» termina el arranque", async () => {
    const { onDone, calls } = await irAlPaso3({
      "GET /api/bank/status": bancoSin,
      "POST /api/setup/finish": { ...deCero([cuenta()]), state: "DONE" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ir al panel" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls.some((c) => c.key === "POST /api/setup/finish")).toBe(true);
  });
});

describe("cambiar la fecha de corte y el hueco del banco (019)", () => {
  it("una cuenta con el saldo de otra fecha pide confirmarlo y no deja seguir", async () => {
    const vieja = cuenta({
      openingDate: "2026-11-01",
      setup: {
        template: "bbva",
        openingKind: "CUTOFF",
        pending: false,
        editable: true,
        staleCutoff: true,
      },
    });
    const start = { mode: "FROM_ZERO" as const, cutoffDate: "2026-09-30", finishedAt: null };
    const { api, calls } = fakeApi({
      "GET /api/setup": { state: "IN_PROGRESS", start, accounts: [vieja] },
      "PATCH /api/accounts/bbva-nomina": {},
    });
    renderWithApi(<Setup onDone={() => {}} now={NOW} />, api);
    expect((await screen.findByTestId("saldo-viejo")).textContent).toContain(
      "al terminar el 30 de septiembre",
    );
    expect(screen.getByRole("button", { name: "Seguir" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Es el mismo saldo en BBVA nómina" }));
    await waitFor(() =>
      expect(calls.find((c) => c.key === "PATCH /api/accounts/bbva-nomina")?.body).toEqual({
        opening: { kind: "CUTOFF", balanceAsOf: "2026-09-30", balanceCents: 123456 },
      }),
    );
  });

  it("con una fecha de corte de hace más de 90 días, avisa del hueco de las cuentas del banco", () => {
    const data = (cutoffDate: string, lastMovementDate: string | null = null): SetupResponse => ({
      state: "IN_PROGRESS",
      start: { mode: "FROM_ZERO", cutoffDate, finishedAt: null },
      accounts: [
        cuenta({ lastMovementDate }),
        cuenta({
          id: "efectivo",
          name: "Efectivo",
          setup: { template: "cash", openingKind: "CUTOFF", pending: false, editable: true },
        }),
      ],
    });
    expect(huecoBanco(data("2026-06-30"), "2026-11-20")).toEqual({
      desde: "2026-07-01",
      hasta: "2026-08-21",
      cuentas: ["BBVA nómina"],
    });
    // Justo dentro de los 90 días: sin hueco.
    expect(huecoBanco(data("2026-08-21"), "2026-11-20")).toBeNull();
    // Un extracto que ya llega hasta lo que da el banco lo cubre.
    expect(huecoBanco(data("2026-06-30", "2026-08-22"), "2026-11-20")).toBeNull();
    expect(huecoBanco(data("2026-06-30", "2026-08-21"), "2026-11-20")).not.toBeNull();
    expect(huecoBanco(conHistorial([cuenta()]), "2026-11-20")).toBeNull();
  });
});
