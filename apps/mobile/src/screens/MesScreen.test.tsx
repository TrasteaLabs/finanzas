import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-blur", () => ({ BlurView: () => null, BlurTargetView: () => null }));
vi.mock("@expo/ui/jetpack-compose", () => ({
  Host: ({ children }: { children?: unknown }) => children ?? null,
  RNHostView: ({ children }: { children?: unknown }) => children ?? null,
  ModalBottomSheet: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("expo-haptics", () => ({ selectionAsync: () => Promise.resolve() }));
vi.mock("react-native-svg", () => {
  const vacio = () => null;
  return { default: vacio, Svg: vacio, Path: vacio, Line: vacio, Circle: vacio };
});

import { detalleMes, gasto } from "../home/fixtures";
import type { Result } from "../http";
import { type DetalleMesApi, MesScreen, useMes } from "./MesScreen";

/** El detalle del mes en el móvil (015). Datos inventados. */
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");
const ok = <T,>(data: T): Result<T> => ({ ok: true, data });

function api(respuestas: Record<string, unknown> = {}) {
  const getMonth = vi.fn(async (month?: string) => {
    const m = month ?? "2026-11";
    const r = respuestas[m];
    if (r instanceof Error)
      return { ok: false as const, error: { kind: "REJECTED" as const, message: r.message } };
    return ok((r ?? detalleMes({ month: m })) as never);
  });
  return { getMonth } as DetalleMesApi & { getMonth: typeof getMonth };
}

beforeEach(() => {
  Object.assign(AccessibilityInfo, { isReduceTransparencyEnabled: () => Promise.resolve(false) });
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
});
afterEach(cleanup);

describe("el detalle del mes (015)", () => {
  it("la cifra con lo normal y lo que entró, y las categorías de mayor a menor", async () => {
    render(<MesScreen api={api()} mes="2026-11" onBack={() => undefined} />);
    expect(plain((await screen.findByTestId("mes-total")).textContent)).toBe("500,00 €");
    const cifra = plain(screen.getByTestId("mes-cifra").textContent);
    expect(cifra).toContain("del 1 al 30 nov");
    expect(cifra).toContain("Lo normal en un mes entero: 450 €");
    expect(cifra).toContain("Entraron 2.000 €");
    expect(screen.getAllByTestId("mes-categoria").map((c) => plain(c.textContent))).toEqual([
      "Comida300,00 €",
      "Sin categoría200,00 €",
    ]);
    expect(screen.getByLabelText("Comida: 300,00 €, 100 € más que lo normal")).toBeTruthy();
  });

  it("tocar una categoría la despliega con detalles, comercios y movimientos (con lo devuelto)", async () => {
    render(
      <MesScreen
        api={api()}
        mes="2026-11"
        cuenta={() => "Cuenta inventada"}
        onBack={() => undefined}
      />,
    );
    fireEvent.click(await screen.findByLabelText(/^Comida:/));
    const abierta = plain(screen.getByTestId("mes-abierta-comida").textContent);
    expect(abierta).toContain("Supermercado200,00 €");
    expect(abierta).toContain("SUPER INVENTADO · 2 veces");
    expect(abierta).toContain("CENA INVENTADA8 nov · Cuenta inventada");
    expect(abierta).toContain("40,00 € − 30,00 € devueltos");
    // Otra vez la cierra.
    fireEvent.click(screen.getByLabelText(/^Comida:/));
    expect(screen.queryByTestId("mes-abierta-comida")).toBeNull();
  });

  it("los 12 meses debajo (024): tocar otro mes pasa a él", async () => {
    const { year } = gasto();
    const a = api({
      "2026-11": detalleMes({ year }),
      "2026-10": detalleMes({ month: "2026-10", year }),
    });
    render(<MesScreen api={a} mes="2026-11" onBack={() => undefined} />);
    await screen.findByTestId("grafica-anual");
    fireEvent.click(screen.getByRole("button", { name: /^octubre de 2026/ }));
    await waitFor(() => expect(a.getMonth).toHaveBeenLastCalledWith("2026-10"));
    expect(await screen.findByText("Gasto de octubre")).toBeTruthy();
    expect(screen.getByTestId("grafica-anual")).toBeTruthy();
  });

  it("una categoría desmedida sale cortada para que las demás se lean (024)", async () => {
    const [comida, sin] = detalleMes().categories;
    const categories = [
      { ...comida, totalCents: 90000 },
      { ...sin, totalCents: 20000 },
    ];
    const a = api({ "2026-11": detalleMes({ categories }) });
    render(<MesScreen api={a} mes="2026-11" onBack={() => undefined} />);
    await screen.findAllByTestId("mes-categoria");
    expect(screen.getAllByTestId("barra-cortada")).toHaveLength(1);
  });

  it("023: «Entraron», cada categoría y cada detalle llevan a sus movimientos", async () => {
    const onMovimientos = vi.fn();
    render(
      <MesScreen
        api={api()}
        mes="2026-11"
        onBack={() => undefined}
        onMovimientos={onMovimientos}
      />,
    );
    fireEvent.click(await screen.findByRole("link", { name: /^Entraron/ }));
    fireEvent.click(screen.getByLabelText(/^Comida:/));
    fireEvent.click(screen.getByRole("button", { name: "Ver en Movimientos: Comida" }));
    fireEvent.click(screen.getByRole("link", { name: /^Supermercado/ }));
    const dias = "#/movimientos?desde=2026-11-01&hasta=2026-11-30";
    expect(onMovimientos.mock.calls.map(([href]) => href)).toEqual([
      `${dias}&tipo=ingresos`,
      `${dias}&categoria=comida&tipo=gastos`,
      `${dias}&categoria=supermercado&tipo=gastos`,
    ]);
  });

  it("cambiar de mes: anterior hasta el primero (que apaga «‹») y el último apaga «›»", async () => {
    const a = api();
    render(<MesScreen api={a} mes="2026-11" onBack={() => undefined} />);
    await screen.findByTestId("mes-total");
    const siguiente = screen.getByLabelText("Mes siguiente");
    expect(siguiente.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByLabelText("Mes anterior"));
    await waitFor(() => expect(a.getMonth).toHaveBeenLastCalledWith("2026-10"));
    await screen.findByText("Octubre 2026");
    fireEvent.click(screen.getByLabelText("Mes anterior"));
    await waitFor(() => expect(a.getMonth).toHaveBeenLastCalledWith("2026-09"));
    await waitFor(() =>
      expect(screen.getByLabelText("Mes anterior").getAttribute("aria-disabled")).toBe("true"),
    );
  });

  it("un mes vacío lo dice con una frase", async () => {
    const a = api({ "2026-11": detalleMes({ totalCents: 0, normalCents: null, categories: [] }) });
    render(<MesScreen api={a} mes="2026-11" onBack={() => undefined} />);
    expect(await screen.findByText("No hay gastos en este mes.")).toBeTruthy();
  });

  it("un error dice la causa y «Reintentar» vuelve a pedir", async () => {
    const a = api({ "2026-11": new Error("Se cayó la base.") });
    render(<MesScreen api={a} mes="2026-11" onBack={() => undefined} />);
    expect(await screen.findByText(/Se cayó la base\./)).toBeTruthy();
    fireEvent.click(screen.getByText("Reintentar"));
    await waitFor(() => expect(a.getMonth).toHaveBeenCalledTimes(2));
  });

  it("«Volver a Inicio» vuelve", async () => {
    const onBack = vi.fn();
    render(<MesScreen api={api()} mes="2026-11" onBack={onBack} />);
    await screen.findByTestId("mes-total");
    fireEvent.click(screen.getByText("Volver a Inicio"));
    expect(onBack).toHaveBeenCalled();
  });
});

/** Pinta lo que da `useMes` y deja fuera su `recargar`. */
const fuera: { recargar: () => void } = { recargar: () => undefined };
function Prueba({ api: a }: { api: DetalleMesApi }) {
  const m = useMes(a, "2026-11");
  fuera.recargar = m.recargar;
  return <>{m.datos ? `total ${m.datos.totalCents}` : "nada"}</>;
}

describe("useMes: volver a pedir no pasa por «cargando»", () => {
  it("al recargar se siguen viendo los datos de antes hasta que llegan los nuevos", async () => {
    let suelta: (r: Result<never>) => void = () => undefined;
    let veces = 0;
    const a = {
      getMonth: vi.fn(
        () =>
          new Promise<Result<never>>((res) => {
            veces++;
            if (veces === 1) res(ok(detalleMes() as never));
            else suelta = res;
          }),
      ),
    } as unknown as DetalleMesApi;
    const { container } = render(<Prueba api={a} />);
    await waitFor(() => expect(container.textContent).toBe("total 50000"));
    act(() => fuera.recargar());
    expect(container.textContent).toBe("total 50000");
    await act(async () => suelta(ok(detalleMes({ totalCents: 40000 }) as never)));
    expect(container.textContent).toBe("total 40000");
  });

  it("si volver a pedir falla, lo de antes se queda", async () => {
    let veces = 0;
    const a = {
      getMonth: vi.fn(async () =>
        ++veces === 1
          ? ok(detalleMes() as never)
          : { ok: false as const, error: { kind: "OFFLINE" as const, message: "sin red" } },
      ),
    } as unknown as DetalleMesApi;
    const { container } = render(<Prueba api={a} />);
    await waitFor(() => expect(container.textContent).toBe("total 50000"));
    await act(async () => fuera.recargar());
    await waitFor(() => expect(a.getMonth).toHaveBeenCalledTimes(2));
    expect(container.textContent).toBe("total 50000");
  });
});
