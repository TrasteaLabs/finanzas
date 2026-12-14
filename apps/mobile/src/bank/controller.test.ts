import { describe, expect, it, vi } from "vitest";
import { createBankClient } from "./client";
import { type AuthSession, createBankController } from "./controller";
import { connection, NOW, status } from "./fixtures";

type Route = () => Response | Promise<Response>;

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
    ...init,
  });

function setup(routes: Record<string, Route>, session: AuthSession = { type: "cancel" }) {
  const calls: string[] = [];
  const fakeFetch = (async (input: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${new URL(input).pathname}`;
    calls.push(key);
    const route = routes[key];
    if (!route) throw new Error(`ruta no prevista: ${key}`);
    return route();
  }) as unknown as typeof fetch;
  const saved: unknown[] = [];
  let cached: { status: ReturnType<typeof status>; fetchedAt: number } | null = null;
  const openAuth = vi.fn(async () => session);
  const controller = createBankController({
    api: createBankClient({ baseUrl: "https://pc.example.ts.net", token: "tok", fetch: fakeFetch }),
    openAuth,
    now: () => NOW,
    cache: {
      load: async () => cached,
      save: async (value) => {
        saved.push(value);
        cached = value;
      },
    },
  });
  return { controller, calls, saved, openAuth, setCache: (v: typeof cached) => (cached = v) };
}

const AUTH_URL = "https://auth.enablebanking.com/start?x=1";
const okRoutes: Record<string, Route> = {
  "GET /api/bank/status": () => json(status()),
  "POST /api/bank/bbva/authorize": () => json({ url: AUTH_URL }),
};

describe("estado", () => {
  it("carga el estado y guarda la copia local", async () => {
    const { controller, saved } = setup(okRoutes);
    await controller.load();
    const state = controller.getState();
    expect(state.phase).toBe("READY");
    expect(state.status?.connections[0]?.aspsp).toBe("bbva");
    expect(state.fetchedAt).toBe(NOW);
    expect(saved).toHaveLength(1);
  });

  it("sin red enseña el último estado conocido y no deja conectar", async () => {
    const { controller, setCache, openAuth, calls } = setup({
      "GET /api/bank/status": () => {
        throw new Error("sin red");
      },
    });
    setCache({ status: status(), fetchedAt: NOW - 3_600_000 });
    await controller.load();
    const state = controller.getState();
    expect(state.phase).toBe("OFFLINE");
    expect(state.status?.connections).toHaveLength(1);
    expect(state.fetchedAt).toBe(NOW - 3_600_000);

    await controller.connect("bbva");
    await controller.sync();
    expect(calls).toEqual(["GET /api/bank/status"]);
    expect(openAuth).not.toHaveBeenCalled();
  });

  it("un servidor sin Enable Banking configurado no deja conectar", async () => {
    const { controller, calls } = setup({
      "GET /api/bank/status": () => json(status([], { configured: false })),
    });
    await controller.load();
    await controller.connect("bbva");
    expect(calls).toEqual(["GET /api/bank/status"]);
  });
});

describe("conectar o renovar", () => {
  it("abre la URL del banco en Custom Tabs con la vuelta finanzas://banco y refresca al volver", async () => {
    const { controller, openAuth, calls } = setup(okRoutes, {
      type: "success",
      url: "finanzas://banco?ok=1",
    });
    await controller.load();
    await controller.connect("bbva");
    expect(openAuth).toHaveBeenCalledWith(AUTH_URL, "finanzas://banco");
    expect(controller.getState().message).toBe("Conectado.");
    expect(controller.getState().error).toBeNull();
    expect(calls.filter((c) => c === "GET /api/bank/status")).toHaveLength(2);
  });

  it("finanzas://banco?ok=0&motivo=… enseña el mensaje", async () => {
    const { controller } = setup(okRoutes, {
      type: "success",
      url: "finanzas://banco?ok=0&motivo=BANK_ERROR",
    });
    await controller.load();
    await controller.connect("bbva");
    expect(controller.getState().error).toContain("El banco no completó la autorización");
    expect(controller.getState().message).toBeNull();
  });

  it("409 → «Ya hay una autorización en marcha» y no abre nada", async () => {
    const { controller, openAuth } = setup({
      ...okRoutes,
      "POST /api/bank/bbva/authorize": () =>
        json({ error: "Ya hay una autorización en marcha desde las 09:15" }, { status: 409 }),
    });
    await controller.load();
    await controller.connect("bbva");
    expect(controller.getState().error).toBe("Ya hay una autorización en marcha desde las 09:15");
    expect(openAuth).not.toHaveBeenCalled();
    expect(controller.getState().busy).toBe(false);
  });

  it("un 409 con otro texto sigue diciendo «Ya hay una autorización en marcha»", async () => {
    const { controller } = setup({
      ...okRoutes,
      "POST /api/bank/bbva/authorize": () => json({ error: "Conflicto" }, { status: 409 }),
    });
    await controller.load();
    await controller.connect("bbva");
    expect(controller.getState().error).toContain("Ya hay una autorización en marcha");
  });

  it("cerrar la pestaña sin terminar avisa y deja pulsar «Actualizar»", async () => {
    const { controller } = setup(okRoutes, { type: "dismiss" });
    await controller.load();
    await controller.connect("bbva");
    expect(controller.getState().message).toContain("Cerraste el navegador");
    expect(controller.getState().busy).toBe(false);
  });

  it("si el navegador no se puede abrir, lo dice y desbloquea", async () => {
    const { controller, openAuth } = setup(okRoutes);
    openAuth.mockRejectedValueOnce(new Error("boom"));
    await controller.load();
    await controller.connect("bbva");
    expect(controller.getState().error).toBe("No se pudo abrir el navegador.");
    expect(controller.getState().busy).toBe(false);
  });
});

describe("sincronizar ahora", () => {
  const run = (patch: object = {}) => ({
    id: "r1",
    trigger: "MANUAL",
    startedAt: "2026-11-10T08:00:00.000Z",
    finishedAt: "2026-11-10T08:00:05.000Z",
    result: "OK",
    error: null,
    accounts: [
      {
        accountId: "acc-personal",
        newCount: 3,
        matchedCount: 10,
        ignoredCount: 0,
        error: null,
        balanceCheck: null,
      },
    ],
    ...patch,
  });

  it("cuenta los nuevos y refresca el estado", async () => {
    const { controller, calls } = setup({
      ...okRoutes,
      "POST /api/bank/sync": () => json({ run: run() }),
    });
    await controller.load();
    await controller.sync();
    expect(controller.getState().message).toBe("Sincronizado: 3 movimientos nuevos.");
    expect(calls).toContain("POST /api/bank/sync");
  });

  it("429 enseña la frase del servidor", async () => {
    const { controller } = setup({
      ...okRoutes,
      "POST /api/bank/sync": () =>
        json({ error: "Espera 10 minutos entre sincronizaciones" }, { status: 429 }),
    });
    await controller.load();
    await controller.sync();
    expect(controller.getState().error).toBe("Espera 10 minutos entre sincronizaciones");
  });

  it("una ejecución con error lo enseña como error", async () => {
    const { controller } = setup({
      ...okRoutes,
      "POST /api/bank/sync": () =>
        json({ run: run({ result: "ERROR", error: "La sesión caducó." }) }),
    });
    await controller.load();
    await controller.sync();
    expect(controller.getState().error).toBe("La sesión caducó.");
    expect(controller.getState().message).toBeNull();
  });
});

describe("conexión caducada", () => {
  it("se puede renovar igual", async () => {
    const { controller, openAuth } = setup(
      {
        ...okRoutes,
        "GET /api/bank/status": () => json(status([connection({ status: "EXPIRED" })])),
      },
      { type: "success", url: "finanzas://banco?ok=1" },
    );
    await controller.load();
    await controller.connect("bbva");
    expect(openAuth).toHaveBeenCalledTimes(1);
  });
});

describe("021: bancos de la lista y cuentas sin pareja", () => {
  it("conectar uno nuevo manda el banco, el país y de quién es, y abre su web", async () => {
    const { controller, openAuth } = setup(
      {
        ...okRoutes,
        "POST /api/bank/connect": () => json({ url: AUTH_URL }),
      },
      { type: "success", url: "finanzas://banco?ok=1" },
    );
    await controller.load();
    await controller.connectNew({ name: "Caja de Pruebas", country: "ES", label: "mía" });
    expect(openAuth).toHaveBeenCalledWith(AUTH_URL, "finanzas://banco");
    expect(controller.getState().message).toBe("Conectado.");
  });

  it("asociar llama a link con la cuenta y refresca; un 409 se enseña", async () => {
    let n = 0;
    const { controller, calls } = setup({
      ...okRoutes,
      "POST /api/bank/bbva/accounts/r2/link": () =>
        ++n === 1
          ? json({ ok: true })
          : json({ error: "«Ahorro» ya está asociada a otra cuenta de BBVA." }, { status: 409 }),
    });
    await controller.load();
    await controller.link("bbva", "r2", "ahorro");
    expect(controller.getState().message).toBe("Cuenta asociada.");
    expect(calls.filter((c) => c === "GET /api/bank/status")).toHaveLength(2);
    await controller.link("bbva", "r2", "ahorro");
    expect(controller.getState().error).toContain("ya está asociada");
  });

  it("sin red no asocia", async () => {
    const { controller, calls } = setup({
      "GET /api/bank/status": () => {
        throw new Error("sin red");
      },
    });
    await controller.load();
    await controller.link("bbva", "r2", "ahorro");
    await controller.connectNew({ name: "BBVA", country: "ES" });
    expect(calls).toEqual(["GET /api/bank/status"]);
  });
});
