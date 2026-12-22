// @vitest-environment jsdom
import { explainNet, explainNormal } from "@finanzas/panel";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Explica } from "./explica";

afterEach(cleanup);

describe("el «?» de una cifra (022)", () => {
  const neto = explainNet(
    { netCents: 250_000, assetsCents: 600_000, debtsCents: 350_000 },
    "2026-11-15",
  );

  it("con el teclado abre la hoja fuera de la tarjeta, y Escape la cierra", async () => {
    const user = userEvent.setup();
    const { container } = render(<Explica e={neto} />);
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "De dónde sale: Patrimonio neto" }),
    );
    await user.keyboard("{Enter}");
    const hoja = screen.getByRole("dialog", { name: "Patrimonio neto" });
    expect(container.contains(hoja)).toBe(false);
    for (const t of ["De qué fechas es", "Qué cuenta", "Qué no cuenta", "De qué se compone"]) {
      expect(within(hoja).getByText(t)).toBeTruthy();
    }
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("una parte lleva a su pantalla y cierra la hoja", async () => {
    const user = userEvent.setup();
    render(<Explica e={neto} />);
    await user.click(screen.getByRole("button"));
    const debo = screen.getByRole("link", { name: /^Debo/ });
    expect(debo.getAttribute("href")).toBe("#/patrimonio?zona=debo");
    await user.click(debo);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("la media enseña sus meses y entre cuántos se divide; sin explicación no hay botón", async () => {
    const user = userEvent.setup();
    render(
      <>
        <Explica e={null} />
        <Explica
          e={explainNormal({
            normalCents: 7000,
            normalMonths: [
              { month: "2026-09", cents: 6000 },
              { month: "2026-10", cents: 8000 },
            ],
          })}
        />
      </>,
    );
    await user.click(screen.getByRole("button"));
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.getByText(/^Suman 140,00.€, entre 2 meses\.$/)).toBeTruthy();
  });
});
