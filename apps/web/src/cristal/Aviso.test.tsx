// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AVISO_CON_ACCION_MS, AVISO_MS, Aviso } from "./Aviso";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Aviso", () => {
  it("se va solo; con «Deshacer» espera más, para que dé tiempo a tocarlo (023)", () => {
    const sin = vi.fn();
    const con = vi.fn();
    render(<Aviso texto="Hecho." onClose={sin} />);
    render(
      <Aviso texto="Quitado." onClose={con} accion={{ label: "Deshacer", onClick: vi.fn() }} />,
    );
    act(() => void vi.advanceTimersByTime(AVISO_MS + 500));
    expect(sin).toHaveBeenCalled();
    expect(con).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(AVISO_CON_ACCION_MS));
    expect(con).toHaveBeenCalled();
  });
});
