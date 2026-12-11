// @vitest-environment jsdom
/** Sin servidor en la web (019): qué se sirve de la caja, la banda y lo que escribe. */
import { crearCaja, huellaDe, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiRequestError, createApi, LECTURA_MAX_MS } from "./api";
import { conexion } from "./conexion";
import { Aviso, BandaSinConexion, Pildora } from "./cristal";

const Num = z.object({ n: z.number() });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let respond: (init?: RequestInit) => Promise<Response>;
let escrito: (string | null)[];

function api(token: () => string | null = () => "t1") {
  const caja = crearCaja({
    owner: huellaDe("http://localhost", "t1"),
    persistir: (t) => escrito.push(t ? t() : null),
  });
  return createApi(token, () => {}, { caja: async () => caja });
}

beforeEach(() => {
  escrito = [];
  conexion.reiniciar();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => respond(init)),
  );
});

afterEach(() => {
  conexion.reiniciar();
  vi.unstubAllGlobals();
});

const caido = () => Promise.reject(new TypeError("Failed to fetch"));

describe("la caja de la web", () => {
  it("sin conexión sirve lo último y la banda dice de cuándo; al volver se va", async () => {
    const a = api();
    respond = async () => json({ n: 1 });
    expect(await a.get("/api/panel", Num)).toEqual({ n: 1 });
    await Promise.resolve();

    respond = caido;
    expect(await a.get("/api/panel", Num)).toEqual({ n: 1 });
    expect(conexion.get().offline).toBe(true);

    render(<BandaSinConexion now={() => new Date()} />);
    expect(screen.getByTestId("sin-conexion").textContent).toMatch(
      /^Sin conexión con el servidor\. Datos de hoy, \d\d:\d\d$/,
    );

    // «Reintentar» pregunta él solo a `/health`; al contestar, la banda se va.
    respond = async () => json({ status: "ok" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByTestId("sin-conexion")).toBeNull();
  });

  it("un 503 de lo que está delante sirve lo guardado; un 401, un 500 o un 502 del servidor, no", async () => {
    const a = api();
    respond = async () => json({ n: 2 });
    await a.get("/api/panel", Num);

    respond = async () => new Response("Service Unavailable", { status: 503 });
    expect(await a.get("/api/panel", Num)).toEqual({ n: 2 });

    conexion.reiniciar();
    respond = async () => json({ error: "roto" }, 500);
    await expect(a.get("/api/panel", Num)).rejects.toThrow("roto");
    respond = async () => json({ error: "no" }, 401);
    await expect(a.get("/api/panel", Num)).rejects.toThrow("El token no es válido.");
    // El 502 del propio servidor (falló el banco) trae su motivo: se dice ese, sin banda.
    respond = async () => json({ error: "No se pudo contactar con el banco." }, 502);
    await expect(a.send("POST", "/api/bank/connect", Num, {})).rejects.toThrow(
      "No se pudo contactar con el banco.",
    );
    expect(conexion.get().offline).toBe(false);
  });

  it("una lectura que no contesta se corta y enseña lo guardado", async () => {
    const a = api();
    respond = async () => json({ n: 4 });
    await a.get("/api/panel", Num);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // El PC dormido: la conexión se queda colgada hasta que se corta.
      respond = (init) =>
        new Promise((_, reject) =>
          init?.signal?.addEventListener("abort", () => reject(new DOMException("", "AbortError"))),
        );
      const lectura = a.get("/api/panel", Num);
      await vi.advanceTimersByTimeAsync(LECTURA_MAX_MS);
      expect(await lectura).toEqual({ n: 4 });
      expect(conexion.get().offline).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lo que llega tras «Salir» no se guarda", async () => {
    let token: string | null = "t1";
    const a = api(() => token);
    let llega: (r: Response) => void = () => {};
    respond = () => new Promise((r) => (llega = r));
    const lectura = a.get("/api/panel", Num);
    token = null;
    llega(json({ n: 9 }));
    await lectura;
    await new Promise((r) => setTimeout(r, 0));
    expect(escrito).toEqual([]);
  });

  it("sin nada guardado falla, y escribir sin servidor dice por qué", async () => {
    const a = api();
    respond = caido;
    await expect(a.get("/api/otra", Num)).rejects.toBeInstanceOf(ApiRequestError);
    expect(conexion.get()).toEqual({ offline: true, desde: null });
    await expect(a.send("POST", "/api/goals", Num, {})).rejects.toThrow(SIN_CONEXION_ESCRIBIR);
  });

  it("el «Deshacer» de un aviso también se apaga sin servidor", () => {
    render(
      <Aviso texto="Hecho." onClose={() => {}} accion={{ label: "Deshacer", onClick: () => {} }} />,
    );
    const b = screen.getByRole("button", { name: "Deshacer" }) as HTMLButtonElement;
    act(() => conexion.sinConexion(null));
    expect(b.disabled).toBe(true);
    expect(b.title).toBe(SIN_CONEXION_ESCRIBIR);
  });

  it("lo que escribe se apaga sin servidor y dice por qué", () => {
    render(
      <Pildora escribe onClick={() => {}}>
        Guardar
      </Pildora>,
    );
    const b = screen.getByRole("button", { name: "Guardar" }) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    act(() => conexion.sinConexion(null));
    expect(b.disabled).toBe(true);
    expect(b.title).toBe(SIN_CONEXION_ESCRIBIR);
    act(() => conexion.enLinea());
    expect(b.disabled).toBe(false);
  });
});
