// @vitest-environment jsdom
/**
 * Modo privado (encargo 010, P1; H1-H5): con el modo puesto, ninguna pantalla deja un importe en el
 * texto ni en las etiquetas, y ningún nombre accesible lleva «•». Todo con datos inventados.
 */
import { setAmountsHidden } from "@finanzas/panel";
import { DEFAULT_ALERT_SETTINGS } from "@finanzas/schema";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Fragment, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiProvider } from "./ApiContext";
import type { Api } from "./api";
import { GraficaLinea } from "./cristal/GraficaLinea";
import { PRIVACY_KEY, PrivacyProvider, usePrivacy } from "./privacy";
import { Bank } from "./screens/Bank";
import { Bills } from "./screens/Bills";
import { detail, free, month, payday, proposal } from "./screens/bills/test-data";
import { Entries } from "./screens/Entries";
import { Home } from "./screens/Home";
import { Investment } from "./screens/Investment";
import { Loan } from "./screens/Loan";
import { Abierta } from "./screens/review/abierta";
import { AjustesAvisos, Settings } from "./screens/Settings";
import { Worth } from "./screens/Worth";
import { fakeApi } from "./testUtils";

/** Un importe en el texto: «12,34 €» o «12 €» (con cualquier espacio). */
const AMOUNT = /\d[\d.]*,\d{2}\s?€|\d\s?€/;
const NB = " ";
const NNBSP = String.fromCharCode(0x202f);
const NOW = () => new Date("2026-11-07T08:00:00Z");

beforeEach(() => {
  localStorage.clear();
  window.location.hash = "";
  localStorage.setItem(PRIVACY_KEY, "1");
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  setAmountsHidden(false);
});

/** Pinta con el modo ya guardado, como al abrir la app. */
function show(ui: ReactElement, api: Api) {
  return render(
    <PrivacyProvider>
      <Repinta>
        <ApiProvider value={api}>{ui}</ApiProvider>
      </Repinta>
    </PrivacyProvider>,
  );
}

/** Lo que hace App: repintar la zona de pantallas al cambiar el modo. */
function Repinta({ children }: { children: ReactElement }) {
  const { hidden } = usePrivacy();
  return <Fragment key={hidden ? "oculto" : "visible"}>{children}</Fragment>;
}

/** Todas las etiquetas que lee un lector de pantalla. */
function labels(root: ParentNode): string[] {
  return [...root.querySelectorAll("[aria-label],[title],[alt]")].flatMap((el) =>
    ["aria-label", "title", "alt"].flatMap((a) => el.getAttribute(a) ?? []),
  );
}

function expectNoAmounts(root: HTMLElement = document.body) {
  expect(root.textContent ?? "").not.toMatch(AMOUNT);
  for (const l of labels(root)) {
    expect(l, `etiqueta: ${l}`).not.toMatch(AMOUNT);
    expect(l, `etiqueta con «•»: ${l}`).not.toContain("•");
  }
  // Lo que solo lee el lector dice «importe oculto», nunca la máscara.
  for (const el of root.querySelectorAll(".sr-only"))
    expect(el.textContent ?? "", "lector").not.toContain("•");
}

// ---------- Inicio ----------
const entry = (id: string, description: string, amountCents: number) => ({
  id,
  type: amountCents > 0 ? ("DEPOSIT" as const) : ("WITHDRAWAL" as const),
  status: "POSTED" as const,
  occurredAt: "2026-11-06T10:00:00.000Z",
  effectiveDate: "2026-11-06",
  description,
  accountId: "bbva",
  amountCents,
  counterpartAccountId: "x",
  categoryId: null,
  categorySource: null,
  ruleId: null,
  reviewedAt: null,
});

const panel = () => ({
  today: "2026-11-07",
  month: "2026-11",
  dataAsOf: "2026-11-07T06:02:00.000Z",
  balance: {
    totalCents: 1688535,
    previousCloseCents: 1765335,
    previousCloseDate: "2026-10-31",
    excludesInvestments: true,
    investmentsPriceDate: null,
  },
  accounts: [
    {
      accountId: "bbva",
      name: "BBVA personal",
      balanceCents: 1720775,
      source: "BANK",
      updatedAt: "2026-11-07T06:02:00.000Z",
    },
    {
      accountId: "efectivo",
      name: "Efectivo",
      balanceCents: -32240,
      source: "MANUAL",
      updatedAt: null,
    },
  ],
  history: [
    { month: "2026-10", date: "2026-10-31", closeCents: 1765335 },
    { month: "2026-11", date: "2026-11-07", closeCents: 1688535 },
  ],
  incomeExpense: {
    incomeCents: 100000,
    expenseCents: 176840,
    previous: { month: "2026-10", incomeCents: 210000, expenseCents: 190000 },
  },
  groups: [
    {
      categoryId: "casa",
      name: "Casa",
      icon: null,
      totalCents: 120000,
      averagePrevious3Cents: 100000,
      isNew: false,
      details: [
        {
          categoryId: "vivienda",
          name: "Vivienda",
          totalCents: 100000,
          averagePrevious3Cents: 90000,
        },
      ],
    },
    {
      categoryId: "suscripciones",
      name: "Suscripciones",
      icon: null,
      totalCents: 56840,
      averagePrevious3Cents: null,
      isNew: true,
      details: [],
    },
  ],
  recent: [entry("e1", "COMPRA DE PRUEBA", -3862), entry("e2", "INGRESO DE PRUEBA", 100000)],
  reviewPendingCount: 0,
  investments: null,
});

describe("Inicio con el modo puesto", () => {
  it("sin importes en el texto ni en las etiquetas (fichas y «cómo va el mes» incluidos); las fechas siguen", async () => {
    const { api } = fakeApi({ "GET /api/panel": panel() });
    show(<Home now={NOW} />, api);
    await screen.findByText("Cómo va noviembre");
    expectNoAmounts();
    expect(document.querySelectorAll("[data-testid=ficha-cuenta]").length).toBeGreaterThan(0);
    expect(screen.getByText("sábado 7 nov")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mostrar importes" })).toBeTruthy();
  });

  it("el ojo lo pone y lo quita, y se recuerda en el dispositivo (H3)", async () => {
    localStorage.clear();
    const user = userEvent.setup();
    const { api } = fakeApi({ "GET /api/panel": panel() });
    show(<Home now={NOW} />, api);
    await screen.findByText(`16.885,35${NNBSP}€`.replace(NNBSP, NB));
    await user.click(screen.getByRole("button", { name: "Ocultar importes" }));
    await screen.findByRole("button", { name: "Mostrar importes" });
    expect(localStorage.getItem(PRIVACY_KEY)).toBe("1");
    await screen.findByText("Cómo va noviembre");
    expectNoAmounts();
    expect(
      screen.getByRole("button", { name: "Mostrar importes" }).getAttribute("aria-pressed"),
    ).toBe("true");
    await user.click(screen.getByRole("button", { name: "Mostrar importes" }));
    await screen.findByText(`16.885,35${NB}€`);
    expect(localStorage.getItem(PRIVACY_KEY)).toBeNull();
  });

  it("al volver a abrir sigue puesto (H3)", async () => {
    const { api } = fakeApi({ "GET /api/panel": panel() });
    const first = show(<Home now={NOW} />, api);
    await screen.findByText("Cómo va noviembre");
    first.unmount();
    setAmountsHidden(false);
    show(<Home now={NOW} />, api);
    await screen.findByText("Cómo va noviembre");
    expectNoAmounts();
  });

  it("sin localStorage (lanza) empieza apagado y el ojo sigue funcionando", async () => {
    const boom = () => {
      throw new Error("bloqueado");
    };
    const spies = [
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(boom),
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(boom),
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(boom),
    ];
    try {
      const user = userEvent.setup();
      const { api } = fakeApi({ "GET /api/panel": panel() });
      show(<Home now={NOW} />, api);
      await screen.findByText(`16.885,35${NB}€`);
      await user.click(screen.getByRole("button", { name: "Ocultar importes" }));
      await screen.findByRole("button", { name: "Mostrar importes" });
      await user.click(screen.getByRole("button", { name: "Mostrar importes" }));
      await screen.findByRole("button", { name: "Ocultar importes" });
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

// ---------- Movimientos ----------
describe("Movimientos con el modo puesto", () => {
  it("sin importes", async () => {
    const e = {
      id: "p1",
      type: "WITHDRAWAL",
      status: "POSTED",
      origin: "FILE",
      occurredAt: "2026-11-02T10:00:00Z",
      effectiveDate: "2026-11-02",
      description: "COMPRA DE PRUEBA",
      accountId: "bbva",
      amountCents: -1000,
      counterpartAccountId: "sin-categoria",
      categoryId: null,
      categorySource: null,
      ruleId: null,
      reviewedAt: null,
    };
    const { api } = fakeApi({
      "GET /api/accounts": { accounts: [] },
      "GET /api/categories": { categories: [] },
      "GET /api/entries/p1/merchant": { merchant: null, others: 0, manual: 0, ruleId: null },
      "GET /api/entries/p1": {
        ...e,
        splits: [],
        reimbursements: [],
        categorySource: "AI",
        explanation: "Cuadra con un pago de 12,00 € del mes pasado.",
        sourceEvents: [{ id: "ev1", rawText: "COMPRA 12,34 EUR EN COMERCIO DE PRUEBA" }],
      },
      "GET /api/entries/p2": { ...e, id: "p2", explanation: null, sourceEvents: [] },
      "GET /api/entries": {
        entries: [e, { ...e, id: "p2", description: "OTRA DE PRUEBA", amountCents: 250000 }],
        nextCursor: null,
      },
    });
    show(<Entries />, api);
    await screen.findByText("COMPRA DE PRUEBA");
    expectNoAmounts();
    // El detalle (explicación del servidor y texto original) también.
    await userEvent.click(screen.getByText("COMPRA DE PRUEBA"));
    await screen.findByText("Texto original");
    expectNoAmounts();
  });
});

// ---------- Recibos ----------
describe("Recibos con el modo puesto", () => {
  it("la pantalla y sus hojas, sin importes", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi({
      "GET /api/bills": month(),
      "GET /api/bills/tel": detail(),
      "GET /api/bills/proposals": { proposals: [proposal()] },
    });
    show(<Bills />, api);
    await screen.findByText("Queda por pagar");
    expectNoAmounts();
    await user.click(await screen.findByRole("button", { name: /Libre hasta la nómina/ }));
    await screen.findByRole("dialog", { name: "Libre hasta la nómina" });
    expectNoAmounts();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /Movitel/ }));
    await screen.findByRole("dialog");
    expectNoAmounts();
  });

  it("libre negativo y nómina retrasada, también sin importes", async () => {
    const { api } = fakeApi({
      "GET /api/bills": month({
        free: { ...free, freeCents: -21430 },
        payday: { ...payday, late: true },
      }),
    });
    show(<Bills />, api);
    await screen.findByText(/Te faltan/);
    expectNoAmounts();
  });
});

// ---------- Patrimonio ----------
const loanItem = (over: Record<string, unknown> = {}) => ({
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
const worthItem = (over: Record<string, unknown> = {}) => ({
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
const worth = {
  netCents: 12_748_200,
  assetsCents: 27_000_000,
  debtsCents: 14_251_800,
  assets: [
    worthItem(),
    worthItem({
      id: "fund",
      kind: "FUND",
      name: "Fondo de prueba",
      valueCents: 1_080_000,
      asOf: "2026-11-05",
    }),
    worthItem({
      id: "pias",
      kind: "PIAS",
      name: "PIAS",
      valueCents: 71_340,
      asOf: "2026-10-02",
      stale: true,
    }),
  ],
  loans: [loanItem()],
  paidOff: [],
  missingPending: [],
  previousNetCents: 12_619_600,
  dataAt: "2026-11-07T06:02:00.000Z",
};

describe("Patrimonio con el modo puesto", () => {
  it("sin importes", async () => {
    const { api } = fakeApi({ "GET /api/net-worth": worth });
    show(<Worth />, api);
    await screen.findByText("Hipoteca de prueba");
    expectNoAmounts();
  });
});

// ---------- Un préstamo ----------
const loanRow = (n: number, dueOn: string, pending: number) => ({
  n,
  dueOn,
  paymentCents: 100_000,
  principalCents: 90_000,
  interestCents: 10_000,
  pendingCents: pending,
  paid: n <= 2,
  next: n === 3,
});
const loanDetail = {
  ...loanItem({
    pendingCents: 420_000,
    myPendingCents: 420_000,
    paymentCents: 100_000,
    endsOn: "2027-02-26",
    installmentsLeft: 4,
  }),
  terms: {
    principalCents: 600_000,
    signedOn: "2026-08-10",
    firstDueOn: "2026-09-30",
    termMonths: 6,
    rateE6: 23_500,
    dueRule: "EOM",
    dueDay: null,
    businessDay: "PREVIOUS",
    dayCount: "30_360",
    adjustment: "NONE",
  },
  feeTiers: [],
  rows: [
    loanRow(1, "2026-09-30", 510_000),
    loanRow(2, "2026-10-30", 420_000),
    loanRow(3, "2026-11-30", 330_000),
    loanRow(4, "2026-12-31", 240_000),
  ],
  compensation: null,
  interestPaidCents: 20_000,
  interestLeftCents: 40_000,
};

describe("Un préstamo con el modo puesto", () => {
  it("sin importes", async () => {
    const { api } = fakeApi({ "GET /api/loans/hipoteca": loanDetail });
    show(<Loan id="hipoteca" today={new Date("2026-11-12T10:00:00Z")} />, api);
    await screen.findByText("Hipoteca de prueba");
    expectNoAmounts();
  });
});

// ---------- Inversión ----------
describe("Inversión con el modo puesto", () => {
  it("sin importes, con la aportación programada tapada", async () => {
    const { api } = fakeApi({
      "GET /api/fund": {
        position: {
          fundId: "fondo-de-prueba",
          isin: "XX0000000000",
          name: "Fondo de prueba",
          unitsE6: 700_000_000,
          plannedUnitsE6: 0,
          contributedCents: 120_000,
          plannedCents: 0,
          price: { date: "2026-11-10", navE4: 143_854, source: "YAHOO" },
          valueCents: 100_700,
          gainCents: -19_300,
          gainBasisPoints: -1_608,
          pendingPriceCount: 0,
          lastStatementDate: "2026-10-30",
        },
        rule: { id: "r1", amountCents: 5_000, weekday: 1, validFrom: "2026-11-02", paused: false },
        planned: [
          {
            id: "p3",
            dueDate: "2026-11-09",
            amountCents: 5_000,
            status: "PLANNED",
            unitsE6: 347_000,
          },
        ],
      },
    });
    show(<Investment today={new Date("2026-11-12T10:00:00Z")} />, api);
    await screen.findByText(/Aportación de/);
    expectNoAmounts();
  });
});

// ---------- Revisión ----------
describe("Revisión con el modo puesto", () => {
  it("las explicaciones del servidor, tapadas", async () => {
    const { api } = fakeApi({
      "GET /api/review": {
        uncategorized: [
          {
            merchant: "COMERCIO DE PRUEBA",
            count: 2,
            totalCents: -12345,
            proposal: {
              id: "cp_1",
              categoryId: null,
              confidence: 0.6,
              explanation: "Parece un comercio; el pago de 123,45 € se repite.",
              searches: [],
              source: "AI",
            },
            entries: [
              entry("e1", "COMPRA DE PRUEBA", -5000),
              entry("e2", "COMPRA DE PRUEBA", -7345),
            ],
          },
        ],
        pending: [],
        transfers: [],
        matches: [],
        notifications: [],
        months: [{ month: "2026-10", count: 2 }],
        total: 1,
      },
      "GET /api/categories": { categories: [] },
      "GET /api/proposals": { entries: [], rules: [] },
      "GET /api/ingest/status": { devices: [], hiddenContentLast30Days: 0 },
      "GET /api/stats/review-rate": [],
    });
    show(<Abierta />, api);
    await screen.findByText("COMERCIO DE PRUEBA");
    expectNoAmounts();
  });
});

// ---------- Banco ----------
describe("Banco con el modo puesto", () => {
  it("el descuadre, sin importes", async () => {
    const { api } = fakeApi({
      "GET /api/bank/status": {
        configured: true,
        connections: [
          {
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
            accounts: [
              { ref: "r1", accountId: "bbva-personal", name: "BBVA personal", ibanLast4: "1234" },
            ],
            unlinkedAccounts: [],
          },
        ],
        authorizing: [],
        mismatches: [
          {
            accountId: "bbva-personal",
            accountName: "BBVA personal",
            date: "2026-11-05",
            checkedAt: "2026-11-05T06:00:00Z",
            bankBalanceCents: 123456,
            ledgerBalanceCents: 120000,
          },
        ],
        recentRuns: [],
      },
      "GET /api/bank/aspsps": {
        country: "ES",
        aspsps: [],
        fetchedAt: "2026-11-05T06:00:00Z",
        stale: false,
      },
      "GET /api/setup": { state: "DONE", start: null, accounts: [], archived: [] },
    });
    show(<Bank />, api);
    await screen.findByText(/el banco dice/);
    expectNoAmounts();
  });
});

// ---------- Ajustes ----------
describe("Ajustes con el modo puesto", () => {
  it("sin importes", async () => {
    const { api } = fakeApi({
      "GET /api/alerts/settings": DEFAULT_ALERT_SETTINGS,
      "GET /api/assistant/profile": {
        written: null,
        updatedAt: null,
        generated: {},
        text: "Perfil de prueba.",
      },
    });
    const portada = show(<Settings />, api);
    await screen.findByText("Tu dinero");
    expectNoAmounts();
    portada.unmount();
    show(<AjustesAvisos />, api);
    await screen.findAllByRole("switch");
    expectNoAmounts();
  });
});

// ---------- Gráfica ----------
describe("GraficaLinea con el modo puesto (H2)", () => {
  it("ni ejes ni etiquetas llevan importes", () => {
    setAmountsHidden(true);
    const { container } = render(
      <GraficaLinea
        etiqueta="Saldo de prueba"
        puntos={[
          { date: "2026-09-30", cents: 1_000_000, label: "Cierre del 30 sep" },
          { date: "2026-10-31", cents: 1_200_000, label: "Hoy, 31 oct" },
        ]}
      />,
    );
    expectNoAmounts(container);
  });
});
