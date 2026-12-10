import { MASKED_AMOUNT, setAmountsHidden } from "@finanzas/panel";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// En jsdom nadie mide: la vista que tiene `onLayout` dice que mide 320 dp de ancho al montarse.
vi.mock("react-native", async (original) => {
  const RN = await original<typeof import("react-native")>();
  const React = await import("react");
  type Props = React.ComponentProps<typeof RN.View>;
  const View = React.forwardRef<unknown, Props>((p, ref) => {
    const { onLayout } = p;
    React.useEffect(() => {
      onLayout?.({
        nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 150 } },
      } as Parameters<NonNullable<Props["onLayout"]>>[0]);
    }, [onLayout]);
    return React.createElement(RN.View, { ...p, ref } as Props);
  });
  return { ...RN, View };
});

// Las piezas de react-native-svg, como elementos que se pueden buscar (la línea de la media).
vi.mock("react-native-svg", async () => {
  const React = await import("react");
  const pieza =
    (tag: string) =>
    ({ children, ...p }: { children?: ReactNode } & Record<string, unknown>) =>
      React.createElement(
        "i",
        { "data-svg": tag, "data-dash": p.strokeDasharray as string | undefined },
        children,
      );
  return {
    default: pieza("svg"),
    Svg: pieza("svg"),
    Path: pieza("path"),
    Circle: pieza("circle"),
    Line: pieza("line"),
    Defs: pieza("defs"),
    LinearGradient: pieza("grad"),
    Stop: pieza("stop"),
  };
});
vi.mock("expo-blur", () => ({ BlurView: () => null, BlurTargetView: () => null }));

import { GraficaLinea, type PuntoGrafica, trazado } from "./GraficaLinea";

const NNBSP = String.fromCharCode(0x202f);

afterEach(() => {
  cleanup();
  setAmountsHidden(false);
});

const CUATRO: PuntoGrafica[] = [
  { date: "2026-08-31", cents: 1_640_000, label: "Cierre del 31 ago" },
  { date: "2026-09-30", cents: 1_712_050, label: "Cierre del 30 sep" },
  { date: "2026-10-31", cents: 1_765_335, label: "Cierre del 31 oct" },
  { date: "2026-11-07", cents: 1_688_535, label: "Hoy, 7 nov" },
];

async function pinta(puntos: readonly PuntoGrafica[]) {
  const r = render(<GraficaLinea puntos={puntos} etiqueta="Saldo en 12 meses" alto={150} />);
  await act(async () => {
    await new Promise((ok) => setTimeout(ok, 0));
  });
  return r;
}

describe("GraficaLinea del móvil: referencia discreta (012)", () => {
  it("se mide y pinta la serie", async () => {
    const { container } = await pinta(CUATRO);
    expect(container.querySelector('[data-svg="path"]')).not.toBeNull();
  });

  it("con 3 puntos o más: la media con su cifra, el máximo y el mínimo", async () => {
    const { container } = await pinta(CUATRO);
    expect(container.querySelector('[data-svg="line"][data-dash]')).not.toBeNull();
    expect(screen.getByTestId("media-texto").textContent).toBe(`media 17.015${NNBSP}€`);
    expect(screen.getByTestId("maximo").textContent).toBe(`17.653${NNBSP}€`);
    expect(screen.getByTestId("minimo").textContent).toBe(`16.400${NNBSP}€`);
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/Media 17\.015/);
  });

  it.each([0, 1, 2])("con %i puntos, sin referencia", async (n) => {
    const { container } = await pinta(CUATRO.slice(0, n));
    expect(container.querySelector('[data-svg="line"][data-dash]')).toBeNull();
    expect(screen.queryByTestId("media-texto")).toBeNull();
    expect(screen.queryByTestId("maximo")).toBeNull();
  });

  it("todos iguales: solo la media", async () => {
    await pinta(CUATRO.map((p) => ({ ...p, cents: 500_000 })));
    expect(screen.getByTestId("media-texto").textContent).toBe(`media 5.000${NNBSP}€`);
    expect(screen.queryByTestId("maximo")).toBeNull();
    expect(screen.queryByTestId("minimo")).toBeNull();
  });

  it("modo privado: las cifras nuevas, tapadas", async () => {
    setAmountsHidden(true);
    await pinta(CUATRO);
    expect(screen.getByTestId("media-texto").textContent).toBe(`media ${MASKED_AMOUNT}`);
    expect(screen.getByTestId("maximo").textContent).toBe(MASKED_AMOUNT);
  });

  it("los rótulos caben: el máximo y el mínimo dejan 16 dp dentro del lienzo", () => {
    const { xy } = trazado(CUATRO, 320, 150);
    const ys = xy.map(([, y]) => y);
    expect(Math.min(...ys) - 16 - 4).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys) + 4 + 16).toBeLessThanOrEqual(150);
  });

  it("máximo a la izquierda y cerca de la media: la cifra de la media se pasa a la derecha", async () => {
    const plano = [100, 99, 99, 99, 99, 99, 60].map((e, i) => ({
      date: `2026-0${i + 1}-28`,
      cents: e * 100_00,
      label: `p${i}`,
    }));
    await pinta(plano);
    const estilo = (el: HTMLElement) => window.getComputedStyle(el);
    expect(estilo(screen.getByTestId("media-texto")).right).toBe("10px");
    cleanup();
    await pinta(CUATRO);
    expect(estilo(screen.getByTestId("media-texto")).left).toBe("10px");
  });
});
