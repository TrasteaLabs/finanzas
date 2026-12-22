// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { Worth } from "./Worth";

const NB = " ";
const NNBSP = String.fromCharCode(0x202f);

/** Cifras de mentira: nada de esto es de nadie. */
const loan = (over: Record<string, unknown> = {}) => ({
  id: "hipoteca",
  name: "Hipoteca de prueba",
  lender: "Banco de prueba",
  sharePct: 100,
  pendingCents: 14_251_800,
  myPendingCents: 14_251_800,
  paidPct: 15,
  endsOn: "2048-01-31",
  installmentsLeft: 254,
  paymentCents: 74_210,
  rateE6: 23_500,
  closedOn: null,
  securesHome: false,
  ...over,
});
const item = (over: Record<string, unknown> = {}) => ({
  id: "accounts",
  kind: "ACCOUNTS",
  name: "Cuentas",
  valueCents: 12_845_072,
  asOf: null,
  stale: false,
  note: null,
  loanIds: [],
  linkedPendingCents: null,
  ownedCents: null,
  ownedPct: null,
  ownedMissing: null,
  ...over,
});
const worth = (over: Record<string, unknown> = {}) => ({
  netCents: 12_748_200,
  assetsCents: 27_000_000,
  debtsCents: 14_251_800,
  assets: [
    item(),
    item({
      id: "fund",
      kind: "FUND",
      name: "Fondo de MyInvestor",
      valueCents: 1_080_000,
      asOf: "2026-11-05",
    }),
    item({
      id: "pias",
      kind: "PIAS",
      name: "PIAS",
      valueCents: 71_340,
      asOf: "2026-10-02",
      stale: true,
    }),
    item({
      id: "home",
      kind: "HOME",
      name: "Vivienda",
      valueCents: 48_735_000,
      asOf: "2026-03-14",
      ownedMissing: "LOAN",
    }),
  ],
  loans: [loan()],
  paidOff: [],
  missingPending: [],
  previousNetCents: 12_619_600,
  dataAt: "2026-11-07T06:02:00.000Z",
  ...over,
});

beforeEach(() => {
  window.location.hash = "";
});

describe("Worth: Patrimonio", () => {
  it("el neto con su referencia y tres zonas: Cuentas, Inversiones y vivienda (con la fecha de cada dato) y Debo", async () => {
    const { api } = fakeApi({ "GET /api/net-worth": worth() });
    renderWithApi(<Worth />, api);
    expect(await screen.findByRole("heading", { name: "Debo" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Cuentas" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Inversiones y vivienda" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Patrimonio neto" })).toBeTruthy();
    expect(screen.getByText(`1.286${NB}€ más que el 31 oct`)).toBeTruthy();
    expect(screen.getByText(/datos de las 07:02/)).toBeTruthy();
    const card = screen.getByRole("button", { name: /Hipoteca de prueba/ });
    expect(within(card).getByText(`−142.518${NB}€`)).toBeTruthy();
    expect(within(card).getByRole("progressbar", { name: /^Devuelto el 15/ })).toBeTruthy();
    expect(within(card).getByText("Quedan 254 cuotas · acaba el 31 ene 2048")).toBeTruthy();
    expect(screen.getByText("valor del 14 mar")).toBeTruthy();
    expect(screen.getByText(/valor del 2 oct · ya es viejo/)).toBeTruthy();
    expect(screen.getByText("Fondo de MyInvestor")).toBeTruthy();
  });

  it("un préstamo a medias enseña tu parte, la misma que suma en Debo, y de cuánto en total (022)", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": worth({
        loans: [loan({ sharePct: 50, pendingCents: 1_000_000, myPendingCents: 500_000 })],
        debtsCents: 500_000,
      }),
    });
    renderWithApi(<Worth />, api);
    const card = await screen.findByRole("button", { name: /Hipoteca de prueba/ });
    expect(within(card).getByText(`−5.000${NB}€`)).toBeTruthy();
    expect(within(card).getByText(`de 10.000${NB}€ en total`)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "De dónde sale: Debo" }));
    const hoja = screen.getByRole("dialog", { name: "Debo" });
    // Fuera de la tarjeta de cristal, que la encerraría.
    expect(hoja.closest(".cristal")).toBeNull();
    expect(
      within(hoja).getByRole("link", { name: /Hipoteca de prueba, tu parte: 50/ }),
    ).toBeTruthy();
    expect(within(hoja).getAllByText(`5.000,00${NB}€`)).toHaveLength(3);
  });

  it("la tarjeta de un préstamo se abre con el teclado y lleva a su ficha", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi({ "GET /api/net-worth": worth() });
    renderWithApi(<Worth />, api);
    const card = await screen.findByRole("button", { name: /Hipoteca de prueba/ });
    card.focus();
    expect(document.activeElement).toBe(card);
    await user.keyboard("{Enter}");
    expect(window.location.hash).toBe("#/prestamo/hipoteca");
  });

  it("Cuentas e Inversiones llevan «+» y Debo «−»: se entiende sin color", async () => {
    const { api } = fakeApi({ "GET /api/net-worth": worth() });
    renderWithApi(<Worth />, api);
    const debo = (await screen.findByRole("heading", { name: "Debo" })).closest(
      "section",
    ) as HTMLElement;
    expect(debo.textContent).toContain(`−142.518${NNBSP}€`);
    const cuentas = screen
      .getByRole("heading", { name: "Cuentas" })
      .closest("section") as HTMLElement;
    expect(cuentas.textContent).toContain(`+128.451${NNBSP}€`);
    const inv = screen
      .getByRole("heading", { name: "Inversiones y vivienda" })
      .closest("section") as HTMLElement;
    expect(inv.textContent).toContain("+");
  });

  it("sin préstamos: la frase y «Dar de alta un préstamo»; la vivienda sin valor lo pide, nunca 0 €", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": worth({
        loans: [],
        debtsCents: 0,
        assets: [
          item(),
          item({
            id: "home",
            kind: "HOME",
            name: "Vivienda",
            valueCents: null,
            note: "Aún no me has dicho cuánto vale",
          }),
        ],
      }),
    });
    renderWithApi(<Worth />, api);
    expect(await screen.findByText(/Aún no me has contado tus deudas/)).toBeTruthy();
    const link = screen.getAllByRole("link", { name: "Dar de alta un préstamo" })[0];
    expect(link?.getAttribute("href")).toBe("#/prestamo-nuevo");
    expect(screen.getByText("Aún no me has dicho cuánto vale")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Poner el valor" }).getAttribute("href")).toBe(
      "#/vivienda",
    );
    const inv = screen
      .getByRole("heading", { name: "Inversiones y vivienda" })
      .closest("section") as HTMLElement;
    expect(within(inv).queryByText(/Vivienda.*0,00/)).toBeNull();
  });

  it("un préstamo sin saldo puesto no cuenta en Debo y lo dice", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": worth({
        loans: [loan({ pendingCents: null, myPendingCents: null })],
        debtsCents: 0,
        missingPending: ["Hipoteca de prueba"],
      }),
    });
    renderWithApi(<Worth />, api);
    expect(
      await screen.findByText(
        /Hipoteca de prueba no cuenta en Debo: aún no me has dicho cuánto queda/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/Este préstamo no cuenta en Debo/)).toBeTruthy();
  });

  it("varios sin saldo los nombra a todos; los pagados se pliegan en «1 préstamo pagado»", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": worth({
        loans: [
          loan({ pendingCents: null, myPendingCents: null }),
          loan({ id: "b", name: "Otro", pendingCents: null, myPendingCents: null }),
        ],
        missingPending: ["Hipoteca de prueba", "Otro"],
        paidOff: [
          loan({
            id: "viejo",
            name: "Coche",
            pendingCents: 0,
            myPendingCents: 0,
            paidPct: 100,
            closedOn: "2026-11-05",
          }),
        ],
      }),
    });
    renderWithApi(<Worth />, api);
    expect(await screen.findByText(/Hipoteca de prueba, Otro no cuentan en Debo/)).toBeTruthy();
    fireEvent.click(screen.getByText("1 préstamo pagado"));
    fireEvent.click(screen.getByRole("button", { name: /Coche · pagado/ }));
    expect(window.location.hash).toBe("#/prestamo/viejo");
  });

  it("dos pagados lo dice en plural", async () => {
    const paid = (id: string) => loan({ id, name: id, pendingCents: 0, paidPct: 100 });
    const { api } = fakeApi({
      "GET /api/net-worth": worth({ loans: [], paidOff: [paid("a"), paid("b")] }),
    });
    renderWithApi(<Worth />, api);
    expect(await screen.findByText("2 préstamos pagados")).toBeTruthy();
  });

  it("neto igual o menor que el mes pasado, y sin neto anterior no hay referencia", async () => {
    const same = fakeApi({ "GET /api/net-worth": worth({ previousNetCents: 12_748_210 }) });
    const first = renderWithApi(<Worth />, same.api);
    expect(await screen.findByText("igual que el 31 oct")).toBeTruthy();
    first.unmount();
    const less = fakeApi({ "GET /api/net-worth": worth({ previousNetCents: 13_000_000 }) });
    const second = renderWithApi(<Worth />, less.api);
    expect(await screen.findByText(`2.518${NB}€ menos que el 31 oct`)).toBeTruthy();
    second.unmount();
    const none = fakeApi({ "GET /api/net-worth": worth({ previousNetCents: null }) });
    renderWithApi(<Worth />, none.api);
    await screen.findByRole("heading", { name: "Debo" });
    expect(screen.queryByText(/que el 31 oct/)).toBeNull();
  });

  it("préstamo compartido dice «tu parte»; error: la causa y «Reintentar»", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": worth({ loans: [loan({ sharePct: 50 })] }),
    });
    const first = renderWithApi(<Worth />, api);
    expect(await screen.findByText(/tu parte: 50 %/)).toBeTruthy();
    first.unmount();
    const bad = fakeApi({ "GET /api/net-worth": new Error("El servidor de casa no contesta.") });
    renderWithApi(<Worth />, bad.api);
    expect(await screen.findByText(/no contesta/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });

  it("un nombre larguísimo se corta en la tarjeta, pero el importe no", async () => {
    const name = "Préstamo con un nombre larguísimo que no cabe en una sola línea de la tarjeta";
    const { api } = fakeApi({ "GET /api/net-worth": worth({ loans: [loan({ name })] }) });
    renderWithApi(<Worth />, api);
    const title = await screen.findByTitle(name);
    expect(title.className).toBe("p-nombre");
    expect(within(title.closest("button") as HTMLElement).getByText(`−142.518${NB}€`)).toBeTruthy();
  });
});

/** La vivienda con su hipoteca vinculada (P9): valor 200.000 €, quedan 142.518 €, ya es tuyo el 29 %. */
const homeWith = (over: Record<string, unknown> = {}) =>
  worth({
    loans: [loan({ securesHome: true })],
    assets: [
      item(),
      item({
        id: "home",
        kind: "HOME",
        name: "Vivienda",
        valueCents: 20_000_000,
        asOf: "2026-03-14",
        loanIds: ["hipoteca"],
        linkedPendingCents: 14_251_800,
        ownedCents: 5_748_200,
        ownedPct: 29,
        ownedMissing: null,
        ...over,
      }),
    ],
  });
const homeRow = async () =>
  (await screen.findByText("Vivienda")).closest(".fila-tengo") as HTMLElement;

describe("Worth: la vivienda y su hipoteca (P9)", () => {
  it("enseña lo que queda, lo que ya es tuyo y la barra con su palabra", async () => {
    const { api } = fakeApi({ "GET /api/net-worth": homeWith() });
    renderWithApi(<Worth />, api);
    const row = await homeRow();
    expect(within(row).getByText("Queda de hipoteca")).toBeTruthy();
    expect(within(row).getByText(`−142.518${NB}€`)).toBeTruthy();
    expect(within(row).getByText("Ya es tuyo")).toBeTruthy();
    expect(within(row).getByText(`+57.482${NB}€`)).toBeTruthy();
    const bar = within(row).getByRole("progressbar", { name: `ya es tuyo el 29${NNBSP}%` });
    expect(bar.getAttribute("aria-valuenow")).toBe("29");
    expect(within(row).getByText(/^ya es tuyo el 29\s%$/)).toBeTruthy();
  });

  it("enlaza a la ficha de la hipoteca, con teclado", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi({ "GET /api/net-worth": homeWith() });
    renderWithApi(<Worth />, api);
    const link = within(await homeRow()).getByRole("link", { name: /Ver la hipoteca/ });
    link.focus();
    expect(document.activeElement).toBe(link);
    expect(link.getAttribute("href")).toBe("#/prestamo/hipoteca");
    await user.keyboard("{Enter}");
  });

  it("si debes más de lo que vale, lo tuyo lleva «−» y la barra queda a 0", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": homeWith({ ownedCents: -1_000_000, ownedPct: 0 }),
    });
    renderWithApi(<Worth />, api);
    const row = await homeRow();
    expect(within(row).getAllByText(`−10.000${NB}€`).length).toBe(1);
    expect(within(row).getByText(/^ya es tuyo el 0\s%$/)).toBeTruthy();
  });

  it("sin valor, sin saldo o sin deuda vinculada dice qué falta y nunca pone 0 €", async () => {
    for (const [missing, text] of [
      ["VALUE", /Pon cuánto vale la vivienda/],
      ["PENDING", /Aún no me has dicho cuánto queda de la hipoteca/],
      ["LOAN", /Marca cuál de tus deudas es la hipoteca/],
    ] as const) {
      const { api } = fakeApi({
        "GET /api/net-worth": homeWith({
          ownedMissing: missing,
          ownedCents: null,
          ownedPct: null,
          linkedPendingCents: null,
          loanIds: missing === "LOAN" ? [] : ["hipoteca"],
          valueCents: missing === "VALUE" ? null : 20_000_000,
        }),
      });
      const view = renderWithApi(<Worth />, api);
      const row = await homeRow();
      expect(within(row).getByText(text)).toBeTruthy();
      expect(within(row).queryByRole("progressbar")).toBeNull();
      expect(within(row).queryByText(/0,00/)).toBeNull();
      view.unmount();
    }
  });

  it("estimada con el índice del INE: dice de dónde sale, en vez de la fecha (021)", async () => {
    const base = homeWith();
    const home = base.assets.find((a: { kind: string }) => a.kind === "HOME");
    Object.assign(home ?? {}, { asOf: "2026-06-30", estimatedQuarter: "2026T2" });
    const { api } = fakeApi({ "GET /api/net-worth": base });
    renderWithApi(<Worth />, api);
    const row = await homeRow();
    expect(
      within(row).getByText(
        "Estimado con el índice de precios de vivienda del INE, 2.º trimestre de 2026",
      ),
    ).toBeTruthy();
    expect(within(row).queryByText(/valor del/)).toBeNull();
  });

  it("sin ningún préstamo, la vivienda no habla de hipoteca", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": worth({ loans: [], paidOff: [] }),
    });
    renderWithApi(<Worth />, api);
    const row = await homeRow();
    expect(within(row).queryByText(/hipoteca/i)).toBeNull();
  });
});

describe("Worth: la zona «Cuentas» (013)", () => {
  const cuenta = (over: Record<string, unknown> = {}) => ({
    id: "personal",
    name: "Cuenta de prueba",
    type: "ASSET",
    imported: true,
    balanceCents: 1_000_00,
    openingBalanceCents: 0,
    openingDate: "2026-01-01",
    lastMovementDate: "2026-11-06",
    ...over,
  });

  it("una fila por cuenta que lleva a sus movimientos; el fondo no sale aquí, sino en Inversiones", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": worth(),
      "GET /api/accounts": {
        accounts: [
          cuenta({ projection: { cents: 50_000, plannedCount: 2 } }),
          cuenta({
            id: "tarjeta y más",
            name: "Tarjeta",
            balanceCents: -9547,
            lastMovementDate: null,
            imported: false,
          }),
          cuenta({ id: "myinvestor-fondo", name: "Fondo", marketValueCents: 1_080_000 }),
          // Los PIAS sin valor puesto no traen `marketValueCents`: van en Inversiones, no aquí.
          cuenta({ id: "bbva-pias", name: "PIAS de prueba" }),
        ],
      },
    });
    renderWithApi(<Worth />, api);
    const filas = await screen.findAllByTestId("cuenta-patrimonio");
    expect(filas.map((f) => f.getAttribute("href"))).toEqual([
      "#/movimientos?cuenta=personal",
      "#/movimientos?cuenta=tarjeta%20y%20m%C3%A1s",
    ]);
    expect(filas[0]?.textContent).toContain("último movimiento 6 nov");
    // Con aportaciones previstas, la fila vale lo previsto (como el patrimonio) y dice el saldo de hoy.
    expect(filas[0]?.textContent).toMatch(/hoy \+1\.000\s€; esto tras 2 aportaciones previstas/);
    expect(filas[0]?.textContent).toMatch(/\+500\s€$/);
    expect(filas[1]?.textContent).toContain("sin importar");
    expect(filas[1]?.textContent).toContain(`−95${NNBSP}€`);
    expect(screen.queryByText("PIAS de prueba")).toBeNull();
    const inv = screen
      .getByRole("heading", { name: "Inversiones y vivienda" })
      .closest("section") as HTMLElement;
    expect(
      within(inv).getByRole("link", { name: "Ver Fondo de MyInvestor" }).getAttribute("href"),
    ).toBe("#/patrimonio/inversion");
  });

  it("si el patrimonio falla, las cuentas siguen ahí, cada una con su enlace", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": new Error("No existe la cuenta de prueba."),
      "GET /api/accounts": { accounts: [cuenta()] },
    });
    renderWithApi(<Worth />, api);
    expect(await screen.findByText(/No existe la cuenta de prueba/)).toBeTruthy();
    expect((await screen.findByTestId("cuenta-patrimonio")).getAttribute("href")).toBe(
      "#/movimientos?cuenta=personal",
    );
  });

  it("sin vivienda la zona se llama solo «Inversiones»", async () => {
    const w = worth();
    const { api } = fakeApi({
      "GET /api/net-worth": { ...w, assets: w.assets.filter((a) => a.kind !== "HOME") },
    });
    renderWithApi(<Worth />, api);
    expect(await screen.findByRole("heading", { name: "Inversiones" })).toBeTruthy();
  });

  it("sin cuentas, dice que se dan de alta en Ajustes > Cuentas y lleva allí (023)", async () => {
    const { api } = fakeApi({
      "GET /api/net-worth": worth(),
      "GET /api/accounts": { accounts: [] },
    });
    renderWithApi(<Worth />, api);
    const link = await screen.findByRole("link", { name: "Ajustes > Cuentas" });
    expect(link.getAttribute("href")).toBe("#/ajustes/cuentas");
  });
});
