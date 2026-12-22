import { act, cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { AppState, type AppStateStatus, type RefreshControlProps } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./cristal", () => ({
  useTema: () => ({ c: { ink: "#fff", primary: "#fff", primaryInk: "#000" } }),
}));

import { ToqueContext, useAlTocarSuPestana, useRefresco } from "./refresco";

const oyentes = new Set<(s: AppStateStatus) => void>();
beforeEach(() => {
  oyentes.clear();
  vi.spyOn(AppState, "addEventListener").mockImplementation(((
    _: string,
    f: (s: AppStateStatus) => void,
  ) => {
    oyentes.add(f);
    return { remove: () => oyentes.delete(f) };
  }) as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const estado = (s: AppStateStatus) => act(async () => oyentes.forEach((f) => void f(s)));

let control: ReactElement<RefreshControlProps>;
function Lista({ pedir }: { pedir: () => Promise<unknown> }) {
  control = useRefresco(pedir);
  return null;
}

describe("las cifras se ponen al día solas (023)", () => {
  it("al volver a la app se pide otra vez, con lo último que se le dio, y al quitarla deja de oír", async () => {
    const vieja = vi.fn(async () => undefined);
    const nueva = vi.fn(async () => undefined);
    const { rerender, unmount } = render(<Lista pedir={vieja} />);
    rerender(<Lista pedir={nueva} />);
    await estado("background");
    expect(nueva).not.toHaveBeenCalled();
    await estado("active");
    expect(nueva).toHaveBeenCalledTimes(1);
    expect(vieja).not.toHaveBeenCalled();
    unmount();
    expect(oyentes.size).toBe(0);
  });

  it("al tirar, gira hasta que contesta, también si falla", async () => {
    let fallar: (e: Error) => void = () => undefined;
    render(
      <Lista
        pedir={() =>
          new Promise((_, no) => {
            fallar = no;
          })
        }
      />,
    );
    expect(control.props.refreshing).toBe(false);
    act(() => control.props.onRefresh?.());
    expect(control.props.refreshing).toBe(true);
    await act(async () => fallar(new Error("sin red")));
    expect(control.props.refreshing).toBe(false);
  });
});

function Pantalla({ volver }: { volver: () => void }) {
  useAlTocarSuPestana(volver);
  return null;
}

describe("tocar la pestaña que ya se ve (023)", () => {
  it("avisa en cada toque, no al montarse", () => {
    const volver = vi.fn();
    const con = (toque: number) => (
      <ToqueContext.Provider value={toque}>
        <Pantalla volver={volver} />
      </ToqueContext.Provider>
    );
    const { rerender } = render(con(3));
    expect(volver).not.toHaveBeenCalled();
    rerender(con(4));
    expect(volver).toHaveBeenCalledTimes(1);
    rerender(con(4));
    expect(volver).toHaveBeenCalledTimes(1);
  });
});
