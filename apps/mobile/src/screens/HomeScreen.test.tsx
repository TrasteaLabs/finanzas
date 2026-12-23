import type { HomeInput } from "@finanzas/panel";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { AccessibilityInfo, AppState } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  avisoNomina,
  avisoParado,
  avisoRetraso,
  avisosPanel,
  categorias,
  detalleMes,
  filaRecibo,
  gasto,
  mesRecibos,
  movimiento,
  panel,
  panelConFondo,
  panelConPrestamos,
} from "../home/fixtures";
import { movimientosCon } from "../home/sections";
import { ToqueContext } from "../refresco";
import { HomeScreen } from "./HomeScreen";

// Lo nativo que no existe en el navegador: sin desenfoque ni háptica en los tests.
vi.mock("expo-blur", () => ({
  BlurView: () => null,
  BlurTargetView: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("@expo/ui/jetpack-compose", () => ({
  Host: ({ children }: { children?: unknown }) => children ?? null,
  RNHostView: ({ children }: { children?: unknown }) => children ?? null,
  ModalBottomSheet: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("expo-haptics", () => ({ selectionAsync: () => Promise.resolve() }));
// `findNodeHandle` de react-native-web usa `findDOMNode`, que React 19 ya no trae: aquí, un número.
vi.mock("react-native", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-native")>()),
  findNodeHandle: () => 7,
}));
// Los dibujos (iconos, gráfica, luces) no cuentan aquí: cada pieza de react-native-svg, vacía.
vi.mock("react-native-svg", () => {
  const vacio = () => null;
  const piezas = [
    "Circle",
    "Defs",
    "Ellipse",
    "Line",
    "LinearGradient",
    "Path",
    "RadialGradient",
    "Rect",
    "Stop",
  ];
  return { default: vacio, Svg: vacio, ...Object.fromEntries(piezas.map((p) => [p, vacio])) };
});

const NOW = () => new Date("2026-11-07T08:00:00Z");
/** react-native-web normaliza los espacios: el fino (U+202F) puede llegar como uno normal. */
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");
const hasText = (text: string) =>
  screen.getAllByText((_, el) => el?.children.length === 0 && plain(el.textContent) === text);

/** Un cliente de avisos que contesta: abrir la hoja vuelve a pedir la lista. */
const AVISOS: NonNullable<ComponentProps<typeof HomeScreen>["avisos"]> = {
  api: {
    getAlerts: async () => ({
      ok: true as const,
      data: {
        open: [avisoRetraso, avisoNomina, avisoParado],
        recent: [],
        importantCount: 2,
        lastRunAt: "2026-11-07T06:05:00.000Z",
        allOff: false,
      },
    }),
    dismissAlert: async () => ({ ok: true as const, data: avisoRetraso }),
    undismissAlert: async () => ({ ok: true as const, data: avisoRetraso }),
    recomputeAlerts: async () => ({
      ok: true as const,
      data: { day: "2026-11-07", created: 0, resolved: 0 },
    }),
  },
  permiso: {
    leer: async () => ({ granted: true, canAskAgain: true }),
    pedir: async () => undefined,
    abrirAjustes: () => undefined,
  },
};

const ok = (over: Parameters<typeof panel>[0] = {}): HomeInput => ({
  status: "ok",
  panel: panel(over),
});
const okConFondo = (over: Parameters<typeof panel>[0] = {}): HomeInput => ({
  status: "ok",
  panel: panelConFondo(over),
});
const conPrestamos = (over: Parameters<typeof panelConPrestamos>[0] = {}): HomeInput => ({
  status: "ok",
  panel: panelConPrestamos(over),
});
const conAvisos = (
  over: Parameters<typeof avisosPanel>[0] = {},
  panelOver: Parameters<typeof panel>[0] = {},
): HomeInput => ({
  status: "ok",
  panel: panel({ ...panelOver, alerts: avisosPanel(over) }),
});

function pintar(cargar: () => Promise<HomeInput>) {
  const ir = vi.fn();
  const onFicha = vi.fn();
  render(<HomeScreen cargar={cargar} ir={ir} now={NOW} onFicha={onFicha} avisos={AVISOS} />);
  return { ir, onFicha };
}

/** Toca «Cómo va <mes>» y espera al detalle. */
async function abrirDetalle() {
  await screen.findByTestId("como-va");
  fireEvent.click(screen.getByLabelText(/Toca para ver el detalle/));
  await screen.findByTestId("detalle-mes");
}

/** «1.234,56 €» o «−322,40 €» (con cualquier espacio) a céntimos. */
function aCentimos(texto: string): number {
  const m = /(−|-)?([\d.]+)(?:,(\d{2}))?\s€/.exec(plain(texto));
  if (!m) throw new Error(`no es un importe: ${texto}`);
  const c = Number((m[2] ?? "0").replaceAll(".", "")) * 100 + Number(m[3] ?? "0");
  return m[1] ? -c : c;
}

// react-native-web no devuelve la suscripción de «Quitar animaciones»: una que no hace nada.
beforeEach(() => {
  // react-native-web no trae «Reducir transparencia»: en el móvil real siempre existe.
  Object.assign(AccessibilityInfo, {
    isReduceTransparencyEnabled: () => Promise.resolve(false),
  });
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
});
afterEach(cleanup);

describe("Inicio en el móvil (013): saldo, cuentas y «cómo va el mes»", () => {
  it("listo: el saldo, una ficha por cuenta y «cómo va», y nada de lo que se quitó", async () => {
    pintar(() => Promise.resolve(ok()));
    await screen.findByText("Cómo va noviembre");
    // el saldo total, con sus céntimos y la referencia
    expect(screen.getByText("Saldo total")).toBeTruthy();
    expect(screen.getByLabelText(/^16\.885,35\s€$/)).toBeTruthy();
    expect(hasText("768 € menos que el 31 oct")).toHaveLength(1);
    // las cuentas
    const fichas = within(screen.getByTestId("cuentas-inicio")).getAllByRole("button");
    expect(fichas).toHaveLength(2);
    expect(screen.getByText("Cuenta inventada")).toBeTruthy();
    expect(screen.getByText("Caja de prueba")).toBeTruthy();
    // cómo va el mes
    expect(screen.getByTestId("como-va")).toBeTruthy();
    expect(hasText("Entra 1.000 € · sale 768 € más de lo que entra")).toHaveLength(1);
    expect(hasText("1.768 €")).toHaveLength(1);
    // lo que ya no ocupa sitio en Inicio
    for (const quitado of [
      "En noviembre llevas 1.768 € gastados.",
      "Gasto del mes",
      "Ingresos y gastos",
      "Movimientos recientes",
      "Patrimonio neto",
      "Inversiones",
      "Techo de gasto",
      "Tu semana",
    ]) {
      expect(screen.queryByText(quitado), quitado).toBeNull();
    }
    expect(screen.queryByText("Tienes 3 cosas por decidir.")).toBeNull();
    expect(screen.queryByText("Revisar")).toBeNull();
    expect(screen.queryByTestId("recibos-mes")).toBeNull();
    expect(screen.queryByTestId("patrimonio-neto")).toBeNull();
    expect(screen.queryByTestId("inversiones")).toBeNull();
  });

  it("con fondo, recibos y préstamos en el panel, Inicio sigue sin esas tarjetas", async () => {
    const bills = {
      month: "2026-11",
      paidCents: 3500,
      leftCents: 10390,
      freeCents: 239610,
      paydayOn: "2026-11-30",
    };
    pintar(() => Promise.resolve(okConFondo({ bills })));
    await screen.findByText("Cómo va noviembre");
    expect(screen.queryByTestId("inversiones")).toBeNull();
    expect(screen.queryByText("Inversiones")).toBeNull();
    expect(screen.queryByTestId("recibos-mes")).toBeNull();
    cleanup();
    pintar(() => Promise.resolve(conPrestamos()));
    await screen.findByText("Cómo va noviembre");
    expect(screen.queryByTestId("patrimonio-neto")).toBeNull();
    expect(screen.queryByTestId("cuotas")).toBeNull();
  });

  it("el héroe es un solo elemento para el lector: valor final y referencia (012)", async () => {
    pintar(() => Promise.resolve(ok()));
    await screen.findByText("Cómo va noviembre");
    const heroe = screen.getByLabelText(/^Saldo total: /);
    expect(plain(heroe.getAttribute("aria-label"))).toBe(
      "Saldo total: 16.885 €, 768 € menos que el 31 oct. Toca para ver de dónde sale.",
    );
    fireEvent.click(heroe);
    expect(await screen.findByTestId("explica")).toBeTruthy();
    expect(screen.getByText("Qué no cuenta")).toBeTruthy();
  });

  it("mientras carga, esqueletos y ningún texto de «Cargando…»", () => {
    pintar(() => new Promise(() => undefined));
    expect(screen.getByLabelText("Cargando el panel")).toBeTruthy();
    expect(screen.queryByText(/Cargando…/)).toBeNull();
    expect(screen.queryByTestId("como-va")).toBeNull();
    expect(screen.queryByTestId("burbuja-avisos")).toBeNull();
  });

  it("vacío: la frase y «Importar un extracto», que abre la web", async () => {
    const { ir } = pintar(() => Promise.resolve(ok({ recent: [] })));
    await screen.findByText("Aún no tengo movimientos tuyos");
    fireEvent.click(screen.getByText("Importar un extracto"));
    expect(ir).toHaveBeenCalledWith({ kind: "web", path: "#/importar" });
    fireEvent.click(screen.getByText("Conectar el banco"));
    expect(ir).toHaveBeenCalledWith({ kind: "tab", tab: "settings", abrir: "bancos" });
  });

  it("sin ninguna cuenta: «Abrir la web» abre la web", async () => {
    const { ir } = pintar(() => Promise.resolve(ok({ accounts: [] })));
    await screen.findByText("Aún no hay ninguna cuenta");
    fireEvent.click(screen.getByText("Abrir la web"));
    expect(ir).toHaveBeenCalledWith({ kind: "web", path: "#/" });
  });

  it("«El servidor de casa no contesta…» con la causa, y «Reintentar» vuelve a pedir", async () => {
    const cargar = vi
      .fn<() => Promise<HomeInput>>()
      .mockResolvedValueOnce({ status: "error", cause: "No llego al servidor." })
      .mockResolvedValueOnce(ok());
    pintar(cargar);
    await screen.findByText("El servidor de casa no contesta");
    expect(screen.getByText(/\(No llego al servidor\.\)/)).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByText("Reintentar"));
    });
    expect(cargar).toHaveBeenCalledTimes(2);
    await screen.findByText("Cómo va noviembre");
  });

  it("si pedir el panel lanza, sale el error con su causa y no se queda en esqueletos", async () => {
    pintar(() => Promise.reject(new Error("No se pudieron leer los ajustes.")));
    await screen.findByText("El servidor de casa no contesta");
    expect(screen.getByText(/\(No se pudieron leer los ajustes\.\)/)).toBeTruthy();
    expect(screen.queryByLabelText("Cargando el panel")).toBeNull();
  });
});

describe("Inicio: las cuentas (fichas)", () => {
  const cuenta = (accountId: string, name: string, balanceCents: number, over = {}) => ({
    accountId,
    name,
    balanceCents,
    source: "BANK" as const,
    updatedAt: "2026-11-07T06:02:00.000Z",
    ...over,
  });
  const fichasDe = () => within(screen.getByTestId("cuentas-inicio")).getAllByRole("button");

  it("lo que suman las fichas es el saldo total, y si viene `inTotalCents` es eso lo que dicen", async () => {
    // El saldo de cada cuenta no es lo que entra en el total (p. ej. una parte es de otra persona).
    pintar(() =>
      Promise.resolve(
        ok({
          accounts: [
            cuenta("bbva", "Cuenta inventada", 1_720_775, { inTotalCents: 1_500_000 }),
            cuenta("caja", "Caja de prueba", -32_240, {
              source: "MANUAL",
              updatedAt: null,
              inTotalCents: 188_535,
            }),
          ],
        }),
      ),
    );
    await screen.findByText("Cómo va noviembre");
    const dicen = fichasDe().map((f) => aCentimos(f.getAttribute("aria-label") ?? ""));
    expect(dicen).toEqual([1_500_000, 188_535]);
    expect(dicen.reduce((a, b) => a + b, 0)).toBe(1_688_535);
    // ...y el saldo de cada cuenta por separado no sale en las fichas
    expect(screen.queryByText("17.207,75 €")).toBeNull();
    expect(screen.queryByText("−322,40 €")).toBeNull();
  });

  it("sin `inTotalCents`, cada ficha dice el saldo de su cuenta", async () => {
    pintar(() => Promise.resolve(ok()));
    await screen.findByText("Cómo va noviembre");
    expect(fichasDe().map((f) => aCentimos(f.getAttribute("aria-label") ?? ""))).toEqual([
      1_720_775, -32_240,
    ]);
  });

  it("sin cuentas, el vacío de «se empieza en la web» en vez de las fichas", async () => {
    pintar(() => Promise.resolve(ok({ accounts: [] })));
    await screen.findByText("Aún no hay ninguna cuenta");
    expect(screen.getByText(/Se empieza en la web, desde el PC/)).toBeTruthy();
    expect(screen.queryByTestId("cuentas-inicio")).toBeNull();
    expect(screen.queryByText("Cómo va noviembre")).toBeNull();
  });

  it("con muchas cuentas (9) sale una ficha para cada una", async () => {
    const nueve = Array.from({ length: 9 }, (_, i) =>
      cuenta(`c${i}`, `Cuenta ${i + 1}`, 10_000 * (i + 1)),
    );
    pintar(() => Promise.resolve(ok({ accounts: nueve })));
    await screen.findByText("Cómo va noviembre");
    expect(fichasDe()).toHaveLength(9);
    for (let i = 1; i <= 9; i++) expect(screen.getByText(`Cuenta ${i}`)).toBeTruthy();
  });

  it("023: tocar una ficha lleva a los movimientos de esa cuenta", async () => {
    const { ir } = pintar(() => Promise.resolve(ok()));
    await screen.findByText("Cómo va noviembre");
    fireEvent.click(screen.getByLabelText(/^Cuenta inventada: /));
    fireEvent.click(screen.getByLabelText(/^Caja de prueba: /));
    const [primera, segunda] = panel().accounts;
    expect(ir.mock.calls.map(([d]) => d)).toEqual([
      movimientosCon({ accountId: primera?.accountId ?? "" }),
      movimientosCon({ accountId: segunda?.accountId ?? "" }),
    ]);
  });
});

describe("Inicio: «Cómo va <mes>» (reserva sin el gasto del servidor)", () => {
  it("la tarjeta lleva lo gastado y es un botón que abre el detalle del mes", async () => {
    pintar(async () => ok());
    await screen.findByText("Cómo va noviembre");
    expect(screen.queryByTestId("detalle-mes")).toBeNull();
    await abrirDetalle();
  });
});

describe("Inicio: la burbuja de avisos (013)", () => {
  const burbuja = () => screen.getByTestId("burbuja-avisos");

  it("sin avisos importantes: «Avisos» y la campana sin número", async () => {
    pintar(() => Promise.resolve(conAvisos({ top: [], openCount: 0, importantCount: 0 })));
    await screen.findByText("Cómo va noviembre");
    expect(within(burbuja()).getByRole("button", { name: "Avisos" })).toBeTruthy();
    expect(burbuja().textContent).toBe("");
  });

  it("sin `alerts` en el panel (un servidor sin desplegar): «Avisos» y sin número", async () => {
    pintar(() => Promise.resolve(ok()));
    await screen.findByText("Cómo va noviembre");
    expect(within(burbuja()).getByRole("button", { name: "Avisos" })).toBeTruthy();
    expect(burbuja().textContent).toBe("");
  });

  it("un aviso importante: «Avisos, 1 importante» y el 1", async () => {
    pintar(() => Promise.resolve(conAvisos({ importantCount: 1 })));
    await screen.findByText("Cómo va noviembre");
    expect(within(burbuja()).getByRole("button", { name: "Avisos, 1 importante" })).toBeTruthy();
    expect(burbuja().textContent).toBe("1");
  });

  it("varios importantes: el número en la insignia y la palabra en plural para el lector", async () => {
    pintar(() => Promise.resolve(conAvisos({ importantCount: 12 })));
    await screen.findByText("Cómo va noviembre");
    expect(within(burbuja()).getByRole("button", { name: "Avisos, 12 importantes" })).toBeTruthy();
    expect(burbuja().textContent).toBe("12");
  });

  it("de 99 en adelante sale «99+»", async () => {
    pintar(() => Promise.resolve(conAvisos({ importantCount: 120 })));
    await screen.findByText("Cómo va noviembre");
    expect(burbuja().textContent).toBe("99+");
    expect(within(burbuja()).getByRole("button", { name: "Avisos, 120 importantes" })).toBeTruthy();
  });

  it("cuenta los importantes abiertos para la insignia de Inicio", async () => {
    const onImportantes = vi.fn();
    render(
      <HomeScreen
        cargar={() => Promise.resolve(conAvisos())}
        ir={vi.fn()}
        now={NOW}
        onImportantes={onImportantes}
        avisos={AVISOS}
      />,
    );
    await waitFor(() => expect(onImportantes).toHaveBeenCalledWith(2));
  });

  it("tocarla abre la hoja con los avisos y «Tu semana» debajo", async () => {
    pintar(() => Promise.resolve(conAvisos()));
    await screen.findByText("Cómo va noviembre");
    expect(screen.queryByTestId("tu-semana")).toBeNull();
    fireEvent.click(within(burbuja()).getByRole("button"));
    expect(await screen.findByTestId("tu-semana")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Entendido: / }).length).toBeGreaterThan(0);
  });

  it("lo que hay por decidir no suma a la burbuja; la hoja lleva la fila que va a «Por decidir»", async () => {
    const { ir } = pintar(() =>
      Promise.resolve(conAvisos({ importantCount: 2 }, { reviewPendingCount: 3 })),
    );
    await screen.findByText("Cómo va noviembre");
    expect(within(burbuja()).getByRole("button", { name: "Avisos, 2 importantes" })).toBeTruthy();
    expect(burbuja().textContent).toBe("2");
    // El aviso de la cola ya no es una banda en Inicio: solo está dentro de la hoja.
    expect(screen.queryByText("Tienes 3 cosas por decidir.")).toBeNull();
    fireEvent.click(within(burbuja()).getByRole("button"));
    const fila = await screen.findByTestId("fila-revision");
    expect(plain(fila.textContent)).toContain("Tienes 3 cosas por decidir.");
    fireEvent.click(within(fila).getByRole("button"));
    await waitFor(() =>
      expect(ir).toHaveBeenCalledWith({ kind: "tab", tab: "entries", decidir: true }),
    );
    // Al ir, la hoja se cierra.
    await waitFor(() => expect(screen.queryByTestId("fila-revision")).toBeNull());
  });

  it("sin pendientes de revisión, la hoja no lleva la fila", async () => {
    pintar(() => Promise.resolve(conAvisos()));
    await screen.findByText("Cómo va noviembre");
    fireEvent.click(within(burbuja()).getByRole("button"));
    await screen.findByTestId("tu-semana");
    expect(screen.queryByTestId("fila-revision")).toBeNull();
  });

  it("al venir de una notificación, se abre la hoja, el foco va a la burbuja y se avisa de que ya está", async () => {
    const foco = vi.spyOn(AccessibilityInfo, "setAccessibilityFocus").mockImplementation(() => {});
    const alFocar = vi.fn();
    render(
      <HomeScreen
        cargar={() => Promise.resolve(conAvisos())}
        ir={vi.fn()}
        now={NOW}
        foco
        alFocar={alFocar}
        avisos={AVISOS}
      />,
    );
    await screen.findByText("Cómo va noviembre");
    await waitFor(() => expect(alFocar).toHaveBeenCalled());
    expect(foco).toHaveBeenCalled();
    expect(await screen.findByTestId("tu-semana")).toBeTruthy();
  });

  it("sin la notificación, la hoja sigue cerrada y el foco no se mueve", async () => {
    const foco = vi.spyOn(AccessibilityInfo, "setAccessibilityFocus").mockImplementation(() => {});
    pintar(() => Promise.resolve(conAvisos()));
    await screen.findByText("Cómo va noviembre");
    await new Promise((r) => setTimeout(r, 250));
    expect(foco).not.toHaveBeenCalled();
    expect(screen.queryByTestId("tu-semana")).toBeNull();
  });
});

describe("Inicio en tres zonas (024): saldo con sus cuentas, gasto del mes y próximos recibos", () => {
  const conGasto = (over: Parameters<typeof gasto>[0] = {}) => ok({ spending: gasto(over) });

  it("con el gasto del servidor: «Gasto de noviembre», sin «Cómo va el mes»", async () => {
    pintar(async () => conGasto());
    const g = await screen.findByTestId("gasto-mes");
    expect(plain(g.textContent)).toContain("Gasto de noviembre");
    expect(plain(g.textContent)).toContain("1.768,40 €");
    expect(plain(g.textContent)).toContain("Lo normal en un mes entero: 1.500 €");
    expect(screen.queryByTestId("como-va")).toBeNull();
    // La gráfica de 12 meses está en el detalle del mes (024); las cuentas, dentro del saldo.
    expect(screen.queryByTestId("grafica-anual")).toBeNull();
    const cuentas = screen.getByTestId("cuentas-inicio");
    expect(cuentas.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("los próximos recibos (024): solo lo que falta, el retrasado primero, y llevan a Recibos", async () => {
    const bills = [
      filaRecibo({ id: "p", name: "Pagado inventado", status: "PAID" }),
      filaRecibo({ id: "b", name: "Luz inventada", status: "PENDING", dueOn: "2026-11-20" }),
      filaRecibo({ id: "a", name: "Agua inventada", status: "LATE", dueOn: "2026-11-02" }),
    ];
    const getBills = vi.fn(async () => ({
      ok: true as const,
      data: mesRecibos({ bills, loans: [], upcoming: [] }) as never,
    }));
    const ir = vi.fn();
    const cargar = async () => conGasto();
    render(<HomeScreen cargar={cargar} ir={ir} now={NOW} avisos={AVISOS} recibos={{ getBills }} />);
    const zona = await screen.findByTestId("recibos-inicio");
    const filas = await within(zona).findAllByRole("button", { name: /inventada/ });
    expect(filas.map((f) => plain(f.getAttribute("aria-label")).split(",")[0])).toEqual([
      "Agua inventada",
      "Luz inventada",
    ]);
    expect(zona.textContent).toContain("Retrasado · 2 nov");
    fireEvent.click(filas[0] as HTMLElement);
    expect(ir).toHaveBeenCalledWith({ kind: "tab", tab: "bills" });
  });

  it("si los recibos no llegan, lo dice en su zona y deja reintentar", async () => {
    const getBills = vi
      .fn()
      .mockResolvedValue({ ok: false, error: { kind: "REJECTED", message: "sin red" } });
    const cargar = async () => conGasto();
    render(
      <HomeScreen cargar={cargar} ir={vi.fn()} now={NOW} avisos={AVISOS} recibos={{ getBills }} />,
    );
    const zona = await screen.findByTestId("recibos-inicio");
    fireEvent.click(await within(zona).findByText("Reintentar"));
    await waitFor(() => expect(getBills.mock.calls.length).toBeGreaterThan(1));
    expect(screen.getByTestId("gasto-mes")).toBeTruthy();
  });

  it("sin el gasto (un servidor anterior): «Cómo va el mes» de reserva", async () => {
    pintar(async () => ok());
    await screen.findByTestId("como-va");
    expect(screen.queryByTestId("gasto-mes")).toBeNull();
  });

  it("las tres fichas con la cifra y la línea de la web", async () => {
    pintar(async () => conGasto());
    await screen.findByTestId("gasto-mes");
    expect(plain(screen.getByTestId("ficha-LOANS").textContent)).toBe(
      "Préstamos1 de 2 ya han pasado",
    );
    expect(plain(screen.getByTestId("ficha-SUBSCRIPTIONS").textContent)).toBe(
      "Suscripciones2 activas · cuestan 22,98 € al mes",
    );
    expect(plain(screen.getByTestId("ficha-MONTH").textContent)).toBe(
      "Resto del gastoLo que más pesa: Comida",
    );
    expect(screen.getByLabelText(/^Préstamos: 900,00 €/)).toBeTruthy();
  });

  it("Préstamos abre el mes (022) y Suscripciones, los movimientos que la suman (023)", async () => {
    const { ir } = pintar(async () => conGasto());
    await screen.findByTestId("gasto-mes");
    fireEvent.click(screen.getByLabelText(/^Suscripciones:/));
    expect(ir).toHaveBeenLastCalledWith(
      movimientosCon({
        from: "2026-11-01",
        to: "2026-11-30",
        categoryId: "suscripciones",
        flow: "EXPENSE",
      }),
    );
    fireEvent.click(screen.getByLabelText(/^Préstamos:/));
    await screen.findByTestId("detalle-mes");
    expect(ir).toHaveBeenCalledTimes(1);
  });

  it("el resto abre el detalle del mes en curso, y «Volver» regresa a Inicio", async () => {
    pintar(async () => conGasto());
    await screen.findByTestId("gasto-mes");
    fireEvent.click(screen.getByLabelText(/^Resto del gasto:/));
    await screen.findByTestId("detalle-mes");
    fireEvent.click(screen.getByText("Volver a Inicio"));
    await screen.findByTestId("gasto-mes");
  });

  it("la cifra del mes abre su detalle (023) y su «?», de dónde sale", async () => {
    pintar(async () => conGasto());
    await screen.findByTestId("gasto-mes");
    fireEvent.click(screen.getByRole("button", { name: /^De dónde sale: Gasto de noviembre/i }));
    expect(await screen.findByTestId("explica")).toBeTruthy();
    expect(screen.queryByTestId("detalle-mes")).toBeNull();
    fireEvent.click(screen.getByLabelText(/^Gasto de noviembre.*Toca para ver el detalle/));
    expect(await screen.findByTestId("detalle-mes")).toBeTruthy();
  });

  it("vuelve al mes y la categoría que se estaban viendo, y dice cuáles son (023)", async () => {
    const onMes = vi.fn();
    const pantalla = (toque: number) => (
      <ToqueContext.Provider value={toque}>
        <HomeScreen
          cargar={cargar}
          ir={ir}
          now={NOW}
          avisos={AVISOS}
          detalleApi={detalleApi}
          mes={{ mes: "2026-11", categoria: null }}
          onMes={onMes}
        />
      </ToqueContext.Provider>
    );
    const cargar = async () => conGasto();
    const ir = vi.fn();
    const detalleApi = { getMonth: async () => ({ ok: true, data: detalleMes() }) as never };
    const { rerender } = render(pantalla(0));
    fireEvent.click(await screen.findByLabelText(/^Comida:/));
    expect(onMes).toHaveBeenLastCalledWith({ mes: "2026-11", categoria: "comida" });
    expect(onMes).not.toHaveBeenCalledWith(null);
    // Tocar «Inicio» estando en Inicio cierra el mes.
    rerender(pantalla(1));
    await screen.findByTestId("gasto-mes");
    expect(screen.queryByTestId("detalle-mes")).toBeNull();
    expect(onMes).toHaveBeenLastCalledWith(null);
  });

  it("al volver a la app pide otra vez sin vaciarse, y un fallo no borra lo que se veía (023)", async () => {
    const oyentes: ((s: string) => void)[] = [];
    const espia = vi.spyOn(AppState, "addEventListener").mockImplementation(((
      _: string,
      f: (s: string) => void,
    ) => {
      oyentes.push(f);
      return { remove: () => undefined };
    }) as never);
    const cargar = vi
      .fn<() => Promise<HomeInput>>()
      .mockResolvedValueOnce(conGasto())
      .mockResolvedValue({ status: "error", cause: "sin red" });
    pintar(cargar);
    await screen.findByTestId("gasto-mes");
    await act(async () => {
      for (const f of oyentes) f("active");
      expect(screen.getByTestId("gasto-mes")).toBeTruthy();
    });
    expect(cargar).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("gasto-mes")).toBeTruthy();
    espia.mockRestore();
  });

  it("tras corregir un movimiento en el detalle, al volver Inicio pide otra vez sin vaciarse", async () => {
    const cargar = vi.fn(async () => conGasto());
    const nada = async () => ({
      ok: false as const,
      error: { kind: "REJECTED" as const, message: "no" },
    });
    const hoja = {
      getEntry: async () => ({ ok: true as const, data: movimiento() as never }),
      getCategories: async () => ({ ok: true as const, data: { categories: categorias as never } }),
      setExcluded: async () => ({ ok: true as const, data: movimiento() as never }),
      markTransfer: nada,
      getTransferCandidates: nada,
      confirmTransfer: nada,
      rejectTransfer: nada,
      getMerchantImpact: nada,
      patchEntry: nada,
      getRuleImpact: nada,
      recategorizeRule: nada,
      deleteRule: nada,
      getRefundCandidates: nada,
      createRefund: nada,
      deleteRefund: nada,
      unmarkTransfer: nada,
      createBill: nada,
    };
    const onChanged = vi.fn();
    render(
      <HomeScreen
        cargar={cargar}
        ir={vi.fn()}
        now={NOW}
        avisos={AVISOS}
        onChanged={onChanged}
        detalleApi={{ getMonth: async () => ({ ok: true, data: detalleMes() as never }), hoja }}
      />,
    );
    fireEvent.click(await screen.findByLabelText(/^Resto del gasto:/));
    fireEvent.click(await screen.findByLabelText(/^Comida:/));
    fireEvent.click(screen.getByLabelText(/^CENA INVENTADA, 8 nov/));
    fireEvent.click(await screen.findByRole("button", { name: "Análisis" }));
    fireEvent.click(await screen.findByText("Dejar fuera del análisis"));
    await screen.findByTestId("hoja-hecho");
    expect(cargar).toHaveBeenCalledTimes(1);
    // El número del menú se pide ya, sin esperar a volver.
    expect(onChanged).toHaveBeenCalled();
    fireEvent.click(screen.getByText("Volver a Inicio"));
    // Sin «cargando»: el gasto sigue a la vista mientras llega lo nuevo.
    expect(screen.getByTestId("gasto-mes")).toBeTruthy();
    await waitFor(() => expect(cargar).toHaveBeenCalledTimes(2));
  });

  it("fichas a cero: sin préstamos no sale la ficha; sin suscripciones lo dice", async () => {
    pintar(async () =>
      conGasto({
        loans: null,
        subscriptions: { cents: 0, monthlyCents: 0, count: 0, proratedCount: 0 },
        rest: { cents: 0, top: null },
      }),
    );
    await screen.findByTestId("gasto-mes");
    expect(screen.queryByTestId("ficha-LOANS")).toBeNull();
    expect(plain(screen.getByTestId("ficha-SUBSCRIPTIONS").textContent)).toBe(
      "SuscripcionesNingún recibo en Suscripciones",
    );
    expect(plain(screen.getByTestId("ficha-MONTH").textContent)).toBe(
      "Resto del gastoNada más este mes",
    );
  });
});
