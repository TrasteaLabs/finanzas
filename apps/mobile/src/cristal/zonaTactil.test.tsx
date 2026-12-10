import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { Platform, StyleSheet, Text, type ViewStyle } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Cristal 1.4, §5: todo lo que se toca mide 48 dp como mínimo, sumando el margen táctil
 * (`hitSlop`) a lo que la pieza mide a la vista. `Tocable` se sustituye por uno que deja a la vista
 * su estilo y su margen para poder medirlos.
 */
vi.mock("./Tocable", () => ({
  Tocable: ({
    children,
    style,
    alto,
    ancho,
    accessibilityLabel,
  }: {
    children: ReactNode;
    style?: unknown;
    alto?: number;
    ancho?: number;
    accessibilityLabel?: string;
  }) => {
    const s = StyleSheet.flatten(style as ViewStyle) ?? {};
    const pick = (...v: unknown[]) => v.find((x) => typeof x === "number") as number | undefined;
    const zona = {
      alto: pick(s.height, s.minHeight),
      ancho: pick(s.width, s.minWidth),
      altoVisual: alto,
      anchoVisual: ancho,
    };
    return (
      <button
        type="button"
        data-testid="tocable"
        data-zona={JSON.stringify(zona)}
        aria-label={accessibilityLabel}
      >
        {children}
      </button>
    );
  },
}));
vi.mock("@expo/ui/jetpack-compose", async () => {
  const React = await import("react");
  const pasa = ({ children }: { children?: ReactNode }) =>
    React.createElement("div", null, children);
  return { Host: pasa, RNHostView: pasa, ModalBottomSheet: pasa };
});
vi.mock("expo-blur", () => ({ BlurView: () => null, BlurTargetView: () => null }));
vi.mock("expo-haptics", () => ({ selectionAsync: () => Promise.resolve() }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}));
vi.mock("./Escena", async (original) => ({
  ...(await original<typeof import("./Escena")>()),
  useSinAnimaciones: () => true,
}));
vi.mock("react-native-svg", () => {
  const vacio = () => null;
  return { default: vacio, Svg: vacio, Path: vacio, Circle: vacio, Line: vacio };
});

import { ChipMes } from "../home/Periodo";
import { BotonOjo } from "../privacy";
import { type Avisos, BurbujaAvisos } from "../screens/alerts/AlertsCards";
import { Aviso } from "./Aviso";
import { FilaDato } from "./FilaDato";
import { Hoja } from "./Hoja";
import { Pildora } from "./Pildora";
import { campo, margenTactil, tema, ZONA_TACTIL } from "./theme";

afterEach(cleanup);

interface Zona {
  alto?: number;
  ancho?: number;
  altoVisual?: number;
  anchoVisual?: number;
}

/** Alto y ancho tocables: el estilo (o, si es más pequeño a la vista, su margen). */
function tocable(el: HTMLElement) {
  const z = JSON.parse(el.getAttribute("data-zona") ?? "{}") as Zona;
  const m = margenTactil(z.altoVisual ?? 48, z.anchoVisual ?? 48);
  return {
    alto: (z.altoVisual ?? z.alto ?? 0) + m.top + m.bottom,
    ancho:
      z.ancho === undefined && z.anchoVisual === undefined
        ? Number.POSITIVE_INFINITY
        : (z.anchoVisual ?? z.ancho ?? 0) + m.left + m.right,
    estilo: z,
  };
}

function cumple(el: HTMLElement) {
  const t = tocable(el);
  expect(t.alto).toBeGreaterThanOrEqual(ZONA_TACTIL);
  expect(t.ancho).toBeGreaterThanOrEqual(ZONA_TACTIL);
  // Lo que dice medir a la vista coincide con su estilo: el margen no tapa un estilo más pequeño.
  if (t.estilo.altoVisual !== undefined) expect(t.estilo.alto).toBe(t.estilo.altoVisual);
}

describe("zona táctil ≥ 48 dp (Cristal 1.4)", () => {
  it("margenTactil lleva lo pequeño hasta 48 y no toca lo que ya llega", () => {
    expect(margenTactil(36, 36)).toEqual({ top: 6, bottom: 6, left: 6, right: 6 });
    expect(margenTactil(28)).toEqual({ top: 10, bottom: 10, left: 0, right: 0 });
    expect(margenTactil(56, 60)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
  });

  it("Pildora normal y mini", () => {
    render(
      <>
        <Pildora label="Guardar" onPress={() => undefined} />
        <Pildora label="‹" mini accessibilityLabel="Mes anterior" onPress={() => undefined} />
      </>,
    );
    const [normal, mini] = screen.getAllByTestId("tocable") as [HTMLElement, HTMLElement];
    cumple(normal);
    cumple(mini);
    expect(tocable(mini).estilo.alto).toBe(36);
    expect(mini.getAttribute("aria-label")).toBe("Mes anterior");
  });

  it("FilaDato pulsable", () => {
    render(<FilaDato nombre="Luz" importe="10 €" onPress={() => undefined} />);
    cumple(screen.getByTestId("tocable"));
  });

  it("la cruz de la Hoja", () => {
    (Platform as { OS: string }).OS = "android";
    render(
      <Hoja titulo="Casa" onClose={() => undefined}>
        <Text>x</Text>
      </Hoja>,
    );
    cumple(screen.getByLabelText("Cerrar"));
  });

  it("la acción del Aviso", () => {
    render(
      <Aviso
        texto="Hecho"
        accion={{ label: "Deshacer", onPress: () => undefined }}
        onClose={() => undefined}
      />,
    );
    cumple(screen.getByTestId("tocable"));
  });

  it("el ojo del modo privado", () => {
    render(<BotonOjo />);
    cumple(screen.getByTestId("tocable"));
  });

  it("la burbuja de avisos de Inicio (016: mide 44 y gana margen hasta 48)", () => {
    const av = { important: 2, tituloRef: { current: null }, openList: () => undefined };
    render(<BurbujaAvisos av={av as unknown as Avisos} reviewPending={0} />);
    const b = screen.getByTestId("tocable");
    cumple(b);
    expect(tocable(b).estilo.altoVisual).toBe(44);
  });

  it("el campo de texto mide 48 (016)", () => {
    expect(campo(tema("dark")).style.minHeight).toBe(ZONA_TACTIL);
    expect(ZONA_TACTIL).toBe(48);
  });

  it("el chip del mes de Inicio", () => {
    render(
      <ChipMes
        label="Noviembre"
        api={{} as Parameters<typeof ChipMes>[0]["api"]}
        onChanged={() => undefined}
      />,
    );
    cumple(screen.getByTestId("tocable"));
  });
});
