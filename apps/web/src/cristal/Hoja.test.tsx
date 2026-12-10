// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { conResistencia, salidaHojaMs } from "@finanzas/panel";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Hoja } from "./Hoja";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Prueba({ onClosed }: { onClosed: () => void }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setAbierta(true)}>
        Abrir
      </button>
      {abierta && (
        <Hoja
          titulo="Casa"
          onClose={() => {
            onClosed();
            setAbierta(false);
          }}
        >
          <p>Dentro</p>
          <button type="button" data-gesture>
            Con gesto
          </button>
        </Hoja>
      )}
    </>
  );
}

const abrir = () => {
  const onClosed = vi.fn();
  render(<Prueba onClosed={onClosed} />);
  const opener = screen.getByRole("button", { name: "Abrir" });
  opener.focus();
  fireEvent.click(opener);
  return { onClosed, opener };
};

describe("Hoja (D22, web)", () => {
  it("entra desde el borde derecho en 500 ms con --ease-hoja (D27)", () => {
    abrir();
    const hoja = screen.getByRole("dialog", { name: "Casa" });
    expect(hoja.className).not.toContain("saliendo");
    const css = readFileSync(resolve(import.meta.dirname, "../theme/cristal.css"), "utf8");
    expect(css).toMatch(/\.hoja \{[^}]*animation: entraHoja 0\.5s var\(--ease-hoja\);/);
    expect(css).toMatch(/\.velo \{[^}]*animation: funde 0\.5s var\(--ease-hoja\);/);
  });

  it("la ✕ la cierra: sale en 350 ms con --ease-hoja y onClose llega al acabar", async () => {
    const { onClosed } = abrir();
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    const hoja = screen.getByRole("dialog");
    expect(hoja.style.transition).toBe("transform 350ms var(--ease-hoja)");
    expect(hoja.style.transform).toBe("translateX(416px)");
    expect(onClosed).not.toHaveBeenCalled();
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Esc la cierra", async () => {
    const { onClosed } = abrir();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
  });

  it("el velo la cierra, y pulsar dos veces no cierra dos veces", async () => {
    const { onClosed } = abrir();
    const velo = document.querySelector(".velo") as HTMLElement;
    fireEvent.click(velo);
    fireEvent.click(velo);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it("otras teclas no la cierran", () => {
    const { onClosed } = abrir();
    fireEvent.keyDown(window, { key: "a" });
    expect(onClosed).not.toHaveBeenCalled();
  });

  it("el foco vuelve a quien la abrió", async () => {
    const { opener } = abrir();
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // El foco vuelve al desmontarse la hoja, que puede llegar después de que deje de ser «dialog»:
    // se espera a ese momento, no a un tiempo fijo (fallaba con la máquina cargada).
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("el foco no sale de la hoja: lo de fuera queda inerte y despierta al cerrar (012)", async () => {
    const fuera = document.createElement("button");
    fuera.textContent = "Fuera";
    document.body.append(fuera);
    try {
      const { opener } = abrir();
      const hoja = screen.getByRole("dialog");
      // Quien la abrió (hermano de la hoja) y lo de otra rama del documento, inertes.
      expect(opener.closest("[inert]")).not.toBeNull();
      expect(fuera.hasAttribute("inert")).toBe(true);
      // La hoja y lo de dentro, no.
      expect(hoja.closest("[inert]")).toBeNull();
      expect(screen.getByRole("button", { name: "Cerrar" }).closest("[inert]")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
      // Mientras sale, lo de detrás ya despierta: se puede volver a abrir sin esperar.
      expect(screen.queryByRole("dialog")).not.toBeNull();
      expect(fuera.hasAttribute("inert")).toBe(false);
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(document.querySelector("[inert]")).toBeNull();
    } finally {
      fuera.remove();
    }
  });

  it("no despierta lo que ya estaba inerte antes de abrirla", async () => {
    const dormido = document.createElement("div");
    dormido.setAttribute("inert", "");
    document.body.append(dormido);
    try {
      abrir();
      fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(dormido.hasAttribute("inert")).toBe(true);
    } finally {
      dormido.remove();
    }
  });

  it("con «Quitar animaciones» es un fundido corto", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
    const { onClosed } = abrir();
    const hoja = screen.getByRole("dialog");
    expect(hoja.style.getPropertyValue("--hoja-sale-ms")).toBe("150ms");
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });

  describe("arrastre desde la cabecera", () => {
    const cab = () => document.querySelector(".h-cab") as HTMLElement;
    const mover = (dx: number, ms: number) => {
      vi.spyOn(performance, "now").mockReturnValue(0);
      fireEvent.pointerDown(cab(), { pointerId: 1, clientX: 0, button: 0 });
      vi.spyOn(performance, "now").mockReturnValue(ms);
      fireEvent.pointerMove(cab(), { pointerId: 1, clientX: dx });
      fireEvent.pointerUp(cab(), { pointerId: 1, clientX: dx });
    };

    it("lejos y con velocidad la cierra", async () => {
      const { onClosed } = abrir();
      mover(300, 50);
      vi.restoreAllMocks();
      await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1), { timeout: 3000 });
    });

    it("poco y despacio vuelve a su sitio", async () => {
      const { onClosed } = abrir();
      mover(10, 1000);
      vi.restoreAllMocks();
      const hoja = screen.getByRole("dialog");
      await waitFor(() => expect(hoja.style.transform).toBe(""), { timeout: 3000 });
      expect(onClosed).not.toHaveBeenCalled();
      // La animación CSS de entrada no se reinicia: la clase la mantiene apagada.
      expect(hoja.className).toContain("arrastrada");
      expect(hoja.style.animation).toBe("");
    });

    it("cerrar durante la vuelta sale desde donde esté, con el muelle", async () => {
      const { onClosed } = abrir();
      mover(10, 1000);
      vi.restoreAllMocks();
      fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
      expect(screen.getByRole("dialog").className).not.toContain("saliendo");
      await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1), { timeout: 3000 });
    });

    it("Esc a mitad de arrastre también sale desde donde esté", async () => {
      const { onClosed } = abrir();
      vi.spyOn(performance, "now").mockReturnValue(0);
      fireEvent.pointerDown(cab(), { pointerId: 1, clientX: 0 });
      fireEvent.pointerMove(cab(), { pointerId: 1, clientX: 30 });
      vi.restoreAllMocks();
      fireEvent.keyDown(window, { key: "Escape" });
      fireEvent.pointerUp(cab(), { pointerId: 1, clientX: 30 });
      await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1), { timeout: 3000 });
    });

    it("con «Quitar animaciones», cerrar tras arrastrar es un fundido", async () => {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce") }));
      const { onClosed } = abrir();
      mover(10, 1000);
      vi.restoreAllMocks();
      fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
      const hoja = screen.getByRole("dialog");
      expect(hoja.className).toContain("saliendo");
      expect(hoja.className).not.toContain("arrastrada");
      await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
      vi.unstubAllGlobals();
    });

    it("hacia dentro, la goma de la guía (cede menos que el puntero)", () => {
      abrir();
      vi.spyOn(performance, "now").mockReturnValue(0);
      fireEvent.pointerDown(cab(), { pointerId: 1, clientX: 100 });
      fireEvent.pointerMove(cab(), { pointerId: 1, clientX: 20 });
      // jsdom no mide: el panel cuenta como 400 px de ancho.
      expect(screen.getByRole("dialog").style.transform).toBe(
        `translateX(${conResistencia(-80, 400)}px)`,
      );
      expect(conResistencia(-80, 400)).toBeGreaterThan(-80);
    });

    it("soltada deprisa sale a la velocidad del puntero; soltada despacio vuelve en 250 ms", () => {
      abrir();
      // 60 px en 20 ms = 3 px/ms: lo que falta hasta fuera (416 − 60), a esa velocidad.
      mover(60, 20);
      expect(screen.getByRole("dialog").style.transition).toBe(
        `transform ${salidaHojaMs(416 - 60, 3)}ms var(--ease-hoja)`,
      );
      vi.restoreAllMocks();
      cleanup();
      abrir();
      mover(10, 1000);
      expect(screen.getByRole("dialog").style.transition).toBe("transform 250ms var(--ease-out)");
    });

    it("no arranca desde un botón ni desde lo marcado con data-gesture", () => {
      abrir();
      fireEvent.pointerDown(screen.getByRole("button", { name: "Cerrar" }), { clientX: 0 });
      fireEvent.pointerMove(cab(), { clientX: 200 });
      expect(screen.getByRole("dialog").style.transform).toBe("");
      const g = screen.getByRole("button", { name: "Con gesto" });
      fireEvent.pointerDown(g, { clientX: 0 });
      fireEvent.pointerMove(cab(), { clientX: 200 });
      expect(screen.getByRole("dialog").style.transform).toBe("");
    });
  });
});
