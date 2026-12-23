import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccessibilityInfo, Linking } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const device = vi.hoisted(() => ({
  token: "",
  permission: { granted: true, canAskAgain: true },
  request: vi.fn(async () => true),
}));
vi.mock("../device", () => ({
  settingsStore: {
    load: async () => ({ serverUrl: "https://mi-pc.example.ts.net", token: device.token }),
    save: async () => undefined,
  },
  notificationPermission: async () => device.permission,
  requestNotificationPermission: device.request,
}));
vi.mock("../privacyStore", () => ({
  privacyStore: { load: async () => false, save: async () => undefined },
}));
vi.mock("./BankSection", () => ({ BankSection: () => null }));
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

import { plan } from "../home/fixtures";
import { PrivacyProvider } from "../privacy";
import { SettingsScreen } from "./SettingsScreen";

beforeEach(() => {
  Object.assign(AccessibilityInfo, {
    isReduceTransparencyEnabled: () => Promise.resolve(false),
  });
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
  device.permission = { granted: true, canAskAgain: true };
  device.request.mockClear();
});
afterEach(cleanup);

/** Toca una entrada de la portada de Ajustes (021) y espera a su página. */
async function entrar(nombre: string) {
  fireEvent.click(await screen.findByText(nombre));
  await screen.findByRole("button", { name: "Volver a Ajustes" });
}

describe("Ajustes del móvil: avisos (encargo 008, P4, H12)", () => {
  it("con permiso: «Notificaciones: activadas», sin botón, y dice dónde se cambian los avisos", async () => {
    render(<SettingsScreen onChanged={() => undefined} />);
    await entrar("Avisos");
    expect(await screen.findByText("Notificaciones: activadas")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Activar notificaciones" })).toBeNull();
    expect(screen.getByText("Qué te aviso y cuándo se cambia en Ajustes de la web.")).toBeTruthy();
  });

  it("sin permiso y con pregunta posible: «apagadas» y el botón las pide", async () => {
    device.permission = { granted: false, canAskAgain: true };
    render(<SettingsScreen onChanged={() => undefined} />);
    await entrar("Avisos");
    expect(await screen.findByText("Notificaciones: apagadas")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Activar notificaciones" }));
    await waitFor(() => expect(device.request).toHaveBeenCalled());
  });

  it("sin permiso y sin poder preguntar: el botón abre los ajustes de Android", async () => {
    device.permission = { granted: false, canAskAgain: false };
    // react-native-web no trae `openSettings`: se pone a mano.
    const abrir = vi.fn(() => Promise.resolve());
    Object.assign(Linking, { openSettings: abrir });
    render(<SettingsScreen onChanged={() => undefined} />);
    await entrar("Avisos");
    expect(await screen.findByText("Notificaciones: apagadas")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Abrir ajustes de Android" }));
    expect(abrir).toHaveBeenCalled();
  });
});

describe("Ajustes del móvil: la portada, como la web (021)", () => {
  it("los mismos grupos y entradas que la web, en el mismo orden, y el servidor al final", async () => {
    render(
      <SettingsScreen
        onChanged={() => undefined}
        abrirWeb={() => undefined}
        periodo={{} as never}
        cargarEstados={async () => ({ cuentas: "3 cuentas", bancos: "BBVA hasta el 12 feb" })}
      />,
    );
    expect(await screen.findByText("3 cuentas")).toBeTruthy();
    const titulos = screen
      .getAllByRole("heading")
      .map((h) => h.textContent)
      .filter((t) => ["Tu dinero", "La app"].includes(t ?? ""));
    expect(titulos).toEqual(["Tu dinero", "La app"]);
    const nombres = [
      "Cuentas",
      "Bancos",
      "Importar un extracto",
      "Categorías y reglas",
      "El mes y el techo",
      "Avisos",
      "Modo privado",
      "Asistente",
      "Servidor",
    ];
    // En el orden del documento, como en la web.
    const filas = screen
      .getAllByText((_, el) => el?.children.length === 0 && nombres.includes(el.textContent ?? ""))
      .map((el) => el.textContent);
    expect(filas).toEqual(nombres);
    // Cada entrada dice su estado.
    expect(screen.getByText("BBVA hasta el 12 feb")).toBeTruthy();

    expect(await screen.findByText("Notificaciones activadas")).toBeTruthy();
  });

  it("lo que vive en el PC se abre en la web; lo demás, en su página, y se vuelve a la portada", async () => {
    const abrirWeb = vi.fn();
    render(<SettingsScreen onChanged={() => undefined} abrirWeb={abrirWeb} />);
    for (const [nombre, ruta] of [
      ["Cuentas", "#/ajustes/cuentas"],
      ["Importar un extracto", "#/importar"],

      ["Categorías y reglas", "#/categorias"],
      ["Asistente", "#/ajustes/asistente"],
    ] as const) {
      fireEvent.click(await screen.findByText(nombre));
      expect(abrirWeb).toHaveBeenLastCalledWith(ruta);
    }
    await entrar("Servidor");
    expect(screen.getByText("Dirección (la de Tailscale)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Volver a Ajustes" }));
    expect(await screen.findByText("Tu dinero")).toBeTruthy();
    await entrar("Avisos");
    fireEvent.click(screen.getByRole("button", { name: "Abrir en la web" }));
    expect(abrirWeb).toHaveBeenLastCalledWith("#/ajustes/avisos");
  });

  it("al volver a la portada (p. ej. tras guardar el servidor) vuelve a pedir los estados", async () => {
    let n = 0;
    const cargar = vi.fn(async () => ({ cuentas: `${++n} cuentas` }));
    render(
      <SettingsScreen
        onChanged={() => undefined}
        abrirWeb={() => undefined}
        cargarEstados={cargar}
      />,
    );
    expect(await screen.findByText("1 cuentas")).toBeTruthy();
    await entrar("Servidor");
    fireEvent.click(screen.getByRole("button", { name: "Volver a Ajustes" }));
    expect(await screen.findByText("2 cuentas")).toBeTruthy();
  });

  it("Servidor dice cómo está de verdad la conexión, no que hay un token guardado (023)", async () => {
    const casos: [string, () => Promise<Response>][] = [
      ["No contesta", () => Promise.reject(new TypeError("Network request failed"))],
      ["Contesta, pero no acepta el token", async () => new Response("{}", { status: 401 })],
      [
        "Conectado",
        async () => new Response(JSON.stringify({ devices: [], hiddenContentLast30Days: 0 })),
      ],
    ];
    device.token = "t".repeat(40);
    for (const [dice, contesta] of casos) {
      vi.stubGlobal("fetch", (url: string) =>
        dice !== "No contesta" && url.endsWith("/health")
          ? Promise.resolve(new Response("{}"))
          : contesta(),
      );
      render(<SettingsScreen onChanged={() => undefined} />);
      // Hasta saberlo no dice que está conectado.
      expect(screen.queryByText(/Conectado/)).toBeNull();
      expect(await screen.findByText(dice)).toBeTruthy();
      cleanup();
    }
    device.token = "";
    vi.unstubAllGlobals();
    render(<SettingsScreen onChanged={() => undefined} />);
    expect(await screen.findByText("Sin token guardado")).toBeTruthy();
  });

  it("se puede abrir ya en Bancos, y desde ahí se vuelve a la portada (023)", async () => {
    const onPortada = vi.fn();
    render(<SettingsScreen onChanged={() => undefined} abrir="bancos" onPortada={onPortada} />);
    expect(screen.getByRole("heading", { name: "Bancos" })).toBeTruthy();
    expect(onPortada).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Volver a Ajustes" }));
    expect(await screen.findByText("Tu dinero")).toBeTruthy();
    // La app olvida la página: si la pantalla se monta otra vez, ya no se abre sola.
    expect(onPortada).toHaveBeenCalledTimes(1);
  });

  it("sin web ni plan, no ofrece lo que no puede abrir; si pedir estados falla, quedan los textos", async () => {
    render(
      <SettingsScreen
        onChanged={() => undefined}
        cargarEstados={() => Promise.reject(new Error("sin red"))}
      />,
    );
    expect(await screen.findByText("Bancos")).toBeTruthy();
    expect(screen.queryByText("Importar un extracto")).toBeNull();
    expect(screen.queryByText("El mes y el techo")).toBeNull();
    expect(
      screen.getByText("Conectar un banco para que traiga los movimientos solo."),
    ).toBeTruthy();
  });
});

describe("Ajustes del móvil: el mes y la privacidad (010, P2)", () => {
  it("«El mes empieza» lee y guarda el ajuste, y enseña el periodo que sale", async () => {
    const put = vi.fn(async () => ({
      ok: true as const,
      data: {
        monthStart: "DAY_1" as const,
        sharedAccountId: null,
        spendCap: { on: false, cents: null },
        start: null,
        homeSharePct: null,
      },
    }));
    const periodo = {
      getAppSettings: async () => ({
        ok: true as const,
        data: {
          monthStart: "PAYDAY" as const,
          sharedAccountId: null,
          spendCap: { on: false, cents: null },
          start: null,
          homeSharePct: null,
        },
      }),
      putAppSettings: put,
      getPeriod: async () => ({
        ok: true as const,
        data: {
          month: "2026-11",
          from: "2026-10-30",
          to: "2026-11-29",
          kind: "PAYDAY" as const,
          late: false,
          expectedOn: null,
          note: null,
        },
      }),
    };
    render(<SettingsScreen onChanged={() => undefined} periodo={periodo} />);
    await entrar("El mes y el techo");
    expect(await screen.findByText(/Ahora: .*30 oct/)).toBeTruthy();
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "El día 1" }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "El día 1" }));
    await waitFor(() => expect(put).toHaveBeenCalledWith({ monthStart: "DAY_1" }));
  });

  it("«Modo privado» es un interruptor en la portada, sin página propia (024)", async () => {
    render(
      <PrivacyProvider>
        <SettingsScreen onChanged={() => undefined} />
      </PrivacyProvider>,
    );
    const interruptor = () =>
      screen.getByRole("switch", { name: "Modo privado" }) as HTMLInputElement;
    await screen.findByRole("switch", { name: "Modo privado" });
    expect(interruptor().checked).toBe(false);
    fireEvent.click(interruptor());
    await waitFor(() => expect(interruptor().checked).toBe(true));
    fireEvent.click(screen.getByText("Modo privado"));
    expect(screen.queryByRole("button", { name: "Volver a Ajustes" })).toBeNull();
    // Se deja como estaba: el modo es global.
    fireEvent.click(interruptor());
    await waitFor(() => expect(interruptor().checked).toBe(false));
  });
});

describe("Ajustes del móvil: techo de gasto (010, P3)", () => {
  const res = <T,>(data: T) => ({ ok: true as const, data });
  const api = (cap = plan().cap) => ({
    getPlan: vi.fn(async () => res({ ...plan(), cap })),
    putAppSettings: vi.fn(async () => res({})),
  });
  const pintar = async (a: ReturnType<typeof api>) => {
    render(<SettingsScreen onChanged={() => undefined} techo={a as never} />);
    await entrar("El mes y el techo");
  };

  it("guardar un importe manda el techo encendido en céntimos; uno que no vale da su frase", async () => {
    const a = api({ ...plan().cap, on: false, cents: null });
    await pintar(a);
    const campo = await screen.findByLabelText("Importe del techo en euros");
    fireEvent.change(campo, { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar techo" }));
    expect(await screen.findByText(/mayor que 0/)).toBeTruthy();
    expect(a.putAppSettings).not.toHaveBeenCalled();
    fireEvent.change(campo, { target: { value: "450,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar techo" }));
    await waitFor(() =>
      expect(a.putAppSettings).toHaveBeenCalledWith({ spendCap: { on: true, cents: 45_050 } }),
    );
  });

  it("«7.500» en el techo son 7500 €", async () => {
    const a = api();
    await pintar(a);
    fireEvent.change(await screen.findByLabelText("Importe del techo en euros"), {
      target: { value: "7.500" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar techo" }));
    await waitFor(() =>
      expect(a.putAppSettings).toHaveBeenCalledWith({ spendCap: { on: true, cents: 750_000 } }),
    );
  });

  it("«Usar la media» pone la sugerencia; apagar guarda on: false", async () => {
    const a = api();
    await pintar(a);
    fireEvent.click(await screen.findByRole("button", { name: /Usar la media/ }));
    await waitFor(() =>
      expect(a.putAppSettings).toHaveBeenCalledWith({ spendCap: { on: true, cents: 40_000 } }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Techo activado" }));
    await waitFor(() =>
      expect(a.putAppSettings).toHaveBeenLastCalledWith({ spendCap: { on: false, cents: 50_000 } }),
    );
  });

  it("encender sin importe ni sugerencia pide el importe; un fallo del servidor sale", async () => {
    const a = api({ ...plan().cap, on: false, cents: null, suggestedCents: null });
    await pintar(a);
    fireEvent.click(await screen.findByRole("button", { name: "Techo activado" }));
    expect(await screen.findByText("Escribe primero el importe del techo.")).toBeTruthy();
    a.putAppSettings.mockResolvedValueOnce({
      ok: false,
      error: { kind: "REJECTED", message: "No se pudo guardar" },
    } as never);
    fireEvent.change(screen.getByLabelText("Importe del techo en euros"), {
      target: { value: "300" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar techo" }));
    expect(await screen.findByText("No se pudo guardar")).toBeTruthy();
  });
});

describe("Ajustes del móvil: cuenta común y objetivos (013; antes en Inicio, 010 P3)", () => {
  const res = <T,>(data: T) => ({ ok: true as const, data });
  const api = (over: Partial<Record<string, unknown>> = {}) => ({
    getPlan: vi.fn(async () => res(plan())),
    putAppSettings: vi.fn(async () => res({})),
    createGoal: vi.fn(async () => res(plan().goals[0])),
    patchGoal: vi.fn(async () => res(plan().goals[0])),
    deleteGoal: vi.fn(async () => res({ ok: true })),
    restoreGoal: vi.fn(async () => res(plan().goals[0])),
    saveToGoal: vi.fn(async () => res(plan())),
    releaseFromGoal: vi.fn(async () => res(plan())),
    ...over,
  });
  const pintarPlan = async (a: ReturnType<typeof api>) => {
    render(<SettingsScreen onChanged={() => undefined} plan={a as never} />);
    await entrar("El mes y el techo");
  };

  it("con `plan` sale la tarjeta de la cuenta común con sus objetivos", async () => {
    const a = api();
    await pintarPlan(a);
    expect(await screen.findByRole("button", { name: /Viaje: .*15 %/ })).toBeTruthy();
    expect(screen.getByText("0 de 1 conseguidos")).toBeTruthy();
    expect(a.getPlan).toHaveBeenCalled();
  });

  it("sin `plan` no sale; si el plan falla, dice la causa y «Reintentar» (024)", async () => {
    render(<SettingsScreen onChanged={() => undefined} />);
    expect(await screen.findByText("Modo privado")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Viaje: / })).toBeNull();
    expect(screen.queryByText("0 de 1 conseguidos")).toBeNull();
    cleanup();
    const a = api({ getPlan: vi.fn(async () => Promise.reject(new Error("sin red"))) });
    await pintarPlan(a);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("sin red");
    expect(screen.queryByRole("button", { name: /Viaje: / })).toBeNull();
    a.getPlan.mockImplementation(async () => res(plan()));
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("button", { name: /Viaje: .*15 %/ })).toBeTruthy();
  });

  it("apartar manda el importe en céntimos; si no cabe, sale la frase del servidor", async () => {
    const a = api();
    await pintarPlan(a);
    fireEvent.click(await screen.findByRole("button", { name: /Viaje: .*15 %/ }));
    fireEvent.change(await screen.findByLabelText("Importe a apartar o quitar en euros"), {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apartar" }));
    await waitFor(() => expect(a.saveToGoal).toHaveBeenCalledWith("g1", 2_000));
    a.saveToGoal.mockResolvedValueOnce({
      ok: false,
      error: { kind: "REJECTED", message: "Solo hay 850,00 € libres en la cuenta." },
    } as never);
    fireEvent.change(screen.getByLabelText("Importe a apartar o quitar en euros"), {
      target: { value: "9999" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apartar" }));
    expect(await screen.findByText(/Solo hay 850,00/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Importe a apartar o quitar en euros"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Quitar" }));
    expect(await screen.findByText("El importe tiene que ser mayor que 0")).toBeTruthy();
  });

  it("las cantidades rápidas (50, 100, 250) rellenan el importe", async () => {
    const a = api();
    await pintarPlan(a);
    fireEvent.click(await screen.findByRole("button", { name: /Viaje: .*15 %/ }));
    fireEvent.click(await screen.findByRole("button", { name: "100 €" }));
    expect(
      (screen.getByLabelText("Importe a apartar o quitar en euros") as HTMLInputElement).value,
    ).toBe("100");
    fireEvent.click(screen.getByRole("button", { name: "250 €" }));
    fireEvent.click(screen.getByRole("button", { name: "Apartar" }));
    await waitFor(() => expect(a.saveToGoal).toHaveBeenCalledWith("g1", 25_000));
    expect(screen.getByRole("button", { name: "50 €" })).toBeTruthy();
  });

  it("quitar manda el importe; borrar deja «Deshacer», que lo restaura", async () => {
    const a = api();
    await pintarPlan(a);
    fireEvent.click(await screen.findByRole("button", { name: /Viaje: .*15 %/ }));
    fireEvent.change(await screen.findByLabelText("Importe a apartar o quitar en euros"), {
      target: { value: "5,50" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Quitar" }));
    await waitFor(() => expect(a.releaseFromGoal).toHaveBeenCalledWith("g1", 550));
    fireEvent.click(screen.getByRole("button", { name: "Borrar objetivo" }));
    await waitFor(() => expect(a.deleteGoal).toHaveBeenCalledWith("g1"));
    fireEvent.click(await screen.findByRole("button", { name: "Deshacer" }));
    await waitFor(() => expect(a.restoreGoal).toHaveBeenCalledWith("g1"));
  });

  it("editar manda nombre, meta y fecha (vacía = quitarla) y valida antes", async () => {
    const a = api();
    await pintarPlan(a);
    fireEvent.click(await screen.findByRole("button", { name: /Viaje: .*15 %/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }));
    fireEvent.change(screen.getByLabelText("Nombre del objetivo"), { target: { value: " " } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    expect(await screen.findByText("Ponle un nombre al objetivo")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Nombre del objetivo"), { target: { value: "Japón" } });
    fireEvent.change(screen.getByLabelText("Meta del objetivo en euros"), {
      target: { value: "x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    expect(await screen.findByText("La meta tiene que ser mayor que 0")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Meta del objetivo en euros"), {
      target: { value: "900" },
    });
    fireEvent.change(screen.getByLabelText("Fecha del objetivo, año-mes-día"), {
      target: { value: "ayer" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    expect(await screen.findByText("La fecha va como 2027-07-15")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Fecha del objetivo, año-mes-día"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() =>
      expect(a.patchGoal).toHaveBeenCalledWith("g1", {
        name: "Japón",
        targetCents: 90_000,
        dueOn: null,
      }),
    );
  });

  it("nuevo objetivo: valida y manda nombre, meta y fecha", async () => {
    const a = api();
    await pintarPlan(a);
    fireEvent.click(await screen.findByRole("button", { name: "Nuevo objetivo" }));
    fireEvent.click(await screen.findByRole("button", { name: "Crear objetivo" }));
    expect(await screen.findByText("Ponle un nombre al objetivo")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Nombre del objetivo"), { target: { value: "Coche" } });
    fireEvent.click(screen.getByRole("button", { name: "Crear objetivo" }));
    expect(await screen.findByText("La meta tiene que ser mayor que 0")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Meta del objetivo en euros"), {
      target: { value: "2000" },
    });
    fireEvent.change(screen.getByLabelText("Fecha del objetivo, año-mes-día"), {
      target: { value: "mañana" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crear objetivo" }));
    expect(await screen.findByText("La fecha va como 2027-07-15")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Fecha del objetivo, año-mes-día"), {
      target: { value: "2027-07-15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crear objetivo" }));
    await waitFor(() =>
      expect(a.createGoal).toHaveBeenCalledWith({
        name: "Coche",
        targetCents: 200_000,
        dueOn: "2027-07-15",
      }),
    );
  });

  it("sin cuenta común: elegirla guarda sharedAccountId", async () => {
    const a = api({
      getPlan: vi.fn(async () =>
        res(
          plan({ shared: null, goals: [], candidates: [{ accountId: "ahorro", name: "Ahorro" }] }),
        ),
      ),
    });
    await pintarPlan(a);
    fireEvent.click(await screen.findByRole("button", { name: "Elegir mi cuenta común" }));
    fireEvent.click(await screen.findByRole("button", { name: "Ahorro" }));
    await waitFor(() =>
      expect(a.putAppSettings).toHaveBeenCalledWith({ sharedAccountId: "ahorro" }),
    );
  });
});
