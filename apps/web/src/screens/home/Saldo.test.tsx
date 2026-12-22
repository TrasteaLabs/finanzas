// @vitest-environment jsdom
import { explainBalance, type ReadyView } from "@finanzas/panel";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Saldo as Hero } from "./Saldo";

// La cifra viaja con requestAnimationFrame: aquí los fotogramas se dan a mano.
let fotogramas: FrameRequestCallback[] = [];
beforeEach(() => {
  fotogramas = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    fotogramas.push(cb);
    return fotogramas.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const view = {
  balanceCents: 1_765_300,
  balanceLine: ["768 € menos que el 31 oct"],
  balanceSpoken: "Saldo total: 17.653 €, 768 € menos que el 31 oct",
  history: [],
  historyLabel: "Saldo",
} as unknown as ReadyView;

const explica = explainBalance({
  today: "2026-11-07",
  balance: {
    totalCents: 1_765_300,
    previousCloseCents: null,
    previousCloseDate: null,
    excludesInvestments: true,
    investmentsPriceDate: null,
  },
  accounts: [
    {
      accountId: "banco",
      name: "Banco de prueba",
      balanceCents: 1_765_300,
      source: "BANK",
      updatedAt: null,
      inTotalCents: 1_765_300,
    },
  ],
});

const anuncio = () => screen.getByTestId("anuncio-saldo");

describe("Hero: la cifra se anuncia una vez (012)", () => {
  it("mientras viaja, la región viva está vacía; al llegar, la frase final con referencia", () => {
    let ahora = 0;
    vi.spyOn(performance, "now").mockImplementation(() => ahora);
    localStorage.setItem("finanzas.saldoVisto", "1700000");
    render(<Hero view={view} explica={explica} />);
    expect(anuncio().getAttribute("aria-live")).toBe("polite");
    expect(anuncio().textContent).toBe("");
    const mira = new MutationObserver(() => undefined);
    mira.observe(anuncio(), { childList: true, characterData: true, subtree: true });
    // 500 ms (D27): ningún paso intermedio llega a la región.
    for (let t = 16; t < 500; t += 16) {
      ahora = t;
      act(() => fotogramas.shift()?.(t));
    }
    expect(anuncio().textContent).toBe("");
    ahora = 500;
    act(() => fotogramas.shift()?.(500));
    expect(anuncio().textContent).toBe("Saldo total: 17.653 €, 768 € menos que el 31 oct");
    expect(fotogramas).toHaveLength(0);
    // Un solo cambio en la región en todo el viaje.
    expect(mira.takeRecords()).toHaveLength(1);
    mira.disconnect();
  });

  it("sin viaje (primera vez), se anuncia enseguida y una sola vez", () => {
    render(<Hero view={view} explica={explica} />);
    expect(anuncio().textContent).toBe(view.balanceSpoken);
  });
});

describe("Saldo: la tarjeta protagonista (013)", () => {
  it("va en cristal con el halo y su título", () => {
    render(<Hero view={view} explica={explica} />);
    const tarjeta = screen.getByRole("region", { name: "Saldo total" });
    expect(tarjeta.className).toContain("cristal");
    expect(tarjeta.className).toContain("halo");
  });
});
