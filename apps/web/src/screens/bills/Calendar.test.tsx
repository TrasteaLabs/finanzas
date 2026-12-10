// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "../../testUtils";
import { addDaysIso, Calendar, gridStart } from "./Calendar";
import { paid, phone, row } from "./test-data";

const rows = [
  paid({ id: "a", name: "Gimnasio" }),
  row({ id: "b", name: "Luz", dueOn: "2026-11-26" }),
  row({ id: "c", name: "Agua", dueOn: "2026-11-26" }),
  row({ id: "d", name: "Gas", dueOn: "2026-11-26" }),
  phone({ id: "e", name: "Navidad", dueOn: "2026-12-02" }),
];

function show(over: Partial<Parameters<typeof Calendar>[0]> = {}) {
  const onOpen = vi.fn();
  render(
    <Calendar
      month="2026-11"
      today="2026-11-15"
      rows={rows}
      paydayOn="2026-12-04"
      onOpen={onOpen}
      {...over}
    />,
  );
  return onOpen;
}

const focused = () => document.activeElement?.getAttribute("aria-label") ?? "";

describe("calendario (H7)", () => {
  it("la rejilla empieza en lunes y tiene 42 días", () => {
    expect(gridStart("2026-11")).toBe("2026-10-26"); // 1 nov 2026 es domingo
    expect(gridStart("2026-12")).toBe("2026-11-30");
    expect(addDaysIso("2026-10-26", 41)).toBe("2026-12-06");
    show();
    expect(
      screen.getAllByRole("button").filter((b) => b.classList.contains("cal-dia")),
    ).toHaveLength(42);
  });

  it("cada celda dice su contenido al lector; hasta 2 cargos y «+1 más»; el cobro y hoy marcados", () => {
    show();
    const dia26 = screen.getByRole("button", {
      name: /jueves 26 nov: Luz, pendiente; Agua, pendiente; Gas, pendiente/,
    });
    expect(within(dia26).getByText("+1 más")).toBeTruthy();
    expect(screen.getByRole("button", { name: /domingo 15 nov, hoy: sin cargos/ })).toBeTruthy();
    const cobro = screen.getByRole("button", {
      name: /viernes 4 dic, cobras la nómina \(estimada\)/,
    });
    expect(within(cobro).getByText("Cobras")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /miércoles 2 dic: Navidad, pendiente/ }),
    ).toBeTruthy();
    expect(screen.getByText(/En noviembre: 1 cargo pagado por 35,00.* 3 pendientes/)).toBeTruthy();
  });

  it("elegir un día enseña sus filas debajo y abrir una llama a onOpen", async () => {
    const user = userEvent.setup();
    const onOpen = show();
    await user.click(screen.getByRole("button", { name: /jueves 26 nov/ }));
    expect(screen.getByRole("heading", { name: "jueves 26 nov" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Agua.*Pendiente, vence el 26 nov/ }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("un día sin cargos lo dice; otro mes empieza en el día 1", () => {
    show({ month: "2026-10", today: "2026-11-15" });
    expect(screen.getByText("Sin cargos este día.")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "jueves 1 oct" })).toBeTruthy();
  });

  it("las flechas mueven el foco entre días y no se salen de la rejilla", () => {
    show();
    const hoy = screen.getByRole("button", { name: /domingo 15 nov, hoy/ });
    hoy.focus();
    fireEvent.keyDown(hoy, { key: "ArrowRight" });
    expect(focused()).toMatch(/lunes 16 nov/);
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
    expect(focused()).toMatch(/lunes 23 nov/);
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowLeft" });
    expect(focused()).toMatch(/domingo 22 nov/);
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowUp" });
    expect(focused()).toMatch(/domingo 15 nov/);
    fireEvent.keyDown(document.activeElement as Element, { key: "x" });
    expect(focused()).toMatch(/domingo 15 nov/);
    const first = screen.getByRole("button", { name: /lunes 26 oct/ });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(focused()).toMatch(/lunes 26 oct/);
  });
});
