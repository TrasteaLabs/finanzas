// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { LoanNew, parseMoney, parsePercentE6 } from "./LoanNew";

const TODAY = new Date("2026-11-02T10:00:00Z");

/** Números de mentira: nada de esto es de nadie. */
const accounts = {
  accounts: [
    { id: "banco", name: "Cuenta del banco", type: "ASSET", imported: true, balanceCents: 500_000 },
    { id: "tarjeta", name: "Tarjeta", type: "LIABILITY", imported: true, balanceCents: -1_000 },
  ],
};
const preview = (over: Record<string, unknown> = {}) => ({
  computedPendingCents: 710_806,
  statedPendingCents: 720_000,
  diffCents: 9_194,
  matchedPayments: 0,
  toReview: 0,
  ...over,
});
const detail = {
  id: "hipoteca-de-prueba",
  name: "Hipoteca de prueba",
  paymentCents: 51_577,
  endsOn: "2027-12-31",
};

function routes(over: Record<string, unknown> = {}) {
  return {
    "GET /api/accounts": accounts,
    "POST /api/loans/preview": preview(),
    "POST /api/loans": detail,
    ...over,
  };
}

async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Nombre"), "Hipoteca de prueba");
  await user.type(screen.getByLabelText("Prestamista"), "Banco de prueba");
  await user.type(screen.getByLabelText("Capital inicial (€)"), "12.000,00");
  await user.type(screen.getByLabelText("Fecha de firma"), "2025-12-10");
  await user.type(screen.getByLabelText("Fecha de la primera cuota"), "2026-01-31");
  await user.type(screen.getByLabelText("Plazo (meses)"), "24");
  await user.type(screen.getByLabelText("Tipo fijo (%)"), "3");
  await user.selectOptions(screen.getByLabelText("Cuenta desde la que pago"), "banco");
  await user.type(screen.getByLabelText("Texto del concepto que lo identifica"), "prestamo 0001");
  await user.type(screen.getByLabelText("Saldo pendiente (€)"), "7.200");
  await user.clear(screen.getByLabelText("A fecha de"));
  await user.type(screen.getByLabelText("A fecha de"), "2026-10-31");
}

describe("parsePercentE6", () => {
  it("2,35 → 23 500; 0 vale; hasta 4 decimales; nada más", () => {
    expect(parsePercentE6("2,35")).toBe(23_500);
    expect(parsePercentE6("2.35")).toBe(23_500);
    expect(parsePercentE6(" 3 ")).toBe(30_000);
    expect(parsePercentE6("0")).toBe(0);
    expect(parsePercentE6("0,0001")).toBe(1);
    expect(parsePercentE6("12,5")).toBe(125_000);
    expect(parsePercentE6("2,12345")).toBeNull();
    expect(parsePercentE6("")).toBeNull();
    expect(parsePercentE6("-1")).toBeNull();
    expect(parsePercentE6("tres")).toBeNull();
  });
});

describe("parseMoney", () => {
  it("a la española, con o sin miles, y sin confundir 12.000 con 12,000", () => {
    expect(parseMoney("12000")).toBe(1_200_000);
    expect(parseMoney("12.000")).toBe(1_200_000);
    expect(parseMoney("12.000,50")).toBe(1_200_050);
    expect(parseMoney("12000,5")).toBe(1_200_050);
    expect(parseMoney("1.234.567,89")).toBe(123_456_789);
    expect(parseMoney("12000.50")).toBe(1_200_050);
    expect(parseMoney("0,05")).toBe(5);
  });

  it("lo que no se entiende no se adivina", () => {
    for (const bad of [
      "",
      "abc",
      "12,000,50",
      "1.2.3",
      "12.0000",
      "12,555",
      "12.5000,00",
      "-5",
      "1,2,3",
    ]) {
      expect(parseMoney(bad)).toBeNull();
    }
  });
});

describe("LoanNew: dar de alta un préstamo", () => {
  it("el saldo propone la fecha de hoy en Madrid, no la de UTC", async () => {
    const { api } = fakeApi(routes());
    renderWithApi(<LoanNew today={new Date("2026-11-02T23:30:00Z")} />, api);
    const date = (await screen.findByLabelText("A fecha de")) as HTMLInputElement;
    expect(date.value).toBe("2026-11-03");
  });

  it("un tramo que acaba antes de empezar se rechaza antes de llamar a la API", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Añadir un tramo" }));
    await user.type(screen.getByLabelText("Tramo 1 · porcentaje (%)"), "0,5");
    await user.type(screen.getByLabelText("Tramo 1 · desde (meses)"), "60");
    await user.type(screen.getByLabelText("Tramo 1 · hasta (meses)"), "12");
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/tramo 1 tiene que acabar/);
    expect(calls.some((c) => c.key === "POST /api/loans/preview")).toBe(false);
  });

  it("las tres secciones del diseño y solo las cuentas propias de dinero para pagar", async () => {
    const { api } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    expect(await screen.findByRole("heading", { name: "Nuevo préstamo" })).toBeTruthy();
    for (const name of [
      "1 · El préstamo",
      "2 · Comisión por amortizar antes",
      "3 · Cuánto debes hoy",
    ]) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
    const select = (await screen.findByLabelText("Cuenta desde la que pago")) as HTMLSelectElement;
    await waitFor(() =>
      expect(Array.from(select.options).map((o) => o.value)).toEqual(["", "banco"]),
    );
  });

  it("«Guardar» no se puede hasta comparar con el cuadro", async () => {
    const { api } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    const save = await screen.findByRole("button", { name: "Guardar el préstamo" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
  });

  it("compara, enseña «la app calculaba X; tú dices Y» y guarda con lo que dice el usuario", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/La app calculaba 7\.108,06\s€/);
    expect(status.textContent).toMatch(/tú dices 7\.200,00\s€/);
    expect(status.textContent).toMatch(/Diferencia: 91,94\s€/);
    const preview = calls.find((c) => c.key === "POST /api/loans/preview");
    expect(preview?.body).toMatchObject({
      name: "Hipoteca de prueba",
      lender: "Banco de prueba",
      payAccountId: "banco",
      conceptPattern: "prestamo 0001",
      sharePct: 100,
      terms: {
        principalCents: 1_200_000,
        signedOn: "2025-12-10",
        firstDueOn: "2026-01-31",
        termMonths: 24,
        rateE6: 30_000,
        dueRule: "EOM",
        dueDay: null,
        businessDay: "PREVIOUS",
        dayCount: "30_360",
        adjustment: "NONE",
      },
      statedPending: { on: "2026-10-31", cents: 720_000 },
    });
    await user.click(screen.getByRole("button", { name: "Guardar el préstamo" }));
    expect(await screen.findByText(/Préstamo guardado/)).toBeTruthy();
    const saved = calls.find((c) => c.key === "POST /api/loans");
    const body = saved?.body as { statedPending: { cents: number } };
    expect(body.statedPending.cents).toBe(720_000);
  });

  it("«Usar el de la app» guarda el saldo que calculó la app", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    await screen.findByRole("status");
    await user.click(screen.getByRole("button", { name: "Usar el de la app" }));
    expect(
      screen.getByRole("button", { name: "Usar el de la app" }).getAttribute("aria-pressed"),
    ).toBe("true");
    await user.click(screen.getByRole("button", { name: "Guardar el préstamo" }));
    await screen.findByText(/Préstamo guardado/);
    const saved = calls.find((c) => c.key === "POST /api/loans");
    const body = saved?.body as { statedPending: { cents: number } };
    expect(body.statedPending.cents).toBe(710_806);
  });

  it("cambiar cualquier campo después de comparar obliga a comparar otra vez", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    await screen.findByRole("status");
    await user.type(screen.getByLabelText("Plazo (meses)"), "0");
    expect(screen.queryByRole("status")).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Guardar el préstamo" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("la reforma con Marta: mi parte menor que 100 pide el concepto de la devolución y quién es", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    expect(screen.queryByLabelText("Concepto de la devolución")).toBeNull();
    await fillBasics(user);
    await user.clear(screen.getByLabelText("Mi parte (%)"));
    await user.type(screen.getByLabelText("Mi parte (%)"), "50");
    await user.type(screen.getByLabelText("Concepto de la devolución"), "prestamo obra");
    await user.type(screen.getByLabelText("Quién me devuelve su parte"), "Marta");
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    await screen.findByRole("status");
    expect(calls.find((c) => c.key === "POST /api/loans/preview")?.body).toMatchObject({
      sharePct: 50,
      compensationPattern: "prestamo obra",
      compensationName: "Marta",
    });
  });

  it("cobro en un día fijo, sin día hábil anterior y los tramos de la comisión", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    await fillBasics(user);
    await user.selectOptions(screen.getByLabelText("Cobro"), "DAY");
    await user.type(screen.getByLabelText("Día de cobro"), "5");
    await user.click(screen.getByLabelText("Si cae en fin de semana, el día hábil anterior"));
    await user.selectOptions(screen.getByLabelText("Base de los intereses"), "ACT_365");
    await user.selectOptions(screen.getByLabelText("Periodo de ajuste"), "WITH_FIRST");
    await user.click(screen.getByRole("button", { name: "Añadir un tramo" }));
    await user.type(screen.getByLabelText("Tramo 1 · porcentaje (%)"), "0,5");
    await user.type(screen.getByLabelText("Tramo 1 · hasta (meses)"), "60");
    await user.click(screen.getByRole("button", { name: "Añadir un tramo" }));
    await user.type(screen.getByLabelText("Tramo 2 · porcentaje (%)"), "0,25");
    await user.selectOptions(screen.getByLabelText("Tramo 2 · se mide por"), "TIME_REMAINING");
    await user.type(screen.getByLabelText("Tramo 2 · desde (meses)"), "60");
    await user.click(screen.getByLabelText("Es un máximo"));
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    await screen.findByRole("status");
    expect(calls.find((c) => c.key === "POST /api/loans/preview")?.body).toMatchObject({
      terms: {
        dueRule: "DAY",
        dueDay: 5,
        businessDay: "NONE",
        dayCount: "ACT_365",
        adjustment: "WITH_FIRST",
      },
      feeTiers: [
        { pctE6: 5_000, basis: "YEARS_SINCE_SIGNING", fromMonths: 0, toMonths: 60, isMax: false },
        { pctE6: 2_500, basis: "TIME_REMAINING", fromMonths: 60, toMonths: null, isMax: false },
      ],
    });
  });

  it("un tramo se puede quitar", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    await user.click(screen.getByRole("button", { name: "Añadir un tramo" }));
    expect(screen.getByLabelText("Tramo 1 · porcentaje (%)")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Quitar el tramo 1" }));
    expect(screen.queryByLabelText("Tramo 1 · porcentaje (%)")).toBeNull();
  });

  it("campos mal escritos: la frase dice cuál y no se llama a la API", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/nombre/i);
    await user.type(screen.getByLabelText("Nombre"), "X");
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/prestamista/i);
    expect(calls.some((c) => c.key === "POST /api/loans/preview")).toBe(false);
  });

  it("un error del servidor se enseña tal cual", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi(
      routes({ "POST /api/loans/preview": new Error("No encuentro la cuenta.") }),
    );
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    expect((await screen.findByRole("alert")).textContent).toBe("No encuentro la cuenta.");
  });

  it("con la misma cifra, la diferencia es 0 y lo dice sin alarmas", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi(
      routes({ "POST /api/loans/preview": preview({ statedPendingCents: 710_806, diffCents: 0 }) }),
    );
    renderWithApi(<LoanNew today={TODAY} />, api);
    await screen.findByLabelText("Nombre");
    await fillBasics(user);
    await user.click(screen.getByRole("button", { name: "Comparar con el cuadro" }));
    const status = await screen.findByRole("status");
    expect(within(status).getByText(/coincide con el cuadro/i)).toBeTruthy();
  });

  it("se alcanza todo con el teclado: los botones son botones y los campos tienen etiqueta", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi(routes());
    renderWithApi(<LoanNew today={TODAY} />, api);
    const name = await screen.findByLabelText("Nombre");
    name.focus();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByLabelText("Prestamista"));
    const compare = screen.getByRole("button", { name: "Comparar con el cuadro" });
    compare.focus();
    expect(document.activeElement).toBe(compare);
  });

  it("si no se pueden leer las cuentas, lo dice con su causa", async () => {
    const { api } = fakeApi(
      routes({ "GET /api/accounts": new Error("El servidor de casa no contesta.") }),
    );
    renderWithApi(<LoanNew today={TODAY} />, api);
    expect((await screen.findByText(/no contesta/)).textContent).toMatch(/no contesta/);
  });
});
