import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Platform, Text } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `@expo/ui` es nativo: aquí, una hoja de mentira que expone `onDismissRequest` y la `ref.hide()`.
const hoja = vi.hoisted(() => ({
  props: null as null | { onDismissRequest: () => void; containerColor?: string },
  hide: vi.fn(() => Promise.resolve()),
}));
vi.mock("@expo/ui/jetpack-compose", async () => {
  const React = await import("react");
  return {
    Host: ({ children }: { children?: React.ReactNode }) =>
      React.createElement("div", null, children),
    RNHostView: ({ children }: { children?: React.ReactNode }) =>
      React.createElement("div", null, children),
    ModalBottomSheet: ({
      children,
      ref,
      ...p
    }: {
      children?: React.ReactNode;
      ref?: React.Ref<{ hide: () => Promise<void> }>;
      onDismissRequest: () => void;
      containerColor?: string;
    }) => {
      hoja.props = p;
      React.useImperativeHandle(ref, () => ({ hide: hoja.hide }));
      return React.createElement("div", { "data-testid": "hoja" }, children);
    },
  };
});
vi.mock("expo-blur", () => ({ BlurView: () => null, BlurTargetView: () => null }));
vi.mock("react-native-svg", () => {
  const vacio = () => null;
  return { default: vacio, Svg: vacio, Path: vacio, Circle: vacio, Line: vacio };
});

import { Hoja } from "./Hoja";

const original = Platform.OS;
beforeEach(() => {
  (Platform as { OS: string }).OS = "android";
  hoja.props = null;
  hoja.hide.mockClear();
});
afterEach(() => {
  cleanup();
  (Platform as { OS: string }).OS = original;
  vi.useRealTimers();
});

describe("Hoja (nativa, M3)", () => {
  it("pinta el título y el contenido", () => {
    render(
      <Hoja titulo="Casa" onClose={() => undefined}>
        <Text>dentro</Text>
      </Hoja>,
    );
    expect(screen.getByText("Casa")).toBeTruthy();
    expect(screen.getByText("dentro")).toBeTruthy();
  });

  it("onDismissRequest (dedo, atrás o velo) llama a onClose", () => {
    const onClose = vi.fn();
    render(
      <Hoja titulo="Casa" onClose={onClose}>
        <Text>x</Text>
      </Hoja>,
    );
    act(() => hoja.props?.onDismissRequest());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("la cruz llama a hide() y, cuando acaba, a onClose", async () => {
    const onClose = vi.fn();
    render(
      <Hoja titulo="Casa" onClose={onClose}>
        <Text>x</Text>
      </Hoja>,
    );
    fireEvent.click(screen.getAllByLabelText("Cerrar")[0] as HTMLElement);
    expect(hoja.hide).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("si hide() falla, la cruz cierra igualmente, y onClose solo suena una vez", async () => {
    hoja.hide.mockImplementationOnce(() => Promise.reject(new Error("no")));
    const onClose = vi.fn();
    render(
      <Hoja titulo="Casa" onClose={onClose}>
        <Text>x</Text>
      </Hoja>,
    );
    fireEvent.click(screen.getAllByLabelText("Cerrar")[0] as HTMLElement);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    act(() => hoja.props?.onDismissRequest());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("onAbierta se llama al abrir", async () => {
    vi.useFakeTimers();
    const onAbierta = vi.fn();
    render(
      <Hoja titulo="Casa" onClose={() => undefined} onAbierta={onAbierta}>
        <Text>x</Text>
      </Hoja>,
    );
    expect(onAbierta).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(onAbierta).toHaveBeenCalledTimes(1);
  });

  it("el fondo es el verde oscuro opaco", () => {
    render(
      <Hoja titulo="Casa" onClose={() => undefined}>
        <Text>x</Text>
      </Hoja>,
    );
    expect(hoja.props?.containerColor).toBe("#0f2520");
  });

  it("en iOS no usa @expo/ui: pinta el contenido igual", () => {
    (Platform as { OS: string }).OS = "ios";
    render(
      <Hoja titulo="Casa" onClose={() => undefined}>
        <Text>dentro</Text>
      </Hoja>,
    );
    expect(hoja.props).toBeNull();
    expect(screen.getByText("dentro")).toBeTruthy();
  });
});

describe("Hoja.tsx no lleva lo hecho a mano", () => {
  const fuente = readFileSync(join(__dirname, "Hoja.tsx"), "utf8");
  it.each(["PanResponder", "BackHandler", "Pressable", "SitioHoja"])("sin %s", (palabra) => {
    expect(fuente).not.toContain(palabra);
  });
});
