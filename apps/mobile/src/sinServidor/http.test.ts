/** Sin servidor en el móvil (019): lo guardado solo sin conexión, nunca con un 401 o un error suyo. */
import { SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCaller } from "../http";
import { type Almacen, cajaMovil, cambiarConexionCaja, usarAlmacen } from "./caja";
import { conexion } from "./conexion";

const Num = {
  safeParse: (d: unknown) =>
    typeof (d as { n?: unknown })?.n === "number"
      ? { success: true as const, data: d as { n: number } }
      : { success: false as const },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const BASE = "https://pc.example.ts.net";
const TOKEN = "token-de-prueba-0123456789abcdef0123456789";

let guardado: string | null = null;
const memoria: Almacen = {
  leer: async () => guardado,
  escribir: async (t) => {
    guardado = t;
  },
};

function caller(respond: () => Response | Promise<Response>, token = TOKEN) {
  const impl = (async () => respond()) as unknown as typeof fetch;
  return createCaller({ baseUrl: BASE, token, fetch: impl, caja: () => cajaMovil(BASE, token) });
}

const caido = () => Promise.reject(new TypeError("Network request failed"));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  guardado = null;
  usarAlmacen(memoria);
  conexion.reiniciar();
});

afterEach(() => {
  usarAlmacen(null);
  conexion.reiniciar();
  vi.useRealTimers();
});

async function guardar(n: number) {
  const r = await caller(() => json({ n }))("GET", "/api/panel", Num);
  expect(r).toEqual({ ok: true, data: { n } });
  await vi.advanceTimersByTimeAsync(600);
}

describe("caja del móvil", () => {
  it("sin red devuelve lo último guardado y pasa a «sin conexión» con su hora", async () => {
    await guardar(7);
    expect(guardado).toContain('"n":7');
    const r = await caller(caido)("GET", "/api/panel", Num);
    expect(r).toEqual({ ok: true, data: { n: 7 } });
    const estado = conexion.get();
    expect(estado.offline && estado.desde).toMatch(/^\d{4}-\d\d-\d\dT/);

    // Vuelve el servidor: en línea otra vez.
    await caller(() => json({ n: 8 }))("GET", "/api/panel", Num);
    expect(conexion.get().offline).toBe(false);
  });

  it("un 502, 503 o 504 de lo que está delante cuenta como sin conexión", async () => {
    await guardar(1);
    for (const status of [502, 503, 504]) {
      const r = await caller(() => new Response("Bad Gateway", { status }))(
        "GET",
        "/api/panel",
        Num,
      );
      expect(r.ok).toBe(true);
    }
  });

  it("un 502 del propio servidor (con su `{ error }`) es un error suyo, con su motivo", async () => {
    await guardar(1);
    const r = await caller(() => json({ error: "No se pudo contactar con el banco." }, 502))(
      "POST",
      "/api/bank/connect",
      Num,
      { body: {} },
    );
    expect(r.ok ? null : r.error.message).toBe("No se pudo contactar con el banco.");
    expect(conexion.get().offline).toBe(false);
  });

  it("con un 401 o un error del servidor no enseña lo guardado", async () => {
    await guardar(1);
    const r401 = await caller(() => json({ error: "no" }, 401))("GET", "/api/panel", Num);
    expect(r401.ok ? null : r401.error.kind).toBe("UNAUTHORIZED");
    const r500 = await caller(() => json({ error: "roto" }, 500))("GET", "/api/panel", Num);
    expect(r500.ok ? null : r500.error.message).toBe("roto");
    expect(conexion.get().offline).toBe(false);
  });

  it("sin nada guardado falla como siempre, y escribir sin servidor dice por qué", async () => {
    const r = await caller(caido)("GET", "/api/otra", Num);
    expect(r.ok ? null : r.error.kind).toBe("OFFLINE");
    expect(conexion.get()).toEqual({ offline: true, desde: null });
    const w = await caller(caido)("POST", "/api/goals", Num, { body: {} });
    expect(w.ok ? null : w.error.message).toBe(SIN_CONEXION_ESCRIBIR);
  });

  it("con otro token la caja empieza vacía y lo guardado se borra", async () => {
    const OTRO = "otro-token-0123456789abcdef0123456789ab";
    await guardar(5);
    await cambiarConexionCaja(BASE, OTRO);
    expect(guardado).toBeNull();
    const r = await caller(caido, OTRO)("GET", "/api/panel", Num);
    expect(r.ok).toBe(false);
  });

  it("lo que llega de la conexión de antes, tras cambiarla en Ajustes, no se guarda ni se enseña", async () => {
    await guardar(5);
    let llega: (r: Response) => void = () => {};
    const enCamino = caller(() => new Promise<Response>((r) => (llega = r)))(
      "GET",
      "/api/panel",
      Num,
    );
    await cambiarConexionCaja(BASE, "");
    llega(json({ n: 6 }));
    await enCamino;
    await vi.advanceTimersByTimeAsync(600);
    expect(guardado).toBeNull();
    expect((await caller(caido)("GET", "/api/panel", Num)).ok).toBe(false);
  });

  it("lo guardado no lleva el token", async () => {
    await guardar(3);
    expect(guardado).not.toContain(TOKEN);
  });

  it("sin caja (segundo plano) no guarda ni cambia la conexión", async () => {
    const impl = (async () => {
      throw new TypeError("x");
    }) as unknown as typeof fetch;
    const r = await createCaller({ baseUrl: BASE, token: TOKEN, fetch: impl })(
      "GET",
      "/api/panel",
      Num,
    );
    expect(r.ok).toBe(false);
    expect(conexion.get().offline).toBe(false);
    expect(guardado).toBeNull();
  });
});
