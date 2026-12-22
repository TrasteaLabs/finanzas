// @vitest-environment jsdom
/** La burbuja de avisos de Inicio y su hoja, con «Tu semana» debajo (encargo 008, P3; 013; H9, H10, H13, H16). */

import type { AlertsResponse, AlertView, PanelAlerts, WeekSummary } from "@finanzas/schema";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { ALERTS_CHANGED, ApiRequestError } from "../../api";
import { fakeApi, renderWithApi } from "../../testUtils";
import { BurbujaAvisos } from "./Alerts";

const late = (id: number, name = "Gimnasio"): AlertView => ({
  id,
  key: `retraso:${name}:${id}`,
  type: "BILL_LATE",
  level: "IMPORTANT",
  state: "OPEN",
  createdOn: "2026-11-06",
  facts: {
    type: "BILL_LATE",
    billId: `b${id}`,
    billName: name,
    dueOn: "2026-11-05",
    expectedCents: 3_990,
  },
});

const payday = (id: number): AlertView => ({
  id,
  key: `nomina:${id}`,
  type: "PAYDAY_SHORT",
  level: "IMPORTANT",
  state: "OPEN",
  createdOn: "2026-11-07",
  facts: {
    type: "PAYDAY_SHORT",
    accountId: "corriente",
    paydayOn: "2026-11-27",
    balanceCents: 10_000,
    pendingCents: 31_430,
    shortCents: 21_430,
  },
});

const idle = (id: number, accountName = "Ahorro"): AlertView => ({
  id,
  key: `parado:${accountName}:${id}`,
  type: "IDLE_MONEY",
  level: "INFO",
  state: "OPEN",
  createdOn: "2026-11-03",
  facts: {
    type: "IDLE_MONEY",
    accountId: "ahorro",
    accountName,
    days: 75,
    thresholdCents: 500_000,
    minCents: 520_000,
  },
});

const loanMilestone = (id: number): AlertView => ({
  id,
  key: `hito:prestamo:${id}`,
  type: "MILESTONE",
  level: "INFO",
  state: "OPEN",
  createdOn: "2026-11-02",
  facts: { type: "MILESTONE", kind: "LOAN", loanId: "reforma", loanName: "Reforma", pct: 50 },
});

const pace = (id: number, range?: { from: string; to: string }): AlertView => ({
  id,
  key: `ritmo:2026-11:${id}`,
  type: "PACE",
  level: "IMPORTANT",
  state: "OPEN",
  createdOn: "2026-11-12",
  facts: {
    type: "PACE",
    month: "2026-11",
    day: 14,
    currentCents: 65_000,
    baselineCents: 35_000,
    pct: 85,
    step: 150,
    topCategory: null,
    ...range,
  },
});

const resolved = (id: number): AlertView => ({
  ...late(id, "Seguro"),
  state: "RESOLVED",
});

const week: WeekSummary = {
  weekStart: "2026-11-02",
  notified: false,
  facts: {
    weekStart: "2026-11-02",
    weekEnd: "2026-11-08",
    spentCents: 21_460,
    avg4Cents: 19_160,
    billsPaid: { count: 3, cents: 104_380 },
    billsComing: { count: 4, cents: 120_930 },
    alertsCreated: 3,
    alertsOpen: 2,
    netChangeCents: 124_000,
    good: [{ kind: "BELOW_PACE", pct: 22 }],
  },
};

const LAST_RUN = "2026-11-07T06:04:00.000Z";

function panel(over: Partial<PanelAlerts> = {}): PanelAlerts {
  const top = over.top ?? [];
  return {
    top,
    openCount: top.length,
    importantCount: top.filter((a) => a.level === "IMPORTANT").length,
    lastRunAt: LAST_RUN,
    allOff: false,
    week,
    ...over,
  };
}

function response(open: AlertView[], recent: AlertView[] = []): AlertsResponse {
  return {
    open,
    recent,
    importantCount: open.filter((a) => a.level === "IMPORTANT").length,
    lastRunAt: LAST_RUN,
    allOff: false,
  };
}

const seven = [
  late(1),
  late(2, "Seguro del coche"),
  payday(3),
  idle(4),
  idle(5, "Ahorro 2"),
  loanMilestone(6),
  idle(7, "Ahorro 3"),
];

const T = { timeout: 5000 };

beforeEach(() => {
  window.location.hash = "";
});

type Routes = Parameters<typeof fakeApi>[0];

/** Pinta la burbuja, pulsa la campana y devuelve la hoja ya abierta junto con el registro de llamadas. */
async function openSheet(alerts: PanelAlerts | null, routes: Routes = {}, reviewPending = 0) {
  const f = fakeApi(routes);
  renderWithApi(<BurbujaAvisos alerts={alerts} reviewPending={reviewPending} />, f.api);
  await userEvent.click(screen.getByRole("button", { name: /^Avisos/ }));
  const dialog = await screen.findByRole("dialog", { name: "Avisos" }, T);
  return { ...f, dialog };
}

describe("la campana", () => {
  const bell = () => screen.getByRole("button", { name: /^Avisos/ });

  it("sin avisos importantes: «Avisos» y sin número", () => {
    const { api } = fakeApi({});
    renderWithApi(<BurbujaAvisos alerts={panel({ top: [idle(4)] })} reviewPending={0} />, api);
    expect(bell().getAttribute("aria-label")).toBe("Avisos");
    expect(bell().querySelector(".burbuja-n")).toBeNull();
  });

  it("un importante: «Avisos, 1 importante» con el número visible", () => {
    const { api } = fakeApi({});
    renderWithApi(
      <BurbujaAvisos alerts={panel({ top: [late(1), idle(4)] })} reviewPending={0} />,
      api,
    );
    expect(bell().getAttribute("aria-label")).toBe("Avisos, 1 importante");
    expect(bell().querySelector(".burbuja-n")?.textContent).toBe("1");
  });

  it("varios importantes: en plural y con su número", () => {
    const { api } = fakeApi({});
    renderWithApi(
      <BurbujaAvisos
        alerts={panel({ top: seven.slice(0, 3), openCount: 7, importantCount: 3 })}
        reviewPending={0}
      />,
      api,
    );
    expect(bell().getAttribute("aria-label")).toBe("Avisos, 3 importantes");
    expect(bell().querySelector(".burbuja-n")?.textContent).toBe("3");
  });

  it("sin datos del panel todavía: «Avisos» sin número", () => {
    const { api } = fakeApi({});
    renderWithApi(<BurbujaAvisos alerts={null} reviewPending={0} />, api);
    expect(bell().getAttribute("aria-label")).toBe("Avisos");
  });

  it("no pide los avisos hasta que se pulsa", async () => {
    const { api, calls } = fakeApi({ "GET /api/alerts": response([late(1)]) });
    renderWithApi(<BurbujaAvisos alerts={panel({ top: [late(1)] })} reviewPending={0} />, api);
    expect(calls).toHaveLength(0);
    await userEvent.click(bell());
    await waitFor(() => expect(calls.map((c) => c.key)).toEqual(["GET /api/alerts"]), T);
  });
});

describe("fila de «Por decidir»", () => {
  it("con pendientes: enlace a «Por decidir» con la frase", async () => {
    const { dialog } = await openSheet(panel(), { "GET /api/alerts": response([]) }, 2);
    const link = within(dialog).getByRole("link", {
      name: /Tienes 2 cosas por decidir\./,
    });
    expect(link.getAttribute("href")).toBe("#/movimientos?decidir=1");
  });

  it("con uno solo, en singular", async () => {
    const { dialog } = await openSheet(panel(), { "GET /api/alerts": response([]) }, 1);
    expect(within(dialog).getByText("Tienes 1 cosa por decidir.")).toBeTruthy();
  });

  it("sin pendientes no hay fila", async () => {
    const { dialog } = await openSheet(panel(), { "GET /api/alerts": response([]) }, 0);
    expect(within(dialog).queryByRole("link", { name: /por decidir/ })).toBeNull();
  });
});

describe("la hoja de avisos", () => {
  it("sin avisos: «Nada que mirar» con la hora de la última revisión en Madrid", async () => {
    const { dialog } = await openSheet(panel(), { "GET /api/alerts": response([]) });
    expect(within(dialog).getByText("Nada que mirar")).toBeTruthy();
    expect(within(dialog).getByText(/He revisado tus cuentas hoy a las 07:04/)).toBeTruthy();
  });

  it("sin hora de revisión, «No hay ningún aviso.»", async () => {
    const { dialog } = await openSheet(panel({ lastRunAt: null }), {
      "GET /api/alerts": { ...response([]), lastRunAt: null },
    });
    expect(await within(dialog).findByText("No hay ningún aviso.", {}, T)).toBeTruthy();
  });

  it("un aviso: palabra del nivel, frase y botón «Entendido»", async () => {
    const { dialog } = await openSheet(panel({ top: [late(1)] }), {
      "GET /api/alerts": response([late(1)]),
    });
    const row = await within(dialog).findByRole("button", { name: /^Importante, Recibo:/ }, T);
    expect(row.textContent).toContain("El recibo de Gimnasio no ha llegado");
    expect(row.textContent).toContain("Importante");
    expect(within(dialog).getAllByRole("button", { name: /^Entendido/ })).toHaveLength(1);
  });

  it("importantes primero tal como llegan", async () => {
    const top = [late(1), payday(3), idle(4)];
    const { dialog } = await openSheet(panel({ top }), { "GET /api/alerts": response(top) });
    await within(dialog).findByRole("button", { name: /^Importante, Recibo:/ }, T);
    const rows = within(dialog).getAllByRole("button", { name: /^(Importante|Informativo), / });
    expect(rows.map((r) => r.querySelector(".sr-only")?.textContent?.split(":")[0])).toEqual([
      "Importante, Recibo",
      "Importante, Nómina",
      "Informativo, Dinero parado",
    ]);
  });

  it("el nivel se dice con palabra y la etiqueta lleva fecha y a dónde lleva", async () => {
    const { dialog } = await openSheet(panel({ top: [idle(4)] }), {
      "GET /api/alerts": response([idle(4)]),
    });
    const row = await within(dialog).findByRole(
      "button",
      { name: /^Informativo, Dinero parado:/ },
      T,
    );
    expect(row.querySelector(".sr-only")?.textContent).toMatch(/Ver las cuentas.$/);
    expect(within(row).getByText("Informativo")).toBeTruthy();
  });

  it("tocar un aviso lleva a su pantalla (recibos, cuentas, préstamo)", async () => {
    const top = [late(1), idle(4), loanMilestone(6)];
    const { dialog } = await openSheet(panel({ top }), { "GET /api/alerts": response(top) });
    await userEvent.click(
      await within(dialog).findByRole("button", { name: /^Importante, Recibo:/ }, T),
    );
    expect(window.location.hash).toBe("#/recibos?recibo=b1");
    await userEvent.click(
      within(dialog).getByRole("button", { name: /^Informativo, Dinero parado:/ }),
    );
    expect(window.location.hash).toBe("#/cuentas");
    await userEvent.click(within(dialog).getByRole("button", { name: /^Informativo, Hito:/ }));
    expect(window.location.hash).toBe("#/prestamo/reforma");
  });

  it("el aviso de ritmo lleva a Movimientos con su periodo, o con el mes natural si no lo trae (010, H9)", async () => {
    const top = [pace(1, { from: "2026-10-30", to: "2026-11-29" }), pace(2)];
    const { dialog } = await openSheet(panel({ top }), { "GET /api/alerts": response(top) });
    const [withRange, natural] = await within(dialog).findAllByRole(
      "button",
      { name: /^Importante, Ritmo/ },
      T,
    );
    await userEvent.click(withRange as HTMLElement);
    expect(window.location.hash).toBe("#/movimientos?desde=2026-10-30&hasta=2026-11-29");
    await userEvent.click(natural as HTMLElement);
    expect(window.location.hash).toBe("#/movimientos?desde=2026-11-01&hasta=2026-11-30");
  });

  it("todos los tipos apagados: lo dice y no enseña lista", async () => {
    const { dialog } = await openSheet(panel({ allOff: true }), {
      "GET /api/alerts": { ...response([]), allOff: true },
    });
    expect(await within(dialog).findByText(/Has apagado todos los avisos/, {}, T)).toBeTruthy();
    expect(within(dialog).queryByText("Nada que mirar")).toBeNull();
  });

  it("la lista completa: Importantes, «Para mirar con calma» y los resueltos plegados y sin «Entendido»", async () => {
    const { dialog } = await openSheet(
      panel({ top: seven.slice(0, 3), openCount: 7, importantCount: 3 }),
      { "GET /api/alerts": response(seven, [resolved(8)]) },
    );
    await within(dialog).findByRole("heading", { name: "Importantes" }, T);
    expect(within(dialog).getByRole("heading", { name: "Para mirar con calma" })).toBeTruthy();
    // Siete abiertos: 7 «Entendido» (los resueltos no lo llevan).
    await waitFor(
      () => expect(within(dialog).getAllByRole("button", { name: /^Entendido/ })).toHaveLength(7),
      T,
    );
    const folded = within(dialog)
      .getByText(/Resueltos esta semana/)
      .closest("details") as HTMLDetailsElement;
    expect(folded.open).toBe(false);
    expect(within(folded).getByRole("button", { name: /^Resuelto, Recibo:/ })).toBeTruthy();
    expect(within(folded).queryByRole("button", { name: /^Entendido/ })).toBeNull();
  });

  it("Esc cierra la hoja", async () => {
    await openSheet(panel({ top: [late(1)] }), { "GET /api/alerts": response([late(1)]) });
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull(), T);
  });

  it("sin datos del panel y mientras carga enseña un esqueleto, sin «Cargando…» visible", async () => {
    const { dialog } = await openSheet(null, { "GET /api/alerts": () => new Promise(() => {}) });
    expect(dialog.querySelector('[aria-busy="true"]')).toBeTruthy();
  });
});

describe("«Entendido» y «Deshacer»", () => {
  it("«Entendido» descarta, vuelve a pedir la lista y ofrece «Deshacer», que lo recupera", async () => {
    let gets = 0;
    const { dialog, calls: log } = await openSheet(panel({ top: [late(1), payday(3)] }), {
      "POST /api/alerts/1/dismiss": { ...late(1), state: "DISMISSED" },
      "POST /api/alerts/1/undismiss": late(1),
      "GET /api/alerts": () =>
        ++gets === 2 ? response([payday(3)]) : response([late(1), payday(3)]),
    });
    await waitFor(() => expect(gets).toBe(1), T);
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: "Entendido: El recibo de Gimnasio no ha llegado",
      }),
    );
    await waitFor(
      () =>
        expect(
          within(dialog).queryByRole("button", {
            name: /^Importante, Recibo: El recibo de Gimnasio/,
          }),
        ).toBeNull(),
      T,
    );
    expect(within(dialog).getByRole("button", { name: /^Importante, Nómina/ })).toBeTruthy();
    const toast = await screen.findByRole("status", {}, T);
    expect(toast.textContent).toContain("Entendido. No te lo vuelvo a decir");
    await userEvent.click(within(toast).getByRole("button", { name: "Deshacer" }));
    await waitFor(
      () =>
        expect(
          within(dialog).getByRole("button", {
            name: /^Importante, Recibo: El recibo de Gimnasio/,
          }),
        ).toBeTruthy(),
      T,
    );
    expect(log.map((c) => c.key)).toEqual([
      "GET /api/alerts",
      "POST /api/alerts/1/dismiss",
      "GET /api/alerts",
      "POST /api/alerts/1/undismiss",
      "GET /api/alerts",
    ]);
  });

  it("avisa a la insignia de Inicio de que los avisos cambiaron", async () => {
    let changes = 0;
    const on = () => changes++;
    window.addEventListener(ALERTS_CHANGED, on);
    const { dialog } = await openSheet(panel({ top: [late(1)] }), {
      "POST /api/alerts/1/dismiss": { ...late(1), state: "DISMISSED" },
      "GET /api/alerts": response([late(1)]),
    });
    await waitFor(() => expect(changes).toBe(1), T);
    await userEvent.click(within(dialog).getByRole("button", { name: /^Entendido/ }));
    await waitFor(() => expect(changes).toBe(2), T);
    window.removeEventListener(ALERTS_CHANGED, on);
  });

  it("con teclado: «Entendido» recibe el foco e Intro lo pulsa", async () => {
    const { dialog, calls } = await openSheet(panel({ top: [late(1)] }), {
      "POST /api/alerts/1/dismiss": { ...late(1), state: "DISMISSED" },
      "GET /api/alerts": response([late(1)]),
    });
    const understood = within(dialog).getByRole("button", { name: /^Entendido/ });
    understood.focus();
    expect(document.activeElement?.textContent).toBe("Entendido");
    await userEvent.keyboard("{Enter}");
    await waitFor(
      () => expect(calls.some((c) => c.key === "POST /api/alerts/1/dismiss")).toBe(true),
      T,
    );
  });
});

describe("error y sin conexión", () => {
  it("error del servidor: lo dice y «Reintentar» recalcula y vuelve a pedir", async () => {
    let fail = true;
    const { dialog, calls } = await openSheet(panel({ top: [late(1)] }), {
      "POST /api/alerts/recompute": () => {
        fail = false;
        return { day: "2026-11-07", created: 0, resolved: 0 };
      },
      "GET /api/alerts": () => (fail ? new Error("Se rompió") : response([payday(3)])),
    });
    const problem = await within(dialog).findByRole("alert", {}, T);
    expect(problem.textContent).toContain("No he podido calcular los avisos. No he cambiado nada.");
    await userEvent.click(within(problem).getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull(), T);
    expect(calls.map((c) => c.key)).toContain("POST /api/alerts/recompute");
    expect(
      await within(dialog).findByRole("button", { name: /^Importante, Nómina/ }, T),
    ).toBeTruthy();
  });

  it("sin conexión: dice que el servidor no contesta y «Reintentar» solo vuelve a pedir", async () => {
    let fail = true;
    const { dialog, calls } = await openSheet(panel({ top: [late(1)] }), {
      "GET /api/alerts": () => {
        if (!fail) return response([late(1)]);
        fail = false;
        return new ApiRequestError(0, "No se puede conectar");
      },
    });
    const problem = await within(dialog).findByRole("alert", {}, T);
    expect(problem.textContent).toContain("El servidor de casa no contesta");
    await userEvent.click(within(problem).getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull(), T);
    expect(calls.map((c) => c.key)).not.toContain("POST /api/alerts/recompute");
  });
});

describe("«Tu semana» en la hoja", () => {
  const section = (dialog: HTMLElement) =>
    within(dialog).getByRole("heading", { name: "Tu semana" }).closest("section") as HTMLElement;

  it("el gasto, la referencia, la gráfica y las líneas del resumen, sin botón «Leer el resumen»", async () => {
    const { dialog } = await openSheet(panel(), { "GET /api/alerts": response([]) });
    const card = section(dialog);
    expect(card.textContent).toContain("214,60");
    expect(card.textContent).toMatch(/12 % más que la media/);
    expect(within(card).getByText("Lo que ha pasado")).toBeTruthy();
    expect(within(card).getByText("Buenas noticias")).toBeTruthy();
    expect(card.textContent).toMatch(/Se cobraron 3 recibos y cuotas por 1\.043,80/);
    // La gráfica dice con texto lo que enseña.
    expect(within(card).getByRole("img").getAttribute("aria-label")).toMatch(/media/);
    expect(screen.queryByRole("button", { name: "Leer el resumen" })).toBeNull();
  });

  it("sin semana completa: lo dice", async () => {
    const { dialog } = await openSheet(panel({ week: null }), { "GET /api/alerts": response([]) });
    expect(within(dialog).getByText(/Aún no hay una semana completa de datos/)).toBeTruthy();
    expect(within(dialog).queryByRole("img")).toBeNull();
  });

  it("sin media de las 4 anteriores no inventa una referencia", async () => {
    const w: WeekSummary = { ...week, facts: { ...week.facts, avg4Cents: null } };
    const { dialog } = await openSheet(panel({ week: w }), { "GET /api/alerts": response([]) });
    expect(section(dialog).textContent).not.toMatch(/media/);
  });

  it("con todo apagado el resumen sigue su propio interruptor: sale si hay semana", async () => {
    const { dialog } = await openSheet(panel({ allOff: true }), {
      "GET /api/alerts": { ...response([]), allOff: true },
    });
    expect(within(dialog).getByRole("heading", { name: "Tu semana" })).toBeTruthy();
  });
});
