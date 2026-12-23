import { marcaDe } from "@finanzas/panel";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filaRecibo, hojaRecibo, mesRecibos, propuestaRecibo } from "../home/fixtures";
import type { Result } from "../http";
import { type BillsApi, BillsScreen } from "./BillsScreen";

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
  // El Svg deja ver a sus hijos y el Path marca su relleno: así se ve el logo de una marca.
  const Svg = ({ children }: { children?: unknown }) => children ?? null;
  const Path = ({ fill }: { fill?: string }) => <i data-testid="marca" data-fill={fill} />;
  return {
    default: Svg,
    Svg,
    ...Object.fromEntries(piezas.map((p) => [p, vacio])),
    Path,
  };
});

const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");
const hasText = (text: string) =>
  screen.getAllByText((_, el) => el?.children.length === 0 && plain(el.textContent) === text);
const hasPart = (part: string) =>
  screen.getAllByText((_, el) => el?.children.length === 0 && plain(el.textContent).includes(part));

const ok = <T,>(data: T): Result<T> => ({ ok: true, data });
const mal = (message: string, kind: "OFFLINE" | "REJECTED" = "OFFLINE"): Result<never> => ({
  ok: false,
  error: { kind, message },
});

function api(over: Partial<Record<keyof BillsApi, unknown>> = {}) {
  const f = {
    getBills: vi.fn(async () => ok(mesRecibos())),
    getBill: vi.fn(async () => ok(hojaRecibo())),
    getBillProposals: vi.fn(async () => ok([propuestaRecibo()])),
    createBill: vi.fn(async () => ok(hojaRecibo())),
    patchBill: vi.fn(async () => ok(hojaRecibo())),
    deleteBill: vi.fn(async () => ok({ ok: true as const })),
    dismissProposal: vi.fn(async () => ok({ ok: true as const })),
    undismissProposal: vi.fn(async () => ok({ ok: true as const })),
    undo: vi.fn(async () => ok({ ok: true as const })),
    ...over,
  };
  return f as unknown as BillsApi & typeof f;
}

function pintar(a: BillsApi = api()) {
  const onFicha = vi.fn();
  render(<BillsScreen api={a} onFicha={onFicha} />);
  return { onFicha, a };
}

beforeEach(() => {
  // react-native-web no trae «Reducir transparencia»: en el móvil real siempre existe.
  Object.assign(AccessibilityInfo, {
    isReduceTransparencyEnabled: () => Promise.resolve(false),
  });
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
  vi.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Recibos en el móvil (007, P5): la lista", () => {
  it("mientras carga, esqueletos y el título", () => {
    pintar(api({ getBills: () => new Promise(() => undefined) }));
    expect(screen.getByLabelText("Cargando Recibos")).toBeTruthy();
    expect(screen.queryByText(/Cargando…/)).toBeNull();
  });

  it("lo que queda con su barra «Pagado», libre, la banda de propuestas y los grupos por estado", async () => {
    pintar();
    await screen.findByText("Queda por pagar");
    const hero = screen.getByLabelText(/Queda por pagar 103,90/);
    expect(plain(hero.getAttribute("aria-label"))).toContain("Pagado 25 %: 35,00 € de 138,90 €");
    expect(screen.getByRole("progressbar").getAttribute("aria-label")).toContain("Pagado 25 %");
    expect(hasText("2 posibles recibos nuevos")).toHaveLength(1);
    expect(
      plain(screen.getByLabelText(/^Libre hasta la nómina\./).getAttribute("aria-label")),
    ).toContain("Libre hasta la nómina del 30 nov: 2.396,10 €");
    // Retrasado primero, luego Pendiente, luego Pagado; cada fila lleva estado con fecha en su content-desc.
    expect(screen.getByLabelText(/Agua: Retrasado desde el 8 nov, 61,00 €/)).toBeTruthy();
    expect(
      screen.getByLabelText(/Movitel telecom: Pendiente, vence el 26 nov, 42,90 €/),
    ).toBeTruthy();
    expect(screen.getByLabelText(/Gimnasio forma: Pagado el 1 nov, 35,00 €/)).toBeTruthy();
    expect(hasPart("sube")).toHaveLength(1);
  });

  it("cambia de mes pidiendo el mes que toca", async () => {
    const a = api();
    pintar(a);
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByText("‹"));
    await waitFor(() => expect(a.getBills).toHaveBeenLastCalledWith("2026-10"));
  });

  it("menos de 3 meses de historial y ningún recibo: lo dice en vez de enseñar ceros", async () => {
    pintar(
      api({
        getBills: async () =>
          ok(
            mesRecibos({
              bills: [],
              historyMonths: 2,
              proposalsCount: 0,
              payday: null,
              free: null,
            }),
          ),
      }),
    );
    expect(await screen.findByText(/Necesito al menos 3 meses/)).toBeTruthy();
    expect(screen.queryByText("Queda por pagar")).toBeNull();
  });

  it("sin recibos este mes pero con historial: remite a los posibles recibos", async () => {
    pintar(
      api({
        getBills: async () =>
          ok(
            mesRecibos({
              bills: [],
              totals: {
                bills: { paidCents: 0, leftCents: 0 },
                all: { paidCents: 0, leftCents: 0 },
              },
            }),
          ),
      }),
    );
    expect(await screen.findByText(/Todavía no tienes recibos este mes/)).toBeTruthy();
  });

  it("sin nómina: la tarjeta de libre pide elegirla y no inventa la cifra; sin saldo, lo dice", async () => {
    pintar(api({ getBills: async () => ok(mesRecibos({ payday: null, free: null })) }));
    await screen.findByText("Queda por pagar");
    expect(hasText("—")).toHaveLength(1);
    expect(
      plain(screen.getByLabelText(/^Libre hasta la nómina\./).getAttribute("aria-label")),
    ).toContain("Aún no sé cuándo cobras");
    cleanup();
    pintar(api({ getBills: async () => ok(mesRecibos({ free: null })) }));
    await screen.findByText("Queda por pagar");
    expect(
      plain(screen.getByLabelText(/^Libre hasta la nómina\./).getAttribute("aria-label")),
    ).toContain("No sé el saldo de esa cuenta");
  });

  it("libre negativo: «Te faltan»; nómina retrasada: lo dice", async () => {
    const m = mesRecibos();
    pintar(
      api({
        getBills: async () =>
          ok(
            mesRecibos({
              free: { ...(m.free as object), freeCents: -21430 },
              payday: { ...(m.payday as object), late: true },
            }),
          ),
      }),
    );
    await screen.findByText("Queda por pagar");
    expect(hasText("Te faltan 214,30 €")).toHaveLength(1);
    expect(hasPart("se retrasa")).toHaveLength(1);
  });

  it("las cuotas de préstamo y «A tus cuentas» salen aparte, con su nota; los parados, en su grupo", async () => {
    const cuota = filaRecibo({
      id: "loan:h",
      kind: "LOAN",
      name: "Hipoteca de prueba",
      dueOn: "2026-11-30",
      expectedCents: 50_000,
      loanId: "h",
    });
    const propia = filaRecibo({
      id: "ahorro",
      kind: "OWN_TRANSFER",
      name: "Traspaso ahorro",
      expectedCents: 20_000,
    });
    const parado = filaRecibo({ id: "viejo", name: "Gimnasio viejo", status: "STOPPED" });
    pintar(
      api({
        getBills: async () =>
          ok(mesRecibos({ loans: [cuota], own: [propia], bills: [parado, ...mesRecibos().bills] })),
      }),
    );
    await screen.findByText("Queda por pagar");
    // Dos: la pestaña y el título del apartado se llaman igual.
    expect(hasPart("Préstamos")).toHaveLength(2);
    expect(hasText("Las cuotas se gestionan en Patrimonio.")).toHaveLength(1);
    expect(hasText("No es gasto: es dinero que pasa a otra cuenta tuya.")).toHaveLength(1);
    // Los parados, plegados (024).
    expect(screen.queryByLabelText(/Gimnasio viejo: Parado/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/^Ver los parados.*: 1$/));
    expect(screen.getByLabelText(/Gimnasio viejo: Parado/)).toBeTruthy();
  });

  it("un error del servidor: la frase de siempre con su causa, y Reintentar", async () => {
    const getBills = vi
      .fn()
      .mockResolvedValueOnce(mal("El servidor respondió 503.", "REJECTED"))
      .mockResolvedValue(ok(mesRecibos()));
    pintar(api({ getBills }));
    expect(await screen.findByText(/No he podido calcular los recibos/)).toBeTruthy();
    expect(hasPart("El servidor respondió 503.")).toHaveLength(1);
    expect(screen.queryByText(/El servidor de casa no contesta/)).toBeNull();
    fireEvent.click(screen.getByText("Reintentar"));
    expect(await screen.findByText("Queda por pagar")).toBeTruthy();
  });
});

describe("Recibos en el móvil: sin conexión (011, H10)", () => {
  it("sin red y sin datos: la frase sin hora y Reintentar, que al volver la red carga", async () => {
    const getBills = vi
      .fn()
      .mockResolvedValueOnce(mal("No llego al servidor."))
      .mockResolvedValue(ok(mesRecibos()));
    pintar(api({ getBills }));
    expect(
      await screen.findByText(
        "El servidor de casa no contesta. Reintenta cuando vuelva; no he cambiado nada.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/No he podido calcular/)).toBeNull();
    fireEvent.click(screen.getByText("Reintentar"));
    expect(await screen.findByText("Queda por pagar")).toBeTruthy();
    expect(screen.queryByText(/El servidor de casa no contesta/)).toBeNull();
  });

  it("una excepción de red (TypeError) cuenta como sin conexión", async () => {
    pintar(
      api({
        getBills: vi.fn(async () => {
          throw new TypeError("Network request failed");
        }),
      }),
    );
    expect(await screen.findByText(/Reintenta cuando vuelva/)).toBeTruthy();
  });

  it("otra excepción no es sin conexión: causa y frase de siempre", async () => {
    pintar(
      api({
        getBills: vi.fn(async () => {
          throw "se rompió";
        }),
      }),
    );
    expect(await screen.findByText(/No he podido calcular los recibos/)).toBeTruthy();
    expect(hasPart("se rompió")).toHaveLength(1);
  });

  it("sin red con datos ya cargados: siguen a la vista con la hora y Reintentar", async () => {
    const getBills = vi
      .fn()
      .mockResolvedValueOnce(ok(mesRecibos()))
      .mockResolvedValueOnce(mal("No llego al servidor."))
      .mockResolvedValue(ok(mesRecibos()));
    pintar(api({ getBills }));
    expect(await screen.findByText("Queda por pagar")).toBeTruthy();
    // Nada recarga solo: se fuerza quitando un recibo, que recarga el mes.
    fireEvent.click(screen.getByLabelText(/Movitel telecom: Pendiente/));
    await screen.findByText(/Sube: de 39,90 € a 42,90 €/);
    fireEvent.click(screen.getByText("No es un recibo"));
    expect(
      await screen.findByText(
        /El servidor de casa no contesta\. Te enseño los recibos de las \d\d:\d\d\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText("Queda por pagar")).toBeTruthy();
    expect(screen.queryByText(/No he podido calcular/)).toBeNull();
    fireEvent.click(screen.getByText("Reintentar"));
    await waitFor(() => expect(screen.queryByText(/El servidor de casa no contesta/)).toBeNull());
    expect(screen.getByText("Queda por pagar")).toBeTruthy();
  });

  it("al cambiar de mes sin red no se enseñan los datos de otro mes", async () => {
    const getBills = vi
      .fn()
      .mockResolvedValueOnce(ok(mesRecibos()))
      .mockResolvedValue(mal("No llego al servidor."));
    pintar(api({ getBills }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByText("›"));
    expect(await screen.findByText(/Reintenta cuando vuelva/)).toBeTruthy();
    expect(screen.queryByText("Queda por pagar")).toBeNull();
  });
});

describe("Recibos en el móvil: los logos", () => {
  it("una marca conocida lleva su logo y las demás, la inicial", async () => {
    const m = mesRecibos();
    const netflix = filaRecibo({ id: "netflix", name: "Netflix", dueOn: "2026-11-20" });
    pintar(api({ getBills: async () => ok({ ...m, bills: [...m.bills, netflix] }) }));
    await screen.findByText("Queda por pagar");
    // Otros dibujos de la pantalla también usan Path: se busca el de Netflix por su color.
    const hex = marcaDe("Netflix")?.hex;
    expect(hex).toBeTruthy();
    const suyas = screen
      .getAllByTestId("marca")
      .filter((p) => p.getAttribute("data-fill") === `#${hex}`);
    expect(suyas).toHaveLength(1);
    // «Agua» no es una marca: su círculo lleva la inicial.
    expect(hasText("A").length).toBeGreaterThan(0);
  });
});

describe("Recibos en el móvil: el color del logo (015)", () => {
  it("sin marca, el círculo de la inicial lleva el color de la categoría de primer nivel", async () => {
    pintar(
      api({
        getBills: async () =>
          ok(mesRecibos({ bills: [filaRecibo({ id: "agua", name: "Agua", categoryId: "agua" })] })),
        getCategories: async () =>
          ok({
            categories: [
              { id: "casa", name: "Casa", kind: "EXPENSE", color: "#123456", archived: false },
              {
                id: "agua",
                name: "Agua",
                kind: "EXPENSE",
                color: "#abcdef",
                archived: false,
                parentId: "casa",
              },
            ],
          } as never),
      }),
    );
    await screen.findByText("Queda por pagar");
    await waitFor(() => {
      const circulo = hasText("A")[0]?.parentElement as HTMLElement;
      expect(getComputedStyle(circulo).borderTopColor).toBe("rgb(18, 52, 86)");
    });
  });
});

describe("Recibos en el móvil: la agenda (H7)", () => {
  it("un renglón por día con recibos, hoy marcado y el día de cobrar", async () => {
    pintar();
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByText("Agenda"));
    expect(await screen.findByTestId("dia-2026-11-15")).toBeTruthy();
    expect(plain(screen.getByTestId("dia-2026-11-15").textContent)).toContain("hoy");
    expect(plain(screen.getByTestId("dia-2026-11-30").textContent)).toContain("cobras (estimada)");
    expect(screen.getByTestId("dia-2026-11-26").textContent).toContain("Movitel telecom");
    expect(hasPart("Cargos en 3 días en noviembre")).toHaveLength(1);
    // Es una hoja (024): la lista sigue detrás, y tocar un recibo abre el suyo.
    fireEvent.click(
      screen.getByTestId("dia-2026-11-26").querySelector('[aria-label^="Movitel"]') as HTMLElement,
    );
    expect(await screen.findByText("No es un recibo")).toBeTruthy();
    expect(screen.queryByTestId("dia-2026-11-15")).toBeNull();
  });
});

describe("Recibos en el móvil: la agenda con días del mes siguiente", () => {
  it("los cargos de upcoming salen en la agenda y no suman al resumen del mes", async () => {
    const m = mesRecibos();
    const sig = filaRecibo({ id: "seguro", name: "Seguro anual", dueOn: "2026-12-03" });
    pintar(api({ getBills: async () => ok({ ...m, upcoming: [sig] }) }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByText("Agenda"));
    expect(await screen.findByTestId("dia-2026-12-03")).toBeTruthy();
    expect(hasPart("Cargos en 3 días en noviembre")).toHaveLength(1);
  });
});

describe("Recibos en el móvil: las hojas", () => {
  it("la hoja de un recibo: estado, subida, cargos y «No es un recibo» lo quita y recarga", async () => {
    const { a } = pintar();
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByLabelText(/Movitel telecom: Pendiente/));
    expect(await screen.findByText(/Sube: de 39,90 € a 42,90 €/)).toBeTruthy();
    expect(
      await screen.findByText(/Últimos 3 cargos de Movitel telecom: entre 39,90 € y 42,90 €/),
    ).toBeTruthy();
    expect(a.getBill).toHaveBeenCalledWith("tel");
    fireEvent.click(screen.getByText("No es un recibo"));
    await waitFor(() => expect(a.deleteBill).toHaveBeenCalledWith("tel", true));
    await waitFor(() => expect(a.getBills).toHaveBeenCalledTimes(2));
  });

  it("023: tras «No es un recibo», «Deshacer» lo devuelve; si no se puede, lo dice", async () => {
    const undo = vi
      .fn()
      .mockResolvedValueOnce(ok({ ok: true }))
      .mockResolvedValue(mal("Ya no se puede.", "REJECTED"));
    const { a } = pintar(
      api({ undo, deleteBill: async () => ok({ ok: true as const, undo: "u1" }) }),
    );
    for (const pedidos of [3, 4]) {
      await screen.findByText("Queda por pagar");
      fireEvent.click(screen.getByLabelText(/Movitel telecom: Pendiente/));
      fireEvent.click(await screen.findByText("No es un recibo"));
      expect(await screen.findByText("«Movitel telecom» ya no es un recibo.")).toBeTruthy();
      fireEvent.click(screen.getByText("Deshacer"));
      await waitFor(() => expect(a.getBills).toHaveBeenCalledTimes(pedidos));
      expect(screen.queryByText("«Movitel telecom» ya no es un recibo.")).toBeNull();
    }
    expect(undo).toHaveBeenCalledWith("u1");
    expect(await screen.findByText("Ya no se puede.")).toBeTruthy();
  });

  it("«Cambiar» manda solo lo que cambia y «Parar recibo» lo para; recargan el mes (024)", async () => {
    const { a } = pintar();
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByLabelText(/Movitel telecom: Pendiente/));
    fireEvent.click(await screen.findByText("Cambiar"));
    const nombre = screen.getByLabelText("Nombre del recibo");
    fireEvent.change(nombre, { target: { value: " " } });
    fireEvent.click(screen.getByText("Guardar"));
    expect(screen.getByText("Escribe un nombre.")).toBeTruthy();
    fireEvent.change(nombre, { target: { value: "Móvil" } });
    fireEvent.click(screen.getByText("Guardar"));
    await waitFor(() => expect(a.patchBill).toHaveBeenCalledWith("tel", { name: "Móvil" }));
    await waitFor(() => expect(a.getBills).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("No es un recibo")).toBeNull());
    fireEvent.click(screen.getByLabelText(/Movitel telecom: Pendiente/));
    fireEvent.click(await screen.findByText("Parar recibo"));
    await waitFor(() => expect(a.patchBill).toHaveBeenLastCalledWith("tel", { paused: true }));
  });

  it("si no se puede cambiar, el motivo sale en la hoja", async () => {
    pintar(api({ patchBill: async () => mal("No va.") }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByLabelText(/Movitel telecom: Pendiente/));
    fireEvent.click(await screen.findByText("Parar recibo"));
    expect(await screen.findByText("No va.")).toBeTruthy();
  });

  it("un fallo al quitar se enseña y no cierra la hoja", async () => {
    pintar(api({ deleteBill: async () => mal("No va.") }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByLabelText(/Movitel telecom: Pendiente/));
    fireEvent.click(await screen.findByText("No es un recibo"));
    expect(await screen.findByText("No va.")).toBeTruthy();
  });

  it("no poder leer los cargos se dice sin romper la hoja", async () => {
    pintar(api({ getBill: async () => mal("Sin red.") }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByLabelText(/Movitel telecom: Pendiente/));
    expect(await screen.findByText(/No he podido leer los cargos \(Sin red.\)/)).toBeTruthy();
  });

  it("la hoja de una cuota: aviso de que se gestiona en Patrimonio y «Abrir préstamo» abre la ficha", async () => {
    const cuota = filaRecibo({
      id: "loan:h",
      kind: "LOAN",
      name: "Hipoteca de prueba",
      dueOn: "2026-11-30",
      expectedCents: 50_000,
      loanId: "h",
    });
    const { onFicha, a } = pintar(
      api({ getBills: async () => ok(mesRecibos({ loans: [cuota] })) }),
    );
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByLabelText(/Hipoteca de prueba: Pendiente/));
    fireEvent.click(await screen.findByText("Abrir préstamo"));
    expect(onFicha).toHaveBeenCalledWith("h");
    expect(a.getBill).not.toHaveBeenCalled();
    expect(screen.queryByText("No es un recibo")).toBeNull();
  });

  it("el desglose de libre: la cuenta en una línea y que la nómina es estimada", async () => {
    pintar();
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByLabelText(/^Libre hasta la nómina\./));
    expect(await screen.findByText("Saldo de hoy")).toBeTruthy();
    expect(hasText("2.500,00 €")).toHaveLength(1);
    expect(hasText("−103,90 €")).toHaveLength(1);
    expect(hasPart("Tus otras cuentas y el gasto del día a día")).toHaveLength(1);
  });

  it("en otro mes no sale «libre»: es una cifra de hoy (022)", async () => {
    pintar(api({ getBills: async () => ok(mesRecibos({ today: "2026-12-03" })) }));
    await screen.findByText("Queda por pagar");
    expect(screen.queryByLabelText(/^Libre hasta la nómina\./)).toBeNull();
    expect(hasPart("del 1 al 30 nov")).toHaveLength(1);
  });

  it("el desglose sin nómina o sin saldo dice qué falta", async () => {
    pintar(api({ getBills: async () => ok(mesRecibos({ payday: null, free: null })) }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByLabelText(/^Libre hasta la nómina\./));
    expect((await screen.findAllByText(/Aún no sé cuándo cobras/)).length).toBeGreaterThan(0);
  });

  it("las propuestas: Añadir crea el recibo y la quita; «No es un recibo» la descarta y Deshacer la devuelve", async () => {
    const dos = [propuestaRecibo(), propuestaRecibo({ key: "OTRA", bandCents: 0, name: "Otra" })];
    const { a } = pintar(api({ getBillProposals: async () => ok(dos) }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByText("Revisar"));
    expect(await screen.findByText("Streamflix")).toBeTruthy();
    fireEvent.click(screen.getAllByText("Añadir")[0] as HTMLElement);
    await waitFor(() =>
      expect(a.createBill).toHaveBeenCalledWith({
        proposal: { key: "STREAMFLIX", bandCents: 999 },
      }),
    );
    await waitFor(() => expect(screen.queryByText("Streamflix")).toBeNull());
    // Recargar no desmonta la pantalla: la hoja sigue abierta con las demás propuestas.
    await waitFor(() => expect(a.getBills).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Queda por pagar")).toBeTruthy();
    fireEvent.click(screen.getByText("No es un recibo"));
    await waitFor(() => expect(a.dismissProposal).toHaveBeenCalledWith("OTRA", 0));
    const deshacer = await screen.findByText("Deshacer");
    // El aviso va en el pie fijo de la hoja: fuera del desplazamiento y no flotando debajo (H11).
    expect(deshacer.closest('[data-testid="hoja-pie"]')).not.toBeNull();
    expect(deshacer.closest('[data-testid="hoja-desplazable"]')).toBeNull();
    fireEvent.click(deshacer);
    await waitFor(() => expect(a.undismissProposal).toHaveBeenCalledWith("OTRA", 0));
    expect(await screen.findByText("Otra")).toBeTruthy();
  });

  it("propuestas: vacío, error de lectura y error al añadir", async () => {
    pintar(api({ getBillProposals: async () => ok([]) }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByText("Revisar"));
    expect(await screen.findByText("No he visto nada nuevo que se repita.")).toBeTruthy();
    cleanup();
    pintar(api({ getBillProposals: async () => mal("Sin red.") }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByText("Revisar"));
    expect(await screen.findByText("Sin red.")).toBeTruthy();
    cleanup();
    pintar(api({ createBill: async () => mal("Ya no existe.") }));
    await screen.findByText("Queda por pagar");
    fireEvent.click(screen.getByText("Revisar"));
    fireEvent.click(await screen.findByText("Añadir"));
    expect(await screen.findByText("Ya no existe.")).toBeTruthy();
    await act(async () => undefined);
  });
});

describe("Recibos por pestañas (015: la ficha Suscripciones de Inicio)", () => {
  const conSuscripcion = () =>
    api({
      getBills: vi.fn(async () =>
        ok(
          mesRecibos({
            bills: [
              filaRecibo({ id: "stream", name: "Streaming inventado", subscription: true }),
              filaRecibo({ id: "agua", name: "Agua", categoryId: "agua" }),
            ],
          }),
        ),
      ),
      getCategories: vi.fn(async () =>
        ok({
          categories: [
            { id: "casa", name: "Casa", kind: "EXPENSE", color: "#336699", archived: false },
            {
              id: "agua",
              name: "Agua",
              kind: "EXPENSE",
              color: "#336699",
              archived: false,
              parentId: "casa",
            },
          ],
        }),
      ),
    });

  it("abierta en Suscripciones solo enseña las suscripciones, con lo que cuestan al mes", async () => {
    render(<BillsScreen api={conSuscripcion()} onFicha={vi.fn()} ver="SUBSCRIPTIONS" />);
    await screen.findByText("Streaming inventado");
    expect(screen.queryByText("Agua")).toBeNull();
    expect(screen.getByLabelText(/^Suscripciones: 1, 61 € al mes/)).toBeTruthy();
  });

  it("Casa usa la categoría madre; «Todo» vuelve a enseñarlo todo", async () => {
    render(<BillsScreen api={conSuscripcion()} onFicha={vi.fn()} />);
    await screen.findByText("Agua");
    await waitFor(() => expect(screen.getByLabelText(/^Casa: 1,/)).toBeTruthy());
    fireEvent.click(screen.getByLabelText(/^Casa: 1,/));
    expect(screen.queryByText("Streaming inventado")).toBeNull();
    fireEvent.click(screen.getByLabelText(/^Todo: 2,/));
    expect(screen.getByText("Streaming inventado")).toBeTruthy();
  });
});
