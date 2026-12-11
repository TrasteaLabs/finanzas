// @vitest-environment jsdom
/** Sin servidor en la web (019): qué se sirve de la caja, la banda y lo que escribe. */
import { crearCaja, huellaDe, SIN_CONEXION_ESCRIBIR } from "@finanzas/panel";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ApiRequestError, createApi } from "./api";
import { comprobarServidor, conexion } from "./conexion";
import { BandaSinConexion, Pildora } from "./cristal";

const Num = z.object({ n: z.number() });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

let respond: () => Promise<Response>;
let escrito: (string | null)[];

function api(token = "t1") {
  const caja = crearCaja({
    owner: huellaDe("http://localhost", token),
    persistir: (t) => escrito.push(t),
  });
  return createApi(
    () => token,
    () => {},
    { caja: async () => caja },
  );
}

beforeEach(() => {
  escrito = [];
  conexion.reiniciar();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => respond()),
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

    respond = async () => json({ status: "ok" });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
      await comprobarServidor();
    });
    expect(screen.queryByTestId("sin-conexion")).toBeNull();
  });

  it("un 503 de lo que está delante sirve lo guardado; un 401 o un 500, no", async () => {
    const a = api();
    respond = async () => json({ n: 2 });
    await a.get("/api/panel", Num);

    respond = async () => json({ error: "caído" }, 503);
    expect(await a.get("/api/panel", Num)).toEqual({ n: 2 });

    conexion.reiniciar();
    respond = async () => json({ error: "roto" }, 500);
    await expect(a.get("/api/panel", Num)).rejects.toThrow("roto");
    expect(conexion.get().offline).toBe(false);
  });

  it("sin nada guardado falla, y escribir sin servidor dice por qué", async () => {
    const a = api();
    respond = caido;
    await expect(a.get("/api/otra", Num)).rejects.toBeInstanceOf(ApiRequestError);
    expect(conexion.get()).toEqual({ offline: true, desde: null });
    await expect(a.send("POST", "/api/goals", Num, {})).rejects.toThrow(SIN_CONEXION_ESCRIBIR);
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
