// @vitest-environment jsdom

import { MASKED_AMOUNT, setAmountsHidden } from "@finanzas/panel";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Cifra } from "./Cifra";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "offsetWidth");
  Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
});

/**
 * jsdom no maqueta: la cifra mide `natural` px con displayLarge (57) y proporcional con otro rol;
 * el hueco mide `hueco` px.
 */
function conHueco(natural: number, hueco: number) {
  const tam: Record<string, number> = { displayLarge: 57, displayMedium: 45, displaySmall: 36 };
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      if (!this.classList.contains("cifra")) return 0;
      const rol = Object.keys(tam).find((r) => this.classList.contains(r)) ?? "displayLarge";
      return (natural * (tam[rol] ?? 57)) / 57;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => hueco,
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: () => void) {}
      observe() {
        this.cb();
      }
      disconnect() {}
    },
  );
}

describe("Cifra", () => {
  it("«128.450,72 €» con los céntimos y el € al 50 %", () => {
    const { container } = render(<Cifra cents={12_845_072} />);
    const cifra = container.querySelector(".cifra .ver") as HTMLElement;
    expect(cifra.textContent).toBe("128.450,72 €");
    const dec = cifra.querySelector(".dec") as HTMLElement;
    const unit = cifra.querySelector(".unidad") as HTMLElement;
    expect(dec.textContent).toBe(",72");
    expect(unit.textContent).toBe(" €");
    expect(dec.style.fontSize).toBe("0.5em");
    expect(unit.style.fontSize).toBe("0.5em");
    expect((cifra.querySelector(".ent") as HTMLElement).style.fontSize).toBe("");
  });

  it("«−312,40 €» con el signo menos tipográfico", () => {
    const { container } = render(<Cifra cents={-31_240} />);
    expect(container.querySelector(".cifra .ver")?.textContent).toBe("−312,40 €");
    expect(container.querySelector(".ent")?.textContent).toBe("−312");
  });

  it("cero y céntimos sueltos", () => {
    const { container, rerender } = render(<Cifra cents={0} />);
    expect(container.querySelector(".cifra .ver")?.textContent).toBe("0,00 €");
    rerender(<Cifra cents={-5} />);
    expect(container.querySelector(".cifra .ver")?.textContent).toBe("−0,05 €");
  });

  it("se lee entera, de una vez, para el lector de pantalla", () => {
    const { container } = render(<Cifra cents={12_845_072} />);
    expect(container.querySelector(".cifra .sr-only")?.textContent).toBe("128.450,72 €");
    expect(container.querySelector(".cifra .ver")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("sin medidas (jsdom) se queda en displayLarge", () => {
    const { container } = render(<Cifra cents={12_845_072} />);
    expect(container.querySelector(".cifra")?.classList.contains("displayLarge")).toBe(true);
  });

  it("en un hueco estrecho baja a displayMedium", () => {
    conHueco(400, 340);
    const { container } = render(<Cifra cents={12_845_072} />);
    const c = container.querySelector(".cifra") as HTMLElement;
    expect(c.classList.contains("displayMedium")).toBe(true);
    expect(c.classList.contains("displayLarge")).toBe(false);
  });

  it("si aún no cabe, baja a displaySmall y ahí se queda", () => {
    conHueco(400, 200);
    const { container } = render(<Cifra cents={12_845_072} />);
    expect(container.querySelector(".cifra")?.classList.contains("displaySmall")).toBe(true);
  });

  it("si cabe, sigue en displayLarge", () => {
    conHueco(400, 500);
    const { container } = render(<Cifra cents={12_845_072} />);
    expect(container.querySelector(".cifra")?.classList.contains("displayLarge")).toBe(true);
  });

  it("nunca lleva un font-size propio, baje o no de rol", () => {
    conHueco(400, 340);
    const { container } = render(<Cifra cents={12_845_072} />);
    const c = container.querySelector(".cifra") as HTMLElement;
    expect(c.style.fontSize).toBe("");
    expect((c.querySelector(".ent") as HTMLElement).style.fontSize).toBe("");
  });
});

describe("modo privado (010)", () => {
  afterEach(() => setAmountsHidden(false));

  it("pinta la máscara entera, sin céntimos, y el lector dice «importe oculto»", () => {
    setAmountsHidden(true);
    const { container } = render(<Cifra cents={12_845_072} />);
    expect(container.querySelector(".ent")?.textContent).toBe(MASKED_AMOUNT);
    expect(container.querySelector(".dec")).toBeNull();
    expect(container.querySelector(".unidad")).toBeNull();
    expect(container.querySelector(".sr-only")?.textContent).toBe("importe oculto");
  });
});

describe("la cifra que viaja (016, D27)", () => {
  /** Fotogramas a mano: cada `paso(ms)` adelanta el reloj y pinta el siguiente. */
  function reloj() {
    let ahora = 0;
    let pendiente: FrameRequestCallback | null = null;
    vi.spyOn(performance, "now").mockImplementation(() => ahora);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      pendiente = cb;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {
      pendiente = null;
    });
    return (ms: number) => {
      ahora = ms;
      const cb = pendiente;
      pendiente = null;
      act(() => cb?.(ms));
    };
  }
  const ent = (c: HTMLElement) => c.querySelector(".ent")?.textContent;

  afterEach(() => vi.restoreAllMocks());

  it("cuenta por tiempo: a mitad ya va casi al final y a los 500 ms llega y avisa una vez", () => {
    const paso = reloj();
    const alAcabar = vi.fn();
    const { container } = render(<Cifra cents={200_000} desde={100_000} alAcabar={alAcabar} />);
    expect(ent(container)).toBe("1.000");
    paso(250);
    const mitad = Number(ent(container)?.replace(".", ""));
    expect(mitad).toBeGreaterThan(1900);
    expect(mitad).toBeLessThan(2000);
    expect(alAcabar).not.toHaveBeenCalled();
    paso(500);
    expect(ent(container)).toBe("2.000");
    expect(alAcabar).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".cifra")?.className).not.toContain("fundida");
  });

  it("con «quitar animaciones» no cuenta: entra con un fundido", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const alAcabar = vi.fn();
    const { container } = render(<Cifra cents={200_000} desde={100_000} alAcabar={alAcabar} />);
    expect(ent(container)).toBe("2.000");
    expect(container.querySelector(".cifra")?.className).toContain("fundida");
    expect(alAcabar).toHaveBeenCalledTimes(1);
  });

  it("si no ha cambiado, ni cuenta ni funde", () => {
    const { container } = render(<Cifra cents={200_000} desde={200_000} />);
    expect(container.querySelector(".cifra")?.className).not.toContain("fundida");
  });
});
