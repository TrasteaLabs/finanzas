import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { AccessibilityInfo, Text } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// El desenfoque es nativo: un marcador que se pueda buscar en vez de nada.
vi.mock("expo-blur", () => ({
  BlurView: () => <div data-testid="desenfoque" />,
  BlurTargetView: ({ children }: { children?: unknown }) => children ?? null,
}));

vi.mock("react-native-svg", () => {
  const vacio = () => null;
  return { default: vacio, Svg: vacio, Path: vacio, Circle: vacio, Line: vacio };
});

import { Cristal } from "./Cristal";
import { tema } from "./theme";

/** Lo que dice «Reducir transparencia» del sistema; en react-native-web no existe y se pone aquí. */
let reducida = false;
let alCambiar: ((v: boolean) => void) | null = null;
const quitar = vi.fn();

beforeEach(() => {
  reducida = false;
  alCambiar = null;
  quitar.mockClear();
  Object.assign(AccessibilityInfo, {
    isReduceTransparencyEnabled: () => Promise.resolve(reducida),
  });
  vi.spyOn(AccessibilityInfo, "addEventListener").mockImplementation(((
    _evento: string,
    cb: (v: boolean) => void,
  ) => {
    alCambiar = cb;
    return { remove: quitar };
  }) as never);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Deja pasar la promesa con la que el hook lee el ajuste del sistema. */
const leerSistema = () => new Promise((r) => setTimeout(r, 20));

const pintar = () =>
  render(
    <Cristal desenfoque halo>
      <Text>contenido</Text>
    </Cristal>,
  );

/** La tarjeta: el padre de su contenido. */
const tarjeta = () => screen.getByText("contenido").parentElement as HTMLElement;

/** Lo que pinta una tarjeta translúcida y una opaca no: el degradado y el halo (en `background-image`). */
const hayDegradado = (el: HTMLElement) =>
  Array.from(el.querySelectorAll("div")).some((d) => d.getAttribute("style")?.includes("gradient"));

describe("Cristal con «Reducir transparencia» (013)", () => {
  it("con la transparencia reducida, el cristal con desenfoque y halo sale opaco: sin desenfoque, degradado ni halo", async () => {
    reducida = true;
    pintar();
    await waitFor(() => expect(screen.queryByTestId("desenfoque")).toBeNull());
    expect(hayDegradado(tarjeta())).toBe(false);
    // El fondo es el opaco del tema.
    expect(tarjeta().getAttribute("style") ?? "").toContain(rgb(tema("dark").c.opaque));
    expect(screen.getByText("contenido")).toBeTruthy();
  });

  it("sin reducirla, el mismo cristal lleva desenfoque, degradado y halo, y no es opaco", async () => {
    pintar();
    await leerSistema();
    expect(screen.getByTestId("desenfoque")).toBeTruthy();
    expect(hayDegradado(tarjeta())).toBe(true);
    expect(tarjeta().getAttribute("style") ?? "").not.toContain(rgb(tema("dark").c.opaque));
  });

  it("si el usuario la activa con la app abierta, el cristal pasa a opaco", async () => {
    pintar();
    await leerSistema();
    expect(screen.getByTestId("desenfoque")).toBeTruthy();
    expect(alCambiar).not.toBeNull();
    alCambiar?.(true);
    await waitFor(() => expect(screen.queryByTestId("desenfoque")).toBeNull());
    expect(hayDegradado(tarjeta())).toBe(false);
  });

  it("al desmontar se quita la suscripción al sistema", async () => {
    const r = pintar();
    await leerSistema();
    r.unmount();
    expect(quitar).toHaveBeenCalled();
  });
});

/** «#rrggbb» a como lo escribe el navegador en `style`: «rgb(r, g, b)». */
function rgb(hex: string): string {
  const h = hex.replace("#", "");
  const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
  return `rgb(${n(0)}, ${n(2)}, ${n(4)})`;
}
