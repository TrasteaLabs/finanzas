import { yearChart } from "@finanzas/panel";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native-svg", () => {
  const vacio = () => null;
  return { default: vacio, Svg: vacio, Line: vacio };
});

import { MESES_ANO } from "../home/fixtures";
import { etiquetaBarra, GraficaApilada } from "./GraficaApilada";

afterEach(cleanup);

/** El año de la gráfica con datos inventados: series de 12 céntimos y el primer mes con datos. */
const ano = (
  series: { categoryId: string | null; name: string; cents: number[] }[],
  firstMonth: string | null = "2026-09",
) =>
  yearChart({
    months: MESES_ANO,
    firstMonth,
    series: series.map((s) => ({ ...s, color: null })),
  });
const en = (i: number, v: number) => MESES_ANO.map((_, j) => (j === i ? v : 0));
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");

describe("la gráfica apilada del móvil (015)", () => {
  it("sin gasto ninguno: la frase y un paso, sin barras", () => {
    render(<GraficaApilada chart={ano([], null)} onMes={() => undefined} />);
    expect(screen.getByText(/Aún no hay gastos que enseñar/)).toBeTruthy();
    expect(screen.queryByTestId("grafica-anual")).toBeNull();
  });

  it("año incompleto: los meses antes del primero dicen «sin datos» y no se tocan", () => {
    const chart = ano([{ categoryId: "casa", name: "Casa", cents: en(11, 50000) }]);
    render(<GraficaApilada chart={chart} onMes={() => undefined} />);
    expect(screen.getByLabelText("diciembre de 2025: sin datos")).toBeTruthy();
    // Septiembre ya cuenta (es el primero): tocable aunque sea cero.
    expect(screen.getAllByRole("button", { name: /septiembre de 2026: 0/ })).toHaveLength(1);
    expect(screen.queryAllByRole("button", { name: /diciembre de 2025/ })).toHaveLength(0);
  });

  it("cada barra se lee con su mes, su total y sus tramos", () => {
    const chart = ano([
      { categoryId: "casa", name: "Casa", cents: en(11, 50000) },
      { categoryId: null, name: "Sin clasificar", cents: en(11, 4000) },
    ]);
    const nov = chart.months[11];
    expect(nov && plain(etiquetaBarra(nov))).toBe(
      "noviembre de 2026: 540 €: Casa 500 €, Sin clasificar 40 €. Toca para ver el desglose",
    );
  });

  it("arranca con el mes en curso elegido; tocar otro enseña su desglose y «Ver mes» lo abre", () => {
    const onMes = vi.fn();
    const chart = ano([
      { categoryId: "casa", name: "Casa", cents: [0, 0, 0, 0, 0, 0, 0, 0, 0, 30000, 20000, 50000] },
    ]);
    render(<GraficaApilada chart={chart} onMes={onMes} />);
    expect(plain(screen.getByTestId("desglose-mes").textContent)).toContain(
      "noviembre de 2026: 500 €",
    );
    fireEvent.click(screen.getByRole("button", { name: /septiembre de 2026/ }));
    expect(plain(screen.getByTestId("desglose-mes").textContent)).toContain(
      "septiembre de 2026: 300 €",
    );
    fireEvent.click(screen.getByRole("button", { name: "Ver el detalle de septiembre de 2026" }));
    expect(onMes).toHaveBeenCalledWith("2026-09");
  });

  it("el desglose va de mayor a menor, como la leyenda", () => {
    const chart = ano([
      { categoryId: "casa", name: "Casa", cents: en(11, 80000) },
      { categoryId: "comida", name: "Comida", cents: en(11, 9000) },
    ]);
    render(<GraficaApilada chart={chart} onMes={() => undefined} />);
    expect(plain(screen.getByTestId("desglose-mes").textContent)).toMatch(/Casa800 €Comida90 €/);
  });

  it("solo «Sin clasificar»: leyenda de una y el tramo en el desglose", () => {
    const chart = ano([{ categoryId: null, name: "Sin clasificar", cents: en(11, 4000) }]);
    render(<GraficaApilada chart={chart} onMes={() => undefined} />);
    expect(screen.getByLabelText("Categorías: Sin clasificar")).toBeTruthy();
    expect(plain(screen.getByTestId("desglose-mes").textContent)).toContain("Sin clasificar40 €");
  });

  it("con menos de 3 meses enteros no hay media; con 3, la media punteada con su cifra", () => {
    const pocos = ano([{ categoryId: "casa", name: "Casa", cents: en(11, 100) }], "2026-10");
    const { unmount } = render(<GraficaApilada chart={pocos} onMes={() => undefined} />);
    expect(screen.queryByTestId("media-anual")).toBeNull();
    unmount();
    const tres = ano(
      [
        {
          categoryId: "casa",
          name: "Casa",
          cents: [0, 0, 0, 0, 0, 0, 0, 0, 30000, 30000, 30000, 90000],
        },
      ],
      "2026-08",
    );
    render(<GraficaApilada chart={tres} onMes={() => undefined} />);
    expect(plain(screen.getByTestId("media-anual").textContent)).toBe("media 300 €");
  });

  it("un mes elegido sin gasto lo dice", () => {
    const chart = ano([{ categoryId: "casa", name: "Casa", cents: en(9, 30000) }]);
    render(<GraficaApilada chart={chart} onMes={() => undefined} />);
    expect(plain(screen.getByTestId("desglose-mes").textContent)).toContain("Sin gastos este mes.");
  });
});
