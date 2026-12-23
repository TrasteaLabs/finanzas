// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { chartSummary, EJE_PX, formatRate, Loan, useEscalaSvg, yearlyBars } from "./Loan";

const NB = " ";
const NNBSP = String.fromCharCode(0x202f);
const TODAY = new Date("2026-11-12T10:00:00Z");

/** Cuadro inventado de 6 cuotas: dos pagadas, la tercera es la próxima. */
const row = (n: number, dueOn: string, pending: number, over: Record<string, unknown> = {}) => ({
  n,
  dueOn,
  paymentCents: 100_000,
  principalCents: 90_000,
  interestCents: 10_000,
  pendingCents: pending,
  paid: n <= 2,
  next: n === 3,
  ...over,
});
const rows = [
  row(1, "2026-09-30", 510_000),
  row(2, "2026-10-30", 420_000),
  row(3, "2026-11-30", 330_000),
  row(4, "2026-12-31", 240_000),
  row(5, "2027-01-29", 150_000),
  row(6, "2027-02-26", 0, {
    paymentCents: 160_000,
    principalCents: 150_000,
    interestCents: 10_000,
  }),
];
const terms = {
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
};
const detail = (over: Record<string, unknown> = {}) => ({
  id: "hipoteca",
  name: "Hipoteca de prueba",
  lender: "Banco de prueba",
  sharePct: 100,
  pendingCents: 420_000,
  myPendingCents: 420_000,
  paidPct: 30,
  endsOn: "2027-02-26",
  installmentsLeft: 4,
  paymentCents: 100_000,
  rateE6: 23_500,
  closedOn: null,
  securesHome: false,
  terms,
  feeTiers: [],
  rows,
  compensation: null,
  interestPaidCents: 20_000,
  interestLeftCents: 40_000,
  ...over,
});
const side = (payment: number, endsOn: string, interest: number) => ({
  paymentCents: payment,
  endsOn,
  interestLeftCents: interest,
});
const sim = (over: Record<string, unknown> = {}) => ({
  before: side(100_000, "2027-02-26", 40_000),
  after: side(80_000, "2027-01-29", 28_000),
  savedInterestCents: 12_000,
  installmentsSaved: 1,
  feeCents: 2_500,
  feeIsMax: true,
  paysOff: false,
  ...over,
});
const routes = (over: Record<string, unknown> = {}) => ({
  "GET /api/loans/hipoteca": detail(),
  ...over,
});

beforeEach(() => {
  window.location.hash = "";
});

/** Lo que va en hojas (024) se abre con su botón. */
async function abrir(boton: string, titulo = boton): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: boton }));
  return screen.getByRole("dialog", { name: titulo });
}

describe("ayudas de la ficha", () => {
  it("el tipo se escribe sin ceros de más", () => {
    expect(formatRate(23_500)).toBe("2,35 %");
    expect(formatRate(30_000)).toBe("3 %");
    expect(formatRate(0)).toBe("0 %");
    expect(formatRate(12_345)).toBe("1,2345 %");
  });

  it("la gráfica agrupa capital e intereses por año", () => {
    expect(yearlyBars(rows as never)).toEqual([
      { year: "2026", principalCents: 360_000, interestCents: 40_000 },
      { year: "2027", principalCents: 240_000, interestCents: 20_000 },
    ]);
  });

  it("el resumen en texto dice lo que queda, hasta cuándo y los intereses", () => {
    const text = chartSummary(detail() as never);
    expect(text).toContain("Quedan 4.200");
    expect(text).toContain("hasta febrero de 2027");
    expect(text).toContain("llevas pagados 200");
    expect(text).toContain("te quedan 400");
    expect(
      chartSummary(detail({ interestPaidCents: 0, interestLeftCents: 0, endsOn: null }) as never),
    ).toBe(`Quedan 4.200${NNBSP}€. Este préstamo no tiene intereses.`);
  });
});

function Prueba() {
  const { ref, escala } = useEscalaSvg(560, 168);
  return (
    <svg ref={ref} viewBox="0 0 560 168" aria-label="prueba" role="img">
      <text data-testid="eje" fontSize={EJE_PX / escala}>
        2026
      </text>
    </svg>
  );
}

describe("eje de años a tamaño real (012)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("la letra del eje mide 11 px en pantalla aunque el SVG encoja", () => {
    let avisar: () => void = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          avisar = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    let ancho = 560;
    const proto = SVGElement.prototype as unknown as { getBoundingClientRect: () => DOMRect };
    const antes = proto.getBoundingClientRect;
    proto.getBoundingClientRect = () => ({ width: ancho, height: (ancho * 168) / 560 }) as DOMRect;
    try {
      render(<Prueba />);
      expect(Number(screen.getByTestId("eje").getAttribute("font-size"))).toBe(EJE_PX);
      ancho = 280; // la mitad: en unidades del viewBox, la letra tiene que doblar
      act(() => avisar());
      expect(Number(screen.getByTestId("eje").getAttribute("font-size"))).toBe(EJE_PX * 2);
      expect(EJE_PX).toBeGreaterThanOrEqual(11);
    } finally {
      proto.getBoundingClientRect = antes;
    }
  });
});

describe("Loan: la ficha", () => {
  it("lo que debes, lo pagado, cuota, tipo, intereses y la gráfica con su resumen", async () => {
    const { api } = fakeApi(routes());
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    expect(await screen.findByRole("heading", { name: "Hipoteca de prueba" })).toBeTruthy();
    expect(screen.getByText("Lo que debes")).toBeTruthy();
    expect(screen.getByText("Quedan 4 cuotas")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: /^Devuelto el 30/ })).toBeTruthy();
    expect(screen.getByText("Intereses pagados")).toBeTruthy();
    expect(screen.getByText("Intereses por pagar")).toBeTruthy();
    expect(screen.getByText("2,35 %")).toBeTruthy();
    const chart = screen.getByRole("img", { name: /Quedan 4\.200/ });
    expect(chart).toBeTruthy();
    expect(screen.getByText("Capital (baja tu deuda)")).toBeTruthy();
    expect(screen.getByText("Intereses (lo que cuesta)")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Volver a Patrimonio" }).getAttribute("href")).toBe(
      "#/patrimonio",
    );
  });

  it("«Todas las cuotas» abre su hoja: «Pagada», «Próxima» y el reparto de cada una", async () => {
    const { api } = fakeApi(routes());
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    const dialog = await abrir("Todas las cuotas");
    expect(within(dialog).getAllByText("Pagada")).toHaveLength(2);
    const next = within(dialog).getByText("Próxima").closest("li") as HTMLElement;
    expect(next.textContent).toContain("30/11/2026");
    expect(next.textContent).toMatch(/capital 900,00\s€ · intereses 100,00\s€/);
    expect(within(next).getByText(`quedan 3.300,00${NB}€`)).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("un cuadro largo enseña unas filas y se despliega con «Mostrar las N cuotas»", async () => {
    const many = Array.from({ length: 100 }, (_, i) =>
      row(i + 1, `2027-${String((i % 12) + 1).padStart(2, "0")}-15`, 600_000 - (i + 1) * 5_000, {
        paid: i < 2,
        next: i === 2,
      }),
    );
    const { api } = fakeApi(routes({ "GET /api/loans/hipoteca": detail({ rows: many }) }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("Todas las cuotas");
    expect(screen.getByText("Faltan 52.")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(48);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar las 100 cuotas" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(100);
    expect(screen.queryByText(/^Faltan/)).toBeNull();
  });

  it("una cuota de un préstamo sin intereses no lleva intereses y dice «sin intereses»", async () => {
    const free = detail({
      rateE6: 0,
      interestPaidCents: 0,
      interestLeftCents: 0,
      rows: rows.map((r) => ({ ...r, interestCents: 0 })),
    });
    const { api } = fakeApi(routes({ "GET /api/loans/hipoteca": free }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    const dialog = await abrir("Todas las cuotas");
    expect(dialog.textContent).toContain("capital 900,00");
    expect(dialog.textContent).not.toContain("intereses");
    expect(screen.getByText("Tipo 0 % sin intereses")).toBeTruthy();
    expect(screen.queryByRole("img", { name: /Quedan/ })).toBeNull();
    expect(screen.queryByText("Intereses pagados")).toBeNull();
  });

  it("préstamo compartido: «tu parte» y el aviso de la devolución pendiente con su nombre", async () => {
    const shared = detail({
      sharePct: 50,
      compensation: { name: "Marta", monthPending: "2026-11", lastOn: null, lastCents: null },
    });
    const { api } = fakeApi(routes({ "GET /api/loans/hipoteca": shared }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    expect(await screen.findByText(/tu parte: 50 %/)).toBeTruthy();
    expect(screen.getByText("Marta aún no ha pasado su parte de noviembre")).toBeTruthy();
  });

  it("sin saldo puesto: lo pide con «Poner el saldo pendiente» y no enseña simulador ni 0 €", async () => {
    const none = detail({ pendingCents: null, myPendingCents: null });
    const { api } = fakeApi(routes({ "GET /api/loans/hipoteca": none }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    expect(await screen.findByText(/Aún no me has dicho cuánto queda por pagar/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "¿Y si amortizo?" })).toBeNull();
    expect(screen.queryByText("Lo que debes")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Poner el saldo pendiente" }));
    expect(screen.getByRole("dialog", { name: "Ajustar el saldo" })).toBeTruthy();
  });

  it("pagado: «Lo que debías», «Pagado el…», 100 % y la banda de que ya no está en Debo", async () => {
    const paid = detail({
      pendingCents: 0,
      myPendingCents: 0,
      paidPct: 100,
      closedOn: "2026-11-05",
      rows: rows.map((r) => ({ ...r, paid: true, next: false })),
    });
    const { api } = fakeApi(routes({ "GET /api/loans/hipoteca": paid }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    expect(await screen.findByText("Lo que debías")).toBeTruthy();
    expect(screen.getByText("Pagado el 05/11/2026")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: /^Devuelto el 100/ })).toBeTruthy();
    expect(screen.getByText(/ya no aparece en Debo/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "¿Y si amortizo?" })).toBeNull();
    const dialog = await abrir("Todas las cuotas");
    expect(within(dialog).getAllByText("Pagada")).toHaveLength(6);
  });

  it("un error del servidor se enseña con «Reintentar»", async () => {
    const { api } = fakeApi({
      "GET /api/loans/hipoteca": new Error("No existe el préstamo hipoteca."),
    });
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    expect(await screen.findByText(/No existe el préstamo/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });
});

describe("Loan: el simulador", () => {
  it("sin importe no calcula; con importe compara y dice «Te ahorras…» con la comisión como máximo", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(routes({ "POST /api/loans/hipoteca/simulate": sim() }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("¿Y si amortizo?");
    expect(screen.getByText("Escribe un importe para ver qué pasaría.")).toBeTruthy();
    expect(screen.getByText("Solo es un cálculo: no apunto nada.")).toBeTruthy();
    expect(calls.some((c) => c.key.includes("simulate"))).toBe(false);
    await user.type(screen.getByLabelText("Importe a amortizar (€)"), "2.000,50");
    await screen.findByText(/Te ahorras 120 € en intereses/);
    expect(screen.getByText(/1 cuota menos/)).toBeTruthy();
    expect(screen.getByText(/como mucho 25 €/)).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Sin amortizar" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Amortizando" })).toBeTruthy();
    expect(calls.filter((c) => c.key.includes("simulate")).at(-1)?.body).toEqual({
      amountCents: 200_050,
      on: "2026-11-30",
      mode: "REDUCE_TERM",
    });
  });

  it("cambiar el modo vuelve a calcular, con teclado", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(routes({ "POST /api/loans/hipoteca/simulate": sim() }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("¿Y si amortizo?");
    await user.type(screen.getByLabelText("Importe a amortizar (€)"), "1000");
    await screen.findByText(/Te ahorras/);
    const bajar = screen.getByRole("radio", { name: "Bajar la cuota" });
    bajar.focus();
    expect(document.activeElement).toBe(bajar);
    await user.keyboard(" ");
    await waitFor(() =>
      expect(
        calls
          .filter((c) => c.key.includes("simulate"))
          .map((c) => (c.body as { mode: string }).mode),
      ).toContain("REDUCE_PAYMENT"),
    );
  });

  it("mayor que lo que debes: «queda pagado»; un importe mal escrito avisa sin llamar", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(
      routes({
        "POST /api/loans/hipoteca/simulate": sim({
          paysOff: true,
          after: null,
          savedInterestCents: 40_000,
        }),
      }),
    );
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("¿Y si amortizo?");
    const field = screen.getByLabelText("Importe a amortizar (€)");
    await user.type(field, "mucho");
    expect((await screen.findByRole("alert")).textContent).toMatch(/Escribe un importe/);
    expect(calls.some((c) => c.key.includes("simulate"))).toBe(false);
    await user.clear(field);
    await user.type(field, "99999");
    await screen.findByText("Si pagas todo, el préstamo queda pagado.");
  });

  it("sin comisión no la nombra, con comisión exacta no dice «como mucho», y un error se enseña", async () => {
    const user = userEvent.setup();
    let answer: unknown = sim({ feeCents: 0 });
    const { api } = fakeApi(routes({ "POST /api/loans/hipoteca/simulate": () => answer }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("¿Y si amortizo?");
    const field = screen.getByLabelText("Importe a amortizar (€)");
    await user.type(field, "1000");
    await screen.findByText(/Te ahorras/);
    expect(screen.queryByText(/Comisión por amortizar/)).toBeNull();
    answer = sim({ feeCents: 2_500, feeIsMax: false, installmentsSaved: 0 });
    await user.type(field, "1");
    await screen.findByText(/Comisión por amortizar: 25 €/);
    expect(screen.queryByText(/cuotas? menos/)).toBeNull();
    answer = new Error("La fecha no vale.");
    await user.type(field, "1");
    expect((await screen.findByRole("alert")).textContent).toBe("La fecha no vale.");
  });
});

describe("Loan: los paneles «Cambiar el tipo» y «Ajustar el saldo»", () => {
  it("cambiar el tipo enseña la cuota nueva con el mismo plazo y solo entonces deja aplicarlo", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(
      routes({
        "POST /api/loans/hipoteca/rate": (b: { confirm: boolean }) => ({
          paymentBeforeCents: 100_000,
          paymentAfterCents: 95_000,
          rewritesPast: false,
          applied: b.confirm,
        }),
      }),
    );
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("Configurar");
    const dialog = await abrir("Cambiar el tipo");
    await user.type(within(dialog).getByLabelText("Tipo nuevo (%)"), "1,9");
    await user.click(within(dialog).getByRole("button", { name: "Ver la cuota nueva" }));
    await within(dialog).findByText(/Lo anterior no cambia/);
    expect(within(dialog).getByText(`1.000,00${NB}€`)).toBeTruthy();
    expect(within(dialog).getByText(`950,00${NB}€`)).toBeTruthy();
    expect(calls.find((c) => c.key.endsWith("/rate"))?.body).toEqual({
      rateE6: 19_000,
      fromInstallment: 3,
      confirm: false,
    });
    await user.click(within(dialog).getByRole("button", { name: "Aplicar el cambio" }));
    await screen.findByText("Tipo cambiado.");
    expect(calls.filter((c) => c.key.endsWith("/rate")).at(-1)?.body).toMatchObject({
      confirm: true,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("un tipo mal escrito, una cuota ya vencida y un error se dicen", async () => {
    const user = userEvent.setup();
    let answer: unknown = {
      paymentBeforeCents: 1,
      paymentAfterCents: 2,
      rewritesPast: true,
      applied: false,
    };
    const { api } = fakeApi(routes({ "POST /api/loans/hipoteca/rate": () => answer }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("Configurar");
    const dialog = await abrir("Cambiar el tipo");
    await user.click(within(dialog).getByRole("button", { name: "Ver la cuota nueva" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/Escribe el tipo/);
    await user.type(within(dialog).getByLabelText("Tipo nuevo (%)"), "2");
    await user.click(within(dialog).getByRole("button", { name: "Ver la cuota nueva" }));
    await within(dialog).findByText(/Esa cuota ya venció/);
    answer = new Error("Esa cuota no existe.");
    await user.clear(within(dialog).getByLabelText("Desde la cuota"));
    await user.type(within(dialog).getByLabelText("Desde la cuota"), "99");
    await user.click(within(dialog).getByRole("button", { name: "Ver la cuota nueva" }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Esa cuota no existe.");
  });

  it("ajustar el saldo: «la app calculaba X; tú dices Y» y «Usar el tuyo» lo aplica", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(
      routes({
        "POST /api/loans/hipoteca/balance": (b: { confirm: boolean }) => ({
          computedPendingCents: 420_000,
          statedPendingCents: 415_000,
          diffCents: -5_000,
          matchedPayments: 0,
          toReview: 0,
          ...(b.confirm ? {} : {}),
        }),
      }),
    );
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    const dialog = await abrir("Actualizar", "Ajustar el saldo");
    await user.type(within(dialog).getByLabelText("Lo que te queda por pagar (€)"), "4.150");
    await user.click(within(dialog).getByRole("button", { name: "Comparar" }));
    await within(dialog).findByText(/la app calculaba 4\.200,00.€; tú dices 4\.150,00.€/);
    expect(calls.find((c) => c.key.endsWith("/balance"))?.body).toEqual({
      on: "2026-11-12",
      pendingCents: 415_000,
      confirm: false,
    });
    await user.click(within(dialog).getByRole("button", { name: "Usar el tuyo" }));
    await screen.findByText("Saldo ajustado.");
    expect(calls.filter((c) => c.key.endsWith("/balance")).at(-1)?.body).toMatchObject({
      confirm: true,
    });
  });

  it("si coinciden lo dice; «Usar el de la app» cierra sin tocar; un importe mal escrito avisa", async () => {
    const user = userEvent.setup();
    const { api, calls } = fakeApi(
      routes({
        "POST /api/loans/hipoteca/balance": {
          computedPendingCents: 420_000,
          statedPendingCents: 420_000,
          diffCents: 0,
          matchedPayments: 0,
          toReview: 0,
        },
      }),
    );
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    const dialog = await abrir("Actualizar", "Ajustar el saldo");
    await user.click(within(dialog).getByRole("button", { name: "Comparar" }));
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(/Escribe cuánto/);
    await user.type(within(dialog).getByLabelText("Lo que te queda por pagar (€)"), "4200");
    await user.click(within(dialog).getByRole("button", { name: "Comparar" }));
    await within(dialog).findByText("Coinciden: no hay nada que ajustar.");
    await user.click(within(dialog).getByRole("button", { name: "Usar el de la app" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      calls
        .filter((c) => c.key.endsWith("/balance"))
        .every((c) => !(c.body as { confirm: boolean }).confirm),
    ).toBe(true);
  });
});

describe("Loan: la deuda de la vivienda (P9)", () => {
  it("el interruptor se mueve con teclado, avisa al servidor y enseña el enlace a la vivienda", async () => {
    const user = userEvent.setup();
    let securesHome = false;
    const { api, calls } = fakeApi(
      routes({
        "GET /api/loans/hipoteca": () => detail({ securesHome }),
        "POST /api/loans/hipoteca/home": (b: unknown) => {
          securesHome = (b as { securesHome: boolean }).securesHome;
          return detail({ securesHome });
        },
      }),
    );
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("Configurar");
    const toggle = screen.getByRole("switch", { name: "Esta deuda es de la vivienda" });
    expect((toggle as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole("link", { name: "Ver la vivienda" })).toBeNull();
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    await user.keyboard(" ");
    await waitFor(() =>
      expect(calls.find((c) => c.key === "POST /api/loans/hipoteca/home")?.body).toEqual({
        securesHome: true,
      }),
    );
    expect(await screen.findByText(/Apuntado: esta deuda es de la vivienda/)).toBeTruthy();
    const link = await screen.findByRole("link", { name: "Ver la vivienda" });
    expect(link.getAttribute("href")).toBe("#/vivienda");
    await abrir("Configurar");
    expect(
      (screen.getByRole("switch", { name: "Esta deuda es de la vivienda" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });

  it("si el servidor falla lo dice y el interruptor sigue como estaba", async () => {
    const user = userEvent.setup();
    const { api } = fakeApi(
      routes({ "POST /api/loans/hipoteca/home": new Error("El servidor de casa no contesta.") }),
    );
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("Configurar");
    const toggle = screen.getByRole("switch", { name: "Esta deuda es de la vivienda" });
    await user.click(toggle);
    expect(await screen.findByText("No he podido guardarlo. Prueba otra vez.")).toBeTruthy();
    expect((toggle as HTMLInputElement).checked).toBe(false);
  });
});

describe("Loan: editar un préstamo mal dado de alta (024)", () => {
  const seen = (over: Record<string, unknown> = {}) => ({
    before: { nextOn: "2026-11-30", endsOn: "2027-02-26" },
    after: { nextOn: "2026-11-30", endsOn: "2027-02-26" },
    matchedPayments: 0,
    applied: false,
    ...over,
  });
  const con = (answer: (b: { confirm: boolean }) => unknown) =>
    fakeApi(
      routes({
        "GET /api/loans/hipoteca": detail({ conceptPattern: "cuota prestamo" }),
        "PATCH /api/loans/hipoteca": answer,
      }),
    );
  const enviado = (calls: { key: string; body?: unknown }[]) =>
    calls.filter((c) => c.key === "PATCH /api/loans/hipoteca").map((c) => c.body);

  it("cambiar solo el nombre lo guarda a la primera y no manda nada más", async () => {
    const user = userEvent.setup();
    const { api, calls } = con(() => seen({ applied: true }));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("Configurar");
    const guardar = screen.getByRole("button", { name: "Guardar los datos" });
    expect((guardar as HTMLButtonElement).disabled).toBe(true);
    const nombre = screen.getByLabelText("Nombre");
    await user.clear(nombre);
    await user.click(guardar);
    expect(screen.getByRole("alert").textContent).toMatch(/Escribe el nombre/);
    await user.type(nombre, "Casa");
    await user.click(guardar);
    await screen.findByText("Préstamo guardado.");
    expect(enviado(calls)).toEqual([{ name: "Casa", confirm: true }]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("mover el día de cobro enseña antes qué fechas y cargos cambian; «Guardar así» lo aplica", async () => {
    const user = userEvent.setup();
    const { api, calls } = con((b) =>
      seen({
        after: { nextOn: "2026-12-05", endsOn: "2027-03-05" },
        matchedPayments: 2,
        applied: b.confirm,
      }),
    );
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("Configurar");
    await user.selectOptions(screen.getByLabelText("Cobro"), "Un día fijo");
    await user.click(screen.getByRole("button", { name: "Guardar los datos" }));
    expect(screen.getByRole("alert").textContent).toMatch(/del 1 al 31/);
    expect(enviado(calls)).toEqual([]);
    await user.type(screen.getByLabelText("Día de cobro"), "5");
    await user.click(screen.getByRole("button", { name: "Guardar los datos" }));
    await screen.findByText(/La próxima cuota pasa del 30\/11\/2026 al 05\/12\/2026\./);
    expect(screen.getByText(/2 cargos que ya tenías pasan a ser sus cuotas/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Guardar así" }));
    await screen.findByText("Préstamo guardado.");
    const due = { rule: "DAY", day: 5 };
    expect(enviado(calls)).toEqual([
      { name: "Hipoteca de prueba", due, confirm: false },
      { name: "Hipoteca de prueba", due, confirm: true },
    ]);
  });

  it("si el servidor lo rechaza, el motivo sale en la hoja y no se cierra", async () => {
    const user = userEvent.setup();
    const { api } = con(() => new Error("Ese concepto ya es de otro préstamo."));
    renderWithApi(<Loan id="hipoteca" today={TODAY} />, api);
    await abrir("Configurar");
    const concepto = screen.getByLabelText("Texto del concepto que lo identifica");
    await user.clear(concepto);
    await user.type(concepto, "otro");
    await user.click(screen.getByRole("button", { name: "Guardar los datos" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Ese concepto ya es de otro préstamo.",
    );
    expect(screen.getByRole("dialog", { name: "Configurar" })).toBeTruthy();
  });
});
