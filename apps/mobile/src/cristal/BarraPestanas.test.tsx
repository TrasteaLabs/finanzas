import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BarraPestanas, type Pestana } from "./BarraPestanas";

vi.mock("expo-blur", () => ({
  BlurView: () => null,
  BlurTargetView: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("expo-haptics", () => ({ selectionAsync: () => Promise.resolve() }));
vi.mock("react-native-svg", () => {
  const vacio = () => null;
  const piezas = [
    "Circle",
    "Defs",
    "Ellipse",
    "Line",
    "LinearGradient",
    "Path",
    "RadialGradient",
    "Rect",
    "Stop",
  ];
  return { default: vacio, Svg: vacio, ...Object.fromEntries(piezas.map((p) => [p, vacio])) };
});

type Id = "home" | "entries";
const pestanas = (over: Partial<Record<Id, Partial<Pestana<Id>>>> = {}): Pestana<Id>[] => [
  { id: "home", label: "Inicio", icono: "dashboard", ...over.home },
  { id: "entries", label: "Movimientos", icono: "receipt_long", ...over.entries },
];

beforeEach(() => {
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
});
afterEach(cleanup);

describe("barra de pestañas con insignias (encargo 008, P4, H14)", () => {
  it("sin número no hay insignia y la pestaña se llama como su nombre", () => {
    render(<BarraPestanas pestanas={pestanas()} elegida="home" onChange={() => undefined} />);
    expect(screen.getByRole("tab", { name: "Inicio" })).toBeTruthy();
  });

  it("Inicio con avisos importantes: la etiqueta lo dice con palabras y el número se ve", () => {
    render(
      <BarraPestanas
        pestanas={pestanas({
          home: { numero: 2, tono: "neutro", etiqueta: "Inicio, 2 avisos importantes" },
        })}
        elegida="entries"
        onChange={() => undefined}
      />,
    );
    const tab = screen.getByRole("tab", { name: "Inicio, 2 avisos importantes" });
    expect(tab.textContent).toContain("2");
  });

  it("Movimientos dice «N por decidir» y no usa la etiqueta de Inicio", () => {
    render(
      <BarraPestanas
        pestanas={pestanas({ entries: { numero: 3 } })}
        elegida="home"
        onChange={() => undefined}
      />,
    );
    expect(screen.getByRole("tab", { name: "Movimientos, 3 por decidir" })).toBeTruthy();
  });

  it("la insignia neutra no usa el color de la de Movimientos", () => {
    render(
      <BarraPestanas
        pestanas={pestanas({
          home: { numero: 1, tono: "neutro", etiqueta: "Inicio, 1 aviso importante" },
          entries: { numero: 3 },
        })}
        elegida="home"
        onChange={() => undefined}
      />,
    );
    const color = (nombre: string) => {
      const num = Array.from(
        screen.getByRole("tab", { name: nombre }).querySelectorAll("div"),
      ).find(
        (d) =>
          d.textContent === (nombre.startsWith("Inicio") ? "1" : "3") && d.children.length === 0,
      );
      return num?.parentElement ? getComputedStyle(num.parentElement).backgroundColor : "";
    };
    expect(color("Inicio, 1 aviso importante")).not.toBe("");
    expect(color("Inicio, 1 aviso importante")).not.toBe(color("Movimientos, 3 por decidir"));
  });

  it("tocar otra pestaña avisa", () => {
    const onChange = vi.fn();
    render(<BarraPestanas pestanas={pestanas()} elegida="home" onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Movimientos" }));
    expect(onChange).toHaveBeenCalledWith("entries");
  });

  it("tocar la que ya se ve también avisa: su pantalla vuelve a su portada (023)", () => {
    const onChange = vi.fn();
    render(<BarraPestanas pestanas={pestanas()} elegida="entries" onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Movimientos" }));
    expect(onChange).toHaveBeenCalledWith("entries");
  });
});
