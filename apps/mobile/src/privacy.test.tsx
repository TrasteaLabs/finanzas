/**
 * Modo privado en el móvil (encargo 010, P1; H1-H5), con react-native-web: con el modo puesto, ni el
 * texto ni las etiquetas de ninguna pantalla llevan un importe, y ningún nombre accesible lleva «•».
 * Datos inventados.
 */
import { setAmountsHidden } from "@finanzas/panel";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-blur", () => ({
  BlurView: () => null,
  BlurTargetView: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("@expo/ui/jetpack-compose", () => ({
  Host: ({ children }: { children?: unknown }) => children ?? null,
  RNHostView: ({ children }: { children?: unknown }) => children ?? null,
  ModalBottomSheet: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: () => Promise.resolve(),
  notificationAsync: () => Promise.resolve(),
}));
vi.mock("react-native", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-native")>()),
  findNodeHandle: () => 7,
}));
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
// SecureStore en memoria: lo que guarda el modo privado entre «arranques».
const almacen = vi.hoisted(() => ({ datos: new Map<string, string>(), falla: false }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (k: string) => {
    if (almacen.falla) throw new Error("sin almacén");
    return almacen.datos.get(k) ?? null;
  },
  setItemAsync: async (k: string, v: string) => {
    if (almacen.falla) throw new Error("sin almacén");
    almacen.datos.set(k, v);
  },
  deleteItemAsync: async (k: string) => {
    if (almacen.falla) throw new Error("sin almacén");
    almacen.datos.delete(k);
  },
}));
vi.mock("./device", () => ({
  settingsStore: {
    load: async () => ({ serverUrl: "https://servidor.example.ts.net", token: "" }),
    save: async () => undefined,
  },
  notificationPermission: async () => ({ granted: true, canAskAgain: true }),
  requestNotificationPermission: async () => true,
}));
vi.mock("./screens/BankSection", () => ({ BankSection: () => null }));
const estado = vi.hoisted(() => ({ actual: null as unknown }));
vi.mock("./review/useReview", () => ({
  useReview: () => ({
    controller: new Proxy({}, { get: () => () => Promise.resolve() }),
    state: estado.actual,
  }),
}));
vi.mock("./cristal/Hoja", () => ({
  Hoja: ({ titulo }: { titulo: string }) => <div data-testid="hoja">{titulo}</div>,
  HojaLista: undefined,
}));

import { amountsHidden } from "@finanzas/panel";
import { Cifra } from "./cristal/Cifra";
import { TemaContext, tema } from "./cristal/theme";
import {
  detalleMes,
  fichaPrestamo,
  gasto,
  hojaRecibo,
  mesRecibos,
  panel,
  panelConPrestamos,
  patrimonio,
  propuestaRecibo,
} from "./home/fixtures";
import { BotonOjo, PrivacyProvider } from "./privacy";
import { entry, group } from "./review/fixtures";
import { type BillsApi, BillsScreen } from "./screens/BillsScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { LoanScreen } from "./screens/LoanScreen";
import { ReviewScreen } from "./screens/ReviewScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { WorthScreen } from "./screens/WorthScreen";

/** Un importe en el texto: «12,34 €» o «12 €» (con cualquier espacio). */
const AMOUNT = /\d[\d.]*,\d{2}\s?€|\d\s?€/;
const KEY = "finanzas.privado";

beforeEach(() => {
  // react-native-web no trae «Reducir transparencia»: en el móvil real siempre existe.
  Object.assign(AccessibilityInfo, {
    isReduceTransparencyEnabled: () => Promise.resolve(false),
  });
  almacen.datos.clear();
  almacen.falla = false;
  almacen.datos.set(KEY, "1");
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
  vi.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setAmountsHidden(false);
});

/** Pinta con el modo ya guardado, como al abrir la app. */
async function mostrar(ui: ReactElement, esperar: () => unknown) {
  const r = render(
    <PrivacyProvider>
      <TemaContext.Provider value={tema("dark")}>{ui}</TemaContext.Provider>
    </PrivacyProvider>,
  );
  await waitFor(esperar);
  return r;
}

const labels = (root: ParentNode) =>
  Array.from(root.querySelectorAll("[aria-label],[title],[alt]")).flatMap((el) =>
    ["aria-label", "title", "alt"].flatMap((a) => el.getAttribute(a) ?? []),
  );

function sinImportes(root: HTMLElement = document.body) {
  expect(root.textContent ?? "").not.toMatch(AMOUNT);
  for (const l of labels(root)) {
    expect(l, `etiqueta: ${l}`).not.toMatch(AMOUNT);
    expect(l, `etiqueta con «•»: ${l}`).not.toContain("•");
  }
}

const ok = (data: unknown) => ({ ok: true, data }) as never;

describe("el ojo y el guardado (H3)", () => {
  it("sin nada guardado empieza apagado; pulsarlo tapa y guarda; quitarlo borra", async () => {
    almacen.datos.clear();
    await mostrar(<BotonOjo />, () => screen.getByRole("button", { name: "Ocultar importes" }));
    expect(amountsHidden()).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Ocultar importes" }));
    await screen.findByRole("button", { name: "Mostrar importes" });
    expect(amountsHidden()).toBe(true);
    await waitFor(() => expect(almacen.datos.get(KEY)).toBe("1"));
    fireEvent.click(screen.getByRole("button", { name: "Mostrar importes" }));
    await screen.findByRole("button", { name: "Ocultar importes" });
    expect(amountsHidden()).toBe(false);
    await waitFor(() => expect(almacen.datos.has(KEY)).toBe(false));
  });

  it("con el modo guardado, al volver a montar sigue puesto y no pinta nada antes de leerlo", async () => {
    const r = await mostrar(<BotonOjo />, () =>
      screen.getByRole("button", { name: "Mostrar importes" }),
    );
    expect(amountsHidden()).toBe(true);
    r.unmount();
    setAmountsHidden(false);
    render(
      <PrivacyProvider>
        <TemaContext.Provider value={tema("dark")}>
          <BotonOjo />
        </TemaContext.Provider>
      </PrivacyProvider>,
    );
    // Hasta que se lee lo guardado no hay nada que pueda enseñar una cifra.
    expect(screen.queryByRole("button")).toBeNull();
    await screen.findByRole("button", { name: "Mostrar importes" });
  });

  it("sin almacén (lanza) empieza apagado y el ojo sigue funcionando", async () => {
    almacen.falla = true;
    await mostrar(<BotonOjo />, () => screen.getByRole("button", { name: "Ocultar importes" }));
    fireEvent.click(screen.getByRole("button", { name: "Ocultar importes" }));
    await screen.findByRole("button", { name: "Mostrar importes" });
    fireEvent.click(screen.getByRole("button", { name: "Mostrar importes" }));
    await screen.findByRole("button", { name: "Ocultar importes" });
  });

  it("avisa de cada cambio (App lo pasa a los widgets) y también al arrancar", async () => {
    const onChange = vi.fn();
    render(
      <PrivacyProvider onChange={onChange}>
        <TemaContext.Provider value={tema("dark")}>
          <BotonOjo />
        </TemaContext.Provider>
      </PrivacyProvider>,
    );
    await screen.findByRole("button", { name: "Mostrar importes" });
    expect(onChange).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar importes" }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(false));
  });
});

describe("Cifra con el modo puesto", () => {
  it("la máscara entera y «importe oculto» para el lector", async () => {
    await mostrar(<Cifra cents={12_845_072} />, () => screen.getByLabelText("importe oculto"));
    expect(document.body.textContent).toContain("•••• €");
    expect(document.body.textContent).not.toMatch(AMOUNT);
  });
});

describe("pantallas con el modo puesto (H1)", () => {
  it("Inicio (saldo, gasto del mes y del año, cuentas) y el detalle del mes, con los importes tapados", async () => {
    const entrada = { status: "ok" as const, panel: panelConPrestamos({ spending: gasto() }) };
    await mostrar(
      <HomeScreen
        cargar={async () => entrada}
        ir={() => undefined}
        detalleApi={{ getMonth: async () => ok(detalleMes()) }}
        now={() => new Date("2026-11-07T08:00:00Z")}
      />,
      () => screen.getByTestId("gasto-mes"),
    );
    sinImportes();
    fireEvent.click(screen.getByLabelText(/^Resto del gasto/));
    await screen.findByTestId("mes-total");
    fireEvent.click(screen.getByLabelText(/^Comida/));
    sinImportes();
  });

  it("Inicio sin préstamos ni fondo, también (y su detalle)", async () => {
    await mostrar(
      <HomeScreen
        cargar={async () => ({ status: "ok" as const, panel: panel() })}
        ir={() => undefined}
        detalleApi={{ getMonth: async () => ok(detalleMes()) }}
        now={() => new Date("2026-11-07T08:00:00Z")}
      />,
      () => screen.getByTestId("como-va"),
    );
    sinImportes();
    fireEvent.click(screen.getByTestId("como-va"));
    await screen.findByTestId("mes-total");
    sinImportes();
  });

  it("Recibos", async () => {
    const f = {
      getBills: async () => ok(mesRecibos()),
      getBill: async () => ok(hojaRecibo()),
      getBillProposals: async () => ok([propuestaRecibo()]),
      createBill: async () => ok(hojaRecibo()),
      patchBill: async () => ok({} as never),
      deleteBill: async () => ok({ ok: true }),
      dismissProposal: async () => ok({ ok: true }),
      undismissProposal: async () => ok({ ok: true }),
    } as unknown as BillsApi;
    await mostrar(<BillsScreen api={f} onFicha={() => undefined} />, () =>
      screen.getAllByText("Agua"),
    );
    sinImportes();
  });

  it("Patrimonio", async () => {
    await mostrar(
      <WorthScreen cargar={(async () => ok(patrimonio())) as never} onFicha={() => undefined} />,
      () => screen.getAllByText(/Patrimonio|Tengo/),
    );
    sinImportes();
  });

  it("un préstamo", async () => {
    await mostrar(
      <LoanScreen
        cargar={(async () => ok(fichaPrestamo())) as never}
        simular={(async () => ok({})) as never}
        onBack={() => undefined}
        onOpenWorth={() => undefined}
        now={() => new Date("2026-11-12T10:00:00Z")}
      />,
      () => screen.getAllByText((fichaPrestamo() as { name: string }).name),
    );
    sinImportes();
  });

  it("Revisión, con las explicaciones tapadas", async () => {
    estado.actual = {
      phase: "READY",
      review: {
        uncategorized: [group],
        pending: [
          {
            ...entry("p1", "PAGO PENDIENTE", -2000),
            explanation: "No lo entendí: 20,00 € a las 10:00.",
          },
        ],
        transfers: [],
        matches: [],
        notifications: [],
        months: [{ month: "2026-10", count: 3 }],
      },
      categories: [],
      month: "",
      busy: false,
      message: null,
      error: null,
    };
    await mostrar(<ReviewScreen />, () => screen.getAllByText(/MERCADONA/));
    sinImportes();
  });

  it("Ajustes", async () => {
    await mostrar(<SettingsScreen onChanged={() => undefined} />, () =>
      screen.getByText("Notificaciones activadas"),
    );
    sinImportes();
  });
});
