import { describe, expect, it } from "vitest";
import { SERIES, seriesColor } from "./index";

describe("colores de la gráfica anual", () => {
  it("cinco tonos por modo, «Otras» y «Sin clasificar» aparte", () => {
    expect(seriesColor(0, "light")).toBe("#2a78d6");
    expect(seriesColor(4, "dark")).toBe("#d55181");
    expect(seriesColor("OTHER", "light")).toBe(SERIES.light.other);
    expect(seriesColor("NONE", "dark")).toBe(SERIES.dark.none);
  });

  it("un slot fuera de la paleta cae en «Otras»", () => {
    expect(seriesColor(9, "light")).toBe(SERIES.light.other);
  });

  it("ni verde ni rojo puros entre las categorías", () => {
    for (const mode of ["light", "dark"] as const) {
      for (const c of SERIES[mode].slots) {
        const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16)) as [
          number,
          number,
          number,
        ];
        expect(g > r && g > b, `${c} es verde`).toBe(false);
        expect(r > 200 && g < 60 && b < 60, `${c} es rojo`).toBe(false);
      }
    }
  });
});
