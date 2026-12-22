// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { fakeApi, renderWithApi } from "../testUtils";
import { Bills } from "./Bills";
import { detail, free, month, paid, payday, proposal, row } from "./bills/test-data";

const NNBSP = String.fromCharCode(0x202f);

function show(routes: Record<string, unknown> = {}) {
  const f = fakeApi({ "GET /api/bills": month(), ...routes });
  const r = renderWithApi(<Bills />, f.api);
  return { ...f, ...r };
}

describe("Recibos: la pantalla (H4, H5, H7, H8)", () => {
  it("cargando: esqueleto; luego lo que queda, la barra «Pagado» con su texto y los grupos por estado", async () => {
    show();
    expect(screen.getByText("Cargando los datos")).toBeTruthy();
    expect(await screen.findByText("Queda por pagar")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: /Pagado 25 %: 35,00/ })).toBeTruthy();
    const late = screen.getByRole("region", { name: "Retrasado" });
    expect(
      within(late).getByRole("button", { name: /Agua.*Retrasado desde el 8 nov/ }),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Pendiente" })).getByText(/Sube/),
    ).toBeTruthy();
    expect(screen.getByRole("region", { name: "Pagado" })).toBeTruthy();
    expect(screen.getByText("2 posibles recibos nuevos")).toBeTruthy();
  });

  it("la tarjeta «Libre hasta la nómina» dice la cifra, la nómina estimada y abre el desglose", async () => {
    const user = userEvent.setup();
    show();
    const card = await screen.findByRole("button", { name: /Libre hasta la nómina/ });
    expect(card.textContent).toContain(`2.257,10${NNBSP}€`);
    expect(card.textContent).toContain("viernes 4 dic");
    await user.click(card);
    expect(await screen.findByRole("dialog", { name: "Libre hasta la nómina" })).toBeTruthy();
  });

  it("libre es de hoy: al mirar otro mes no sale, y el rango dice qué mes es (022)", async () => {
    show({ "GET /api/bills": month({ today: "2026-12-03" }) });
    expect(await screen.findByText(/del 1 al 30 nov/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Libre hasta la nómina/ })).toBeNull();
  });

  it("la cifra es la de la pestaña elegida (022)", async () => {
    const user = userEvent.setup();
    show({
      "GET /api/bills": month({
        loans: [row({ id: "loan:h", kind: "LOAN", name: "Hipoteca", expectedCents: 50_000 })],
      }),
    });
    expect(await screen.findByText(/3 recibos y 1 cuota/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^Préstamos/ }));
    expect(screen.getByText("Queda por pagar de préstamos")).toBeTruthy();
    expect(screen.getByRole("progressbar", { name: /de 500,00/ })).toBeTruthy();
  });

  it("libre negativo: «Te faltan …», con palabra", async () => {
    show({ "GET /api/bills": month({ free: { ...free, freeCents: -21430 } }) });
    expect(await screen.findByText(/Te faltan 214,30/)).toBeTruthy();
  });

  it("nómina retrasada: lo dice y sigue con la fecha esperada", async () => {
    show({ "GET /api/bills": month({ payday: { ...payday, late: true } }) });
    expect(await screen.findByText(/La nómina se retrasa/)).toBeTruthy();
  });

  it("sin nómina: no inventa fecha y ofrece elegirla", async () => {
    show({ "GET /api/bills": month({ payday: null, free: null }) });
    expect(await screen.findByText(/Aún no sé cuándo cobras/)).toBeTruthy();
    expect(screen.getByText("Elegir mi nómina")).toBeTruthy();
  });

  it("sin saldo conocido: no enseña cifra", async () => {
    show({ "GET /api/bills": month({ free: null }) });
    expect(await screen.findByText("No sé el saldo de esa cuenta.")).toBeTruthy();
  });

  it("menos de 3 meses y sin recibos: explica qué falta y lleva a Movimientos", async () => {
    show({
      "GET /api/bills": month({
        bills: [],
        proposalsCount: 0,
        historyMonths: 1,
        totals: {
          bills: { paidCents: 0, leftCents: 0 },
          all: { paidCents: 0, leftCents: 0 },
        },
      }),
    });
    expect(await screen.findByText(/Necesito al menos 3 meses/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ver movimientos" }).getAttribute("href")).toBe(
      "#/movimientos",
    );
  });

  it("sin recibos este mes (pero con historial): lo dice", async () => {
    show({
      "GET /api/bills": month({
        bills: [],
        proposalsCount: 1,
        totals: { bills: { paidCents: 0, leftCents: 0 }, all: { paidCents: 0, leftCents: 0 } },
      }),
    });
    expect(await screen.findByText(/Todavía no tienes recibos este mes/)).toBeTruthy();
    expect(screen.getByText("1 posible recibo nuevo")).toBeTruthy();
  });

  it("cuotas de préstamo (solo lectura) y «A tus cuentas» aparte; parados plegados", async () => {
    show({
      "GET /api/bills": month({
        loans: [
          row({
            id: "loan:h",
            kind: "LOAN",
            name: "Hipoteca de prueba",
            loanId: "h",
            dueOn: "2026-11-30",
            expectedCents: 50_000,
          }),
        ],
        own: [
          row({ id: "own", kind: "OWN_TRANSFER", name: "Traspaso ahorro", expectedCents: 20_000 }),
        ],
        bills: [row({ id: "old", name: "Antigua", status: "STOPPED" }), paid()],
      }),
    });
    expect(await screen.findByRole("region", { name: "Préstamos" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "A tus cuentas" })).toBeTruthy();
    expect(screen.getByText(/No es gasto: es dinero que pasa a otra cuenta tuya/)).toBeTruthy();
    expect(screen.getByText(/Parados y que no tocan este mes \(1\)/)).toBeTruthy();
  });

  it("valores largos: el nombre se corta con «…» (title) y el importe sigue entero", async () => {
    const name =
      "Suscripción anual de un servicio con un nombre larguísimo que no cabe en la fila".repeat(1);
    show({
      "GET /api/bills": month({
        bills: [row({ name, expectedCents: 1_284_550, variable: false })],
      }),
    });
    const fila = await screen.findByRole("button", { name: new RegExp(name.slice(0, 20)) });
    expect(fila.querySelector(".n")?.getAttribute("title")).toBe(name);
    expect(fila.textContent).toContain(`12.845,50${NNBSP}€`);
  });

  it("error: causa y «Reintentar»; sin conexión: dice que el servidor no contesta", async () => {
    const user = userEvent.setup();
    let calls = 0;
    show({
      "GET /api/bills": () => {
        calls += 1;
        return calls === 1 ? new Error("Fallo cualquiera.") : month();
      },
    });
    expect(await screen.findByText(/No he podido calcular los recibos/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Queda por pagar")).toBeTruthy();
  });

  it("sin conexión", async () => {
    show({ "GET /api/bills": new Error("No se puede conectar con el servidor. ¿Está en marcha?") });
    expect(await screen.findByText(/El servidor de casa no contesta/)).toBeTruthy();
  });

  it("cambia de mes y de vista; el calendario resume el mes en texto", async () => {
    const user = userEvent.setup();
    const { calls } = show();
    await screen.findByText("Queda por pagar");
    await user.click(screen.getByRole("button", { name: "Calendario" }));
    expect(screen.getByText(/En noviembre: 1 cargo pagado por 35,00/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Lista" }));
    await user.click(screen.getByRole("button", { name: "Mes anterior" }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.key === "GET /api/bills" && (c.body as { month?: string })?.month === "2026-10",
        ),
      ).toBe(true),
    );
  });

  it("en Calendario, al cambiar de mes el día elegido sigue dentro de la rejilla (teclado)", async () => {
    const user = userEvent.setup();
    show({
      "GET /api/bills": (q: unknown) =>
        month({ month: (q as { month?: string })?.month ?? "2026-11" }),
    });
    await screen.findByText("Queda por pagar");
    await user.click(screen.getByRole("button", { name: "Calendario" }));
    await user.click(screen.getByRole("button", { name: "Mes siguiente" }));
    await screen.findByLabelText("Calendario de diciembre");
    await waitFor(() =>
      expect(document.querySelectorAll('.cal-rejilla [tabindex="0"]').length).toBe(1),
    );
  });

  it("abre la hoja de un recibo y la de los posibles recibos", async () => {
    const user = userEvent.setup();
    show({
      "GET /api/bills/tel": detail(),
      "GET /api/bills/proposals": [proposal()],
    });
    await user.click(await screen.findByRole("button", { name: /Movitel telecom.*Pendiente/ }));
    expect(await screen.findByRole("dialog", { name: "Movitel telecom" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cerrar" }));
    await user.click(await screen.findByRole("button", { name: "Revisar" }));
    expect(await screen.findByRole("dialog", { name: "Posibles recibos" })).toBeTruthy();
    expect(await screen.findByText("Streamflix")).toBeTruthy();
  });

  it("«No es un recibo» lo dice con «Deshacer», y deshacerlo vuelve a pedir el mes (023)", async () => {
    const user = userEvent.setup();
    const { calls } = show({
      "GET /api/bills/tel": detail(),
      "DELETE /api/bills/tel?dismiss=1": { ok: true, undo: "u9" },
      "POST /api/undo/u9": { ok: true },
    });
    await user.click(await screen.findByRole("button", { name: /Movitel telecom.*Pendiente/ }));
    await user.click(await screen.findByRole("button", { name: "No es un recibo" }));
    expect(await screen.findByText("«Movitel telecom» ya no es un recibo.")).toBeTruthy();
    const pedidos = () => calls.filter((c) => c.key === "GET /api/bills").length;
    await waitFor(() => expect(pedidos()).toBe(2));
    await user.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(pedidos()).toBe(3));
    expect(calls.some((c) => c.key === "POST /api/undo/u9")).toBe(true);
    expect(screen.queryByText("«Movitel telecom» ya no es un recibo.")).toBeNull();
  });

  it("un cargo pagado a otra fecha dice cuándo tocaba", async () => {
    show({ "GET /api/bills": month({ bills: [paid({ paidOn: "2026-11-03" })] }) });
    expect(await screen.findByText(/tocaba el 1 nov/)).toBeTruthy();
  });
});

describe("Recibos: pestañas (014)", () => {
  const cats = {
    categories: [
      { id: "casa", name: "Casa", kind: "EXPENSE", color: "#336699", archived: false, position: 0 },
      {
        id: "suscripciones",
        name: "Suscripciones",
        kind: "EXPENSE",
        color: "#336699",
        archived: false,
        position: 1,
      },
    ],
  };
  const bills = () =>
    month({
      bills: [
        row({ id: "luz", name: "Luz sur", categoryId: "casa" }),
        row({ id: "tv", name: "Tele inventada", categoryId: "suscripciones", subscription: true }),
      ],
    });

  it("«Suscripciones» desde la URL deja solo las suscripciones y dice lo que cuestan al mes", async () => {
    window.location.hash = "#/recibos?ver=suscripciones";
    show({ "GET /api/bills": bills(), "GET /api/categories": cats });
    const tab = await screen.findByRole("button", { name: /Suscripciones/ });
    expect(tab.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Tele inventada/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Luz sur/ })).toBeNull();
    expect(screen.getByTestId("recibos-al-mes").textContent).toMatch(/al mes$/);
    await userEvent.setup().click(screen.getByRole("button", { name: /^Casa/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Luz sur/ })).toBeTruthy());
    expect(screen.queryByRole("button", { name: /Tele inventada/ })).toBeNull();
    window.location.hash = "";
  });

  it("`recibo` en la URL abre su hoja, y al cerrarla se quita de la dirección (023)", async () => {
    window.location.hash = "#/recibos?ver=todos&recibo=late";
    show({ "GET /api/bills/late": detail() });
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await userEvent.setup().keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.hash).toBe("#/recibos?ver=todos");
    window.location.hash = "";
  });

  it("un `recibo` que no está en el mes deja la lista sin más (023)", async () => {
    window.location.hash = "#/recibos?recibo=no-esta";
    show();
    expect(await screen.findByText("Queda por pagar")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    window.location.hash = "";
  });
});
