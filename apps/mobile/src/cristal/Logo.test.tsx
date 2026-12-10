import { marcaDe } from "@finanzas/panel";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native-svg", () => {
  const Svg = ({ children }: { children?: unknown }) => children ?? null;
  const Path = ({ fill, d }: { fill?: string; d?: string }) => (
    <i data-testid="marca" data-fill={fill} data-d={d} />
  );
  return { default: Svg, Svg, Path };
});

import { Logo } from "./Logo";

afterEach(cleanup);

describe("el logo de un recibo (015)", () => {
  it("una marca conocida pinta su logo con su color", () => {
    const marca = marcaDe("NETFLIX.COM");
    expect(marca).not.toBeNull();
    render(<Logo name="NETFLIX.COM" />);
    const p = screen.getByTestId("marca");
    expect(p.getAttribute("data-fill")).toBe(`#${marca?.hex}`);
    expect(p.getAttribute("data-d")).toBe(marca?.path);
  });

  it("una desconocida pinta la inicial, con o sin color de categoría", () => {
    const { rerender } = render(<Logo name="gimnasio forma" />);
    expect(screen.queryByTestId("marca")).toBeNull();
    expect(screen.getByText("G")).toBeTruthy();
    rerender(<Logo name="gimnasio forma" color="#336699" />);
    expect(screen.getByText("G")).toBeTruthy();
  });

  it("un nombre vacío no rompe: pinta lo que dé initialOf", () => {
    render(<Logo name="" />);
    expect(screen.getByText("?")).toBeTruthy();
  });
});
