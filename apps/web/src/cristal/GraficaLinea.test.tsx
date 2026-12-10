// @vitest-environment jsdom
import { MASKED_AMOUNT, setAmountsHidden } from "@finanzas/panel";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { GraficaLinea, type PuntoGrafica } from "./GraficaLinea";

const NNBSP = String.fromCharCode(0x202f);

afterEach(cleanup);

/** Una cuenta con solo 4 meses de historia: el último punto es hoy (7 nov), no un cierre. */
const CUATRO: PuntoGrafica[] = [
  { date: "2026-08-31", cents: 1_640_000, label: "Cierre del 31 ago" },
  { date: "2026-09-30", cents: 1_712_050, label: "Cierre del 30 sep" },
  { date: "2026-10-31", cents: 1_765_335, label: "Cierre del 31 oct" },
  { date: "2026-11-07", cents: 1_688_535, label: "Hoy, 7 nov" },
];

/** Los vértices de la línea: «M x y L x y …». */
function vertices(container: HTMLElement): [number, number][] {
  const d = container.querySelector("path.linea")?.getAttribute("d") ?? "";
  return [...d.matchAll(/[ML]\s*([\d.-]+)[\s,]+([\d.-]+)/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);
}

describe("GraficaLinea", () => {
  it("con 4 meses dibuja 4 puntos, sin rellenar con ceros los meses que faltan", () => {
    const { container } = render(<GraficaLinea puntos={CUATRO} etiqueta="Saldo en 12 meses" />);
    const v = vertices(container);
    expect(v).toHaveLength(4);
    // El eje va del menor al mayor valor: ningún punto se pega al suelo como si fuera un 0, salvo
    // el menor, que queda abajo del todo.
    const ys = v.map(([, y]) => y);
    const bottom = Math.max(...ys);
    expect(ys.filter((y) => y === bottom)).toHaveLength(1);
    expect(ys[0]).toBe(bottom);
    expect(container.querySelectorAll("[data-mes]")).toHaveLength(4);
  });

  it("el último punto es el punto de hoy, en canela", () => {
    const { container } = render(<GraficaLinea puntos={CUATRO} etiqueta="Saldo en 12 meses" />);
    const hoy = container.querySelector("circle.hoy");
    const last = vertices(container).at(-1);
    expect(hoy).not.toBeNull();
    expect(Number(hoy?.getAttribute("cx"))).toBe(last?.[0]);
    expect(Number(hoy?.getAttribute("cy"))).toBe(last?.[1]);
  });

  it("se lee como imagen con su etiqueta y, con el ratón, enseña el cierre del mes", () => {
    const { container } = render(<GraficaLinea puntos={CUATRO} etiqueta="Saldo en 12 meses" />);
    expect(screen.getByRole("img", { name: /Saldo en 12 meses/ })).toBeTruthy();
    const svg = container.querySelector("svg") as SVGSVGElement;
    svg.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 600, height: 180, right: 600, bottom: 180 }) as DOMRect;
    fireEvent.pointerMove(svg, { clientX: 400, clientY: 50 });
    expect(screen.getByTestId("tip").textContent).toBe(`Cierre del 31 oct17.653,35${NNBSP}€`);
    fireEvent.pointerLeave(svg);
    expect(container.querySelector(".grafica.activa")).toBeNull();
  });

  it("con un solo punto no se rompe: un punto de hoy y ninguna línea", () => {
    const one = CUATRO.slice(-1);
    const { container } = render(<GraficaLinea puntos={one} etiqueta="Saldo" />);
    expect(vertices(container)).toHaveLength(1);
    expect(container.querySelector("circle.hoy")).not.toBeNull();
  });
});

describe("GraficaLinea: referencia discreta (012)", () => {
  it("con 3 puntos o más: media con su cifra, y el máximo y el mínimo rotulados", () => {
    const { container } = render(<GraficaLinea puntos={CUATRO} etiqueta="Saldo en 12 meses" />);
    expect(container.querySelector("line.media")).not.toBeNull();
    expect(screen.getByTestId("media-texto").textContent).toBe(`media 17.015${NNBSP}€`);
    expect(screen.getByTestId("maximo").textContent).toBe(`17.653${NNBSP}€`);
    expect(screen.getByTestId("minimo").textContent).toBe(`16.400${NNBSP}€`);
    // El lector oye la media en el resumen; los rótulos sueltos no se leen dos veces.
    expect(screen.getByRole("img").getAttribute("aria-label")).toMatch(/media 17\.015/);
    expect(container.querySelector(".rotulos")?.getAttribute("aria-hidden")).toBe("true");
    // La línea de la media va entre el mínimo y el máximo (más abajo en pantalla = mayor y).
    const ys = vertices(container).map(([, y]) => y);
    const yMedia = Number(container.querySelector("line.media")?.getAttribute("y1"));
    expect(yMedia).toBeGreaterThan(Math.min(...ys));
    expect(yMedia).toBeLessThan(Math.max(...ys));
  });

  it.each([0, 1, 2])("con %i puntos no hay referencia", (n) => {
    const { container } = render(
      <GraficaLinea puntos={CUATRO.slice(0, n)} etiqueta="Saldo en 12 meses" />,
    );
    expect(container.querySelector("line.media")).toBeNull();
    expect(screen.queryByTestId("media-texto")).toBeNull();
    expect(screen.queryByTestId("maximo")).toBeNull();
    expect(screen.queryByTestId("minimo")).toBeNull();
  });

  it("con todos los puntos iguales, solo la media", () => {
    const iguales = CUATRO.map((p) => ({ ...p, cents: 500_000 }));
    render(<GraficaLinea puntos={iguales} etiqueta="Saldo" />);
    expect(screen.getByTestId("media-texto").textContent).toBe(`media 5.000${NNBSP}€`);
    expect(screen.queryByTestId("maximo")).toBeNull();
    expect(screen.queryByTestId("minimo")).toBeNull();
  });

  it("con el modo privado, las cifras nuevas van tapadas", () => {
    setAmountsHidden(true);
    render(<GraficaLinea puntos={CUATRO} etiqueta="Saldo en 12 meses" />);
    expect(screen.getByTestId("media-texto").textContent).toBe(`media ${MASKED_AMOUNT}`);
    expect(screen.getByTestId("maximo").textContent).toBe(MASKED_AMOUNT);
    expect(screen.getByTestId("minimo").textContent).toBe(MASKED_AMOUNT);
  });

  it("si el máximo está a la izquierda y cerca de la media, la cifra de la media va a la derecha", () => {
    // Saldo plano y una caída al final: la media queda pegada al máximo, que es el primer punto.
    const plano: PuntoGrafica[] = [100, 99, 99, 99, 99, 99, 60].map((e, i) => ({
      date: `2026-0${i + 1}-28`,
      cents: e * 100_00,
      label: `p${i}`,
    }));
    const { container, unmount } = render(<GraficaLinea puntos={plano} etiqueta="Saldo" />);
    expect(screen.getByTestId("media-texto").dataset.lado).toBe("derecha");
    unmount();
    render(<GraficaLinea puntos={CUATRO} etiqueta="Saldo" />);
    expect(screen.getByTestId("media-texto").dataset.lado).toBe("izquierda");
    expect(container).toBeTruthy();
  });

  it("la etiqueta al pasar se coloca sobre el alto del SVG, sin contar la fila de meses", () => {
    const { container } = render(<GraficaLinea puntos={CUATRO} etiqueta="Saldo" />);
    const svg = container.querySelector("svg") as SVGSVGElement;
    fireEvent.pointerDown(svg, { clientX: 0 });
    expect(screen.getByTestId("tip").style.top).toContain("(100% - 20px)");
  });
});
