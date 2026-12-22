import { alertText } from "@finanzas/panel";
import type { AlertsResponse, AlertView, PanelAlerts } from "@finanzas/schema";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  avisoComun,
  avisoHitoNeto,
  avisoHitoPrestamo,
  avisoNomina,
  avisoParado,
  avisoRetraso,
  avisoRitmo,
  avisosPanel,
  avisoTecho,
} from "../../home/fixtures";
import type { Result } from "../../http";
import {
  type AlertsApi,
  BandaPermiso,
  BurbujaAvisos,
  HojasAvisos,
  type Permiso,
  permissionState,
  useAvisos,
} from "./AlertsCards";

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

/** react-native-web normaliza los espacios: el fino (U+202F) puede llegar como uno normal. */
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");

const ok = <T,>(data: T): Result<T> => ({ ok: true, data });
const mal = (kind: "OFFLINE" | "REJECTED"): Result<never> => ({
  ok: false,
  error: { kind, message: "no" },
});

const respuesta = (open: AlertView[], over: Partial<AlertsResponse> = {}): AlertsResponse => ({
  open,
  recent: [],
  importantCount: open.filter((a) => a.level === "IMPORTANT").length,
  lastRunAt: "2026-11-07T06:05:00.000Z",
  allOff: false,
  ...over,
});

function api(over: Partial<Record<keyof AlertsApi, unknown>> = {}) {
  const f = {
    getAlerts: vi.fn(async () => ok(respuesta([avisoRetraso, avisoNomina, avisoParado]))),
    dismissAlert: vi.fn(async () => ok({ ...avisoRetraso, state: "DISMISSED" as const })),
    undismissAlert: vi.fn(async () => ok(avisoRetraso)),
    recomputeAlerts: vi.fn(async () => ok({ day: "2026-11-07", created: 0, resolved: 0 })),
    ...over,
  };
  return f as unknown as AlertsApi & typeof f;
}

const concedido: Permiso = { granted: true, canAskAgain: true };
const preguntar: Permiso = { granted: false, canAskAgain: true };
const bloqueado: Permiso = { granted: false, canAskAgain: false };

interface ArnesProps {
  alerts: PanelAlerts;
  a: AlertsApi;
  ir?: (t: Parameters<Parameters<typeof useAvisos>[0]["ir"]>[0]) => void;
  onFicha?: (id: string) => void;
  permiso?: Permiso | null;
  onActivar?: () => void;
  onAjustes?: () => void;
  reviewPending?: number;
  onRevision?: () => void;
  onMes?: (mes: string) => void;
}

/** La burbuja y su hoja, como las monta Inicio. */
function Arnes({
  alerts,
  a,
  ir = vi.fn(),
  onFicha = vi.fn(),
  permiso = concedido,
  onActivar = vi.fn(),
  onAjustes = vi.fn(),
  reviewPending = 0,
  onRevision = vi.fn(),
  onMes = vi.fn(),
}: ArnesProps) {
  const av = useAvisos({ alerts, api: a, ir, onFicha, onMes });
  return (
    <>
      <BurbujaAvisos av={av} reviewPending={reviewPending} />
      <HojasAvisos
        av={av}
        reviewPending={reviewPending}
        onRevision={onRevision}
        permiso={permissionState(permiso)}
        onActivar={onActivar}
        onAjustes={onAjustes}
      />
    </>
  );
}

const pintar = (alerts: PanelAlerts, a = api(), extra: Partial<ArnesProps> = {}) =>
  render(<Arnes alerts={alerts} a={a} {...extra} />);

/** Toca la burbuja, espera a la hoja y deja que llegue la lista que pide el servidor. */
async function abrir() {
  fireEvent.click(within(screen.getByTestId("burbuja-avisos")).getByRole("button"));
  await screen.findByTestId("hoja-desplazable");
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const pintarYAbrir = async (alerts: PanelAlerts, a = api(), extra: Partial<ArnesProps> = {}) => {
  pintar(alerts, a, extra);
  await abrir();
};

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

describe("burbuja de avisos (encargo 013)", () => {
  const burbuja = () => screen.getByTestId("burbuja-avisos");

  it("sin importantes: «Avisos» y ningún número", () => {
    pintar(avisosPanel({ top: [], openCount: 0, importantCount: 0 }));
    expect(within(burbuja()).getByRole("button", { name: "Avisos" })).toBeTruthy();
    expect(burbuja().textContent).toBe("");
  });

  it("uno: «Avisos, 1 importante» y el 1; varios, en plural; muchos, «99+»", () => {
    pintar(avisosPanel({ importantCount: 1 }));
    expect(within(burbuja()).getByRole("button", { name: "Avisos, 1 importante" })).toBeTruthy();
    expect(burbuja().textContent).toBe("1");
    cleanup();
    pintar(avisosPanel({ importantCount: 7 }));
    expect(within(burbuja()).getByRole("button", { name: "Avisos, 7 importantes" })).toBeTruthy();
    expect(burbuja().textContent).toBe("7");
    cleanup();
    pintar(avisosPanel({ importantCount: 100 }));
    expect(burbuja().textContent).toBe("99+");
  });

  it("los pendientes de revisión no cuentan en la burbuja", () => {
    pintar(avisosPanel({ importantCount: 2 }), api(), { reviewPending: 5 });
    expect(within(burbuja()).getByRole("button", { name: "Avisos, 2 importantes" })).toBeTruthy();
    expect(burbuja().textContent).toBe("2");
  });

  it("cerrada, la hoja no pinta nada ni pide nada al servidor; tocarla la abre y pide la lista", async () => {
    const a = api();
    pintar(avisosPanel(), a);
    expect(screen.queryByTestId("hoja-desplazable")).toBeNull();
    expect(a.getAlerts).not.toHaveBeenCalled();
    await abrir();
    expect(a.getAlerts).toHaveBeenCalledTimes(1);
  });
});

describe("hoja de avisos (encargo 008, P4, H10; 013)", () => {
  it("sin avisos: «Nada que mirar» con la hora de la última revisión (Madrid)", async () => {
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta([]))) });
    await pintarYAbrir(avisosPanel({ top: [], openCount: 0, importantCount: 0 }), a);
    expect(screen.getByText("Nada que mirar")).toBeTruthy();
    expect(
      screen.getByText("He revisado tus cuentas hoy a las 07:05 y no hay ningún aviso."),
    ).toBeTruthy();
  });

  it("un aviso: una fila con su nivel en palabra", async () => {
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta([avisoRetraso]))) });
    await pintarYAbrir(avisosPanel({ top: [avisoRetraso], openCount: 1, importantCount: 1 }), a);
    expect(screen.getByRole("button", { name: /^Importante, Recibo: / })).toBeTruthy();
    expect(screen.getAllByText("Importante")).toHaveLength(1);
  });

  it("el techo (importante) y la cuenta común (informativo) salen con su nombre de tipo (010, P3)", async () => {
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta([avisoTecho, avisoComun]))) });
    await pintarYAbrir(
      avisosPanel({ top: [avisoTecho, avisoComun], openCount: 2, importantCount: 1 }),
      a,
    );
    expect(screen.getByRole("button", { name: /^Importante, Techo de gasto: / })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Informativo, Cuenta común: / })).toBeTruthy();
  });

  it("tres avisos: tres filas, cada una con su «Entendido»", async () => {
    await pintarYAbrir(avisosPanel({ openCount: 3 }));
    expect(screen.getAllByRole("button", { name: /^(Importante|Informativo), / })).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: /^Entendido: / })).toHaveLength(3);
  });

  it("siete abiertos: la lista entera, en importantes y «para mirar con calma»", async () => {
    const todos = [
      avisoRetraso,
      avisoNomina,
      avisoRitmo,
      avisoParado,
      avisoHitoPrestamo,
      avisoHitoNeto,
      { ...avisoParado, id: 99, key: "otro" },
    ];
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta(todos))) });
    await pintarYAbrir(avisosPanel(), a);
    expect(screen.getByText("Importantes")).toBeTruthy();
    expect(screen.getByText("Para mirar con calma")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Entendido: / })).toHaveLength(7);
  });

  it("los resueltos de la semana van plegados y se despliegan", async () => {
    const a = api({
      getAlerts: vi.fn(async () =>
        ok(respuesta([avisoNomina], { recent: [{ ...avisoRetraso, state: "RESOLVED" as const }] })),
      ),
    });
    await pintarYAbrir(avisosPanel(), a);
    const plegable = screen.getByRole("button", { name: /^Resueltos/ });
    expect(screen.queryByRole("button", { name: /^Resuelto, Recibo/ })).toBeNull();
    fireEvent.click(plegable);
    expect(await screen.findByRole("button", { name: /^Resuelto, Recibo/ })).toBeTruthy();
  });

  it("«Entendido» quita el aviso, avisa con «Deshacer» y «Deshacer» lo devuelve", async () => {
    const a = api({
      getAlerts: vi
        .fn()
        .mockResolvedValueOnce(ok(respuesta([avisoRetraso, avisoNomina, avisoParado])))
        .mockResolvedValueOnce(ok(respuesta([avisoNomina, avisoParado])))
        .mockResolvedValue(ok(respuesta([avisoRetraso, avisoNomina, avisoParado]))),
    });
    await pintarYAbrir(avisosPanel(), a);
    fireEvent.click(screen.getByRole("button", { name: /^Entendido: El recibo de Gimnasio/ }));
    await waitFor(() => expect(a.dismissAlert).toHaveBeenCalledWith(11));
    expect(await screen.findByText("Entendido. No te lo vuelvo a decir")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Importante, Recibo: / })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(a.undismissAlert).toHaveBeenCalledWith(11));
    expect(await screen.findByRole("button", { name: /^Importante, Recibo: / })).toBeTruthy();
  });

  it("«Deshacer» va en el pie fijo de la hoja y no en el desplazamiento ni flotando debajo (011, H11)", async () => {
    const todos = [
      avisoRetraso,
      avisoNomina,
      avisoParado,
      avisoHitoNeto,
      { ...avisoParado, id: 99, key: "otro" },
    ];
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta(todos))) });
    await pintarYAbrir(avisosPanel(), a);
    const lista = screen.getByTestId("hoja-desplazable");
    fireEvent.click(
      within(lista).getAllByRole("button", { name: /^Entendido: / })[0] as HTMLElement,
    );
    const deshacer = await screen.findByRole("button", { name: "Deshacer" });
    expect(deshacer.closest('[data-testid="hoja-pie"]')).not.toBeNull();
    expect(deshacer.closest('[data-testid="hoja-desplazable"]')).toBeNull();
    expect(screen.getAllByRole("button", { name: "Deshacer" })).toHaveLength(1);
  });

  it("si «Entendido» falla, el aviso se queda y sale el problema con «Reintentar»", async () => {
    const a = api({ dismissAlert: vi.fn(async () => mal("REJECTED")) });
    await pintarYAbrir(avisosPanel(), a);
    fireEvent.click(screen.getByRole("button", { name: /^Entendido: El recibo de Gimnasio/ }));
    expect(
      await screen.findByText("No he podido calcular los avisos. No he cambiado nada."),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Importante, Recibo: / })).toBeTruthy();
  });

  it("tocar un aviso lleva a su destino: Recibos, Patrimonio y la ficha del préstamo", async () => {
    const ir = vi.fn();
    const onFicha = vi.fn();
    const tres = [avisoRetraso, avisoHitoNeto, avisoHitoPrestamo];
    await pintarYAbrir(
      avisosPanel({ top: tres, openCount: 3 }),
      api({ getAlerts: vi.fn(async () => ok(respuesta(tres))) }),
      { ir, onFicha },
    );
    fireEvent.click(screen.getByRole("button", { name: /^Importante, Recibo: / }));
    expect(ir).toHaveBeenLastCalledWith({ kind: "tab", tab: "bills" });
    fireEvent.click(screen.getByRole("button", { name: /^Informativo, Hito: Tu patrimonio/ }));
    expect(ir).toHaveBeenLastCalledWith({ kind: "tab", tab: "worth" });
    fireEvent.click(screen.getByRole("button", { name: /^Informativo, Hito: Has pagado el 50 %/ }));
    expect(onFicha).toHaveBeenCalledWith("reforma");
  });

  it("un aviso de gasto abre el detalle de su mes y cierra la hoja (023)", async () => {
    const onMes = vi.fn();
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta([avisoRitmo]))) });
    await pintarYAbrir(avisosPanel({ top: [avisoRitmo], openCount: 1, importantCount: 1 }), a, {
      onMes,
    });
    fireEvent.click(screen.getByRole("button", { name: /^Importante, Ritmo de gasto: / }));
    expect(onMes).toHaveBeenCalledWith("month" in avisoRitmo.facts && avisoRitmo.facts.month);
    expect(screen.queryByTestId("hoja-desplazable")).toBeNull();
  });

  it("todos los tipos apagados: lo dice y no sale «Nada que mirar»", async () => {
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta([], { allOff: true }))) });
    await pintarYAbrir(avisosPanel({ top: [], openCount: 0, importantCount: 0, allOff: true }), a);
    expect(
      screen.getByText(
        "Has apagado todos los avisos. Puedes volver a encenderlos en Ajustes de la web.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Nada que mirar")).toBeNull();
  });

  it("sin conexión: enseña los de la última vez y «Reintentar» solo vuelve a pedir", async () => {
    const a = api({
      getAlerts: vi
        .fn()
        .mockResolvedValueOnce(mal("OFFLINE"))
        .mockResolvedValue(ok(respuesta([]))),
    });
    await pintarYAbrir(avisosPanel({ openCount: 7 }), a);
    expect(
      (
        await screen.findAllByText(
          "El servidor de casa no contesta. Te enseño los avisos de la última vez.",
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /^Importante, / }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Reintentar" })[0] as HTMLElement);
    await waitFor(() => expect(a.getAlerts).toHaveBeenCalledTimes(2));
    expect(a.recomputeAlerts).not.toHaveBeenCalled();
  });

  it("si falló el cálculo, «Reintentar» recalcula y vuelve a pedir", async () => {
    const a = api({
      getAlerts: vi
        .fn()
        .mockResolvedValueOnce(mal("REJECTED"))
        .mockResolvedValue(ok(respuesta([avisoRetraso]))),
    });
    await pintarYAbrir(avisosPanel(), a);
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(a.recomputeAlerts).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(a.getAlerts).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull());
  });

  it("si falló un «Entendido», «Reintentar» lo repite en vez de recalcular", async () => {
    const a = api({
      dismissAlert: vi
        .fn()
        .mockResolvedValueOnce(mal("REJECTED"))
        .mockResolvedValue(ok(avisoRetraso)),
    });
    await pintarYAbrir(avisosPanel(), a);
    fireEvent.click(screen.getByRole("button", { name: /^Entendido: El recibo de Gimnasio/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(a.dismissAlert).toHaveBeenCalledTimes(2));
    expect(a.recomputeAlerts).not.toHaveBeenCalled();
  });

  it("el móvil no guarda nada de avisos (R2): el módulo no usa almacenamiento", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const fuente = readFileSync(join(import.meta.dirname, "AlertsCards.tsx"), "utf8");
    expect(fuente).not.toMatch(/AsyncStorage|SecureStore|saveSent|localStorage/);
  });
});

describe("fila de «Por decidir» en la hoja (013, 023)", () => {
  it("sin pendientes, no hay fila", async () => {
    await pintarYAbrir(avisosPanel(), api(), { reviewPending: 0 });
    expect(screen.queryByTestId("fila-revision")).toBeNull();
    expect(screen.queryByText("Revisar")).toBeNull();
  });

  it("un pendiente, en singular, y «Revisar» llama a onRevision", async () => {
    const onRevision = vi.fn();
    await pintarYAbrir(avisosPanel(), api(), { reviewPending: 1, onRevision });
    const fila = screen.getByTestId("fila-revision");
    expect(plain(fila.textContent)).toContain("Tienes 1 cosa por decidir.");
    expect(within(fila).getByText("Revisar")).toBeTruthy();
    fireEvent.click(within(fila).getByRole("button"));
    expect(onRevision).toHaveBeenCalledTimes(1);
  });

  it("dos pendientes, en plural", async () => {
    await pintarYAbrir(avisosPanel(), api(), { reviewPending: 2 });
    expect(plain(screen.getByTestId("fila-revision").textContent)).toContain(
      "Tienes 2 cosas por decidir.",
    );
  });

  it("la fila va aunque no haya avisos, y encima de ellos", async () => {
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta([]))) });
    await pintarYAbrir(avisosPanel({ top: [], openCount: 0, importantCount: 0 }), a, {
      reviewPending: 3,
    });
    expect(screen.getByTestId("fila-revision")).toBeTruthy();
    expect(screen.getByText("Nada que mirar")).toBeTruthy();
  });
});

describe("banda del permiso (H12)", () => {
  it("el estado del permiso se resume en tres casos más el «aún no se sabe»", () => {
    expect(permissionState(concedido)).toBe("granted");
    expect(permissionState(preguntar)).toBe("ask");
    expect(permissionState(bloqueado)).toBe("settings");
    expect(permissionState(null)).toBe("unknown");
  });

  it("concedido: no hay banda", async () => {
    await pintarYAbrir(avisosPanel(), api(), { permiso: concedido });
    expect(screen.queryByText(/notificaciones están apagadas/u)).toBeNull();
  });

  it("se puede preguntar: «Activar» pide el permiso", async () => {
    const onActivar = vi.fn();
    await pintarYAbrir(avisosPanel(), api(), { permiso: preguntar, onActivar });
    expect(
      screen.getByText("Las notificaciones están apagadas. Los avisos siguen saliendo aquí."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Activar" }));
    expect(onActivar).toHaveBeenCalled();
  });

  it("Android ya no deja preguntar: «Abrir ajustes de Android»", async () => {
    const onAjustes = vi.fn();
    await pintarYAbrir(avisosPanel(), api(), { permiso: bloqueado, onAjustes });
    expect(
      screen.getByText(
        "Android no me deja preguntarlo otra vez. Puedes activarlas en los ajustes de Android.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Abrir ajustes de Android" }));
    expect(onAjustes).toHaveBeenCalled();
  });

  it("mientras no se sabe el permiso, tampoco sale banda", async () => {
    await pintarYAbrir(avisosPanel(), api(), { permiso: null });
    expect(screen.queryByRole("button", { name: "Activar" })).toBeNull();
  });

  it("la banda lleva su texto como content-desc", () => {
    render(<BandaPermiso estado="ask" onActivar={() => undefined} onAjustes={() => undefined} />);
    expect(
      screen.getByLabelText("Las notificaciones están apagadas. Los avisos siguen saliendo aquí."),
    ).toBeTruthy();
  });
});

describe("«Tu semana» dentro de la hoja (H13; 013)", () => {
  it("no sale hasta abrir la hoja, y sale dentro de ella (no en una hoja aparte)", async () => {
    pintar(avisosPanel());
    expect(screen.queryByTestId("tu-semana")).toBeNull();
    await abrir();
    const semana = screen.getByTestId("tu-semana");
    expect(within(semana).getByText("Tu semana")).toBeTruthy();
    expect(screen.getByTestId("hoja-desplazable").contains(semana)).toBe(true);
    // ya no hay botón «Leer el resumen»: está todo a la vista
    expect(screen.queryByRole("button", { name: "Leer el resumen" })).toBeNull();
  });

  it("con resumen: el gasto, la comparación, lo que ha pasado y las buenas noticias", async () => {
    await pintarYAbrir(avisosPanel());
    expect(screen.getByText(/un 25 % menos que la media de las 4 anteriores/)).toBeTruthy();
    expect(screen.getByText("Lo que ha pasado")).toBeTruthy();
    expect(screen.getByText("Buenas noticias")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/media/);
  });

  it("va debajo de los avisos", async () => {
    await pintarYAbrir(avisosPanel());
    const semana = screen.getByTestId("tu-semana");
    const aviso = screen.getAllByRole("button", { name: /^Entendido: / }).at(-1) as HTMLElement;
    expect(aviso.compareDocumentPosition(semana) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sin resumen: lo dice y no hay gráfica", async () => {
    await pintarYAbrir(avisosPanel({ week: null }));
    expect(screen.getByText("Aún no hay una semana completa de datos para resumir.")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("lectura de pantalla (H16)", () => {
  it("cada aviso lleva nivel, tipo, frase, fecha y destino en su content-desc", async () => {
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta([avisoRetraso]))) });
    await pintarYAbrir(avisosPanel({ top: [avisoRetraso], openCount: 1, importantCount: 1 }), a);
    const fila = screen.getByRole("button", { name: /^Importante, Recibo: / });
    expect(fila.getAttribute("aria-label")).toBe(alertText(avisoRetraso).label);
    expect(fila.getAttribute("aria-label")).toMatch(
      /^Importante, Recibo: El recibo de Gimnasio no ha llegado\. Se esperaba el 5 nov .*6 nov\. Ver el recibo\.$/u,
    );
  });

  it("«Entendido» dice de qué aviso habla", async () => {
    const a = api({ getAlerts: vi.fn(async () => ok(respuesta([avisoRetraso]))) });
    await pintarYAbrir(avisosPanel({ top: [avisoRetraso], openCount: 1, importantCount: 1 }), a);
    expect(
      screen.getByRole("button", { name: "Entendido: El recibo de Gimnasio no ha llegado" }),
    ).toBeTruthy();
  });

  it("el nivel nunca va solo en color: la palabra está en el chip", async () => {
    await pintarYAbrir(avisosPanel());
    expect(screen.getAllByText("Importante")).toHaveLength(2);
    expect(screen.getAllByText("Informativo")).toHaveLength(1);
  });
});
