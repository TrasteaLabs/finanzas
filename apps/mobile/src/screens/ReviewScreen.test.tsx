import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewState } from "../review/controller";
import { categories, emptyReview, entry, group } from "../review/fixtures";

// Lo nativo que no existe en el navegador.
vi.mock("expo-blur", () => ({ BlurView: () => null, BlurTargetView: () => null }));
vi.mock("expo-haptics", () => ({ notificationAsync: () => Promise.resolve() }));
vi.mock("react-native-svg", () => {
  const vacio = () => null;
  return { default: vacio, Svg: vacio, Path: vacio, Circle: vacio, Line: vacio };
});
// La hoja de categorías es nativa: aquí solo cuenta que se abre al pulsar un grupo.
vi.mock("../cristal/Hoja", () => ({
  Hoja: ({ titulo, children }: { titulo: string; children: ReactNode }) => (
    <div data-testid="hoja">
      <h1>{titulo}</h1>
      {children}
    </div>
  ),
  HojaLista: undefined,
}));
vi.mock("../cristal", async (original) => {
  const real = await original<typeof import("../cristal")>();
  return {
    ...real,
    Hoja: ({ titulo, children }: { titulo: string; children: ReactNode }) => (
      <div data-testid="hoja">
        <h1>{titulo}</h1>
        {children}
      </div>
    ),
  };
});

const estado = vi.hoisted(() => ({ actual: null as unknown }));
vi.mock("../review/useReview", () => ({
  useReview: () => ({
    controller: new Proxy(
      {},
      { get: () => () => Promise.resolve({ ok: false, error: { message: "" } }) },
    ),
    state: estado.actual,
  }),
}));

import { ReviewScreen } from "./ReviewScreen";

const listo = (review: object): ReviewState =>
  ({
    phase: "READY",
    review,
    categories: categories.categories,
    month: "",
    busy: false,
    message: null,
    undo: null,
    error: null,
  }) as unknown as ReviewState;

// react-native-web no trae «Reducir transparencia» ni devuelve la suscripción: se ponen a mano.
beforeEach(() => {
  Object.assign(AccessibilityInfo, {
    isReduceTransparencyEnabled: () => Promise.resolve(false),
  });
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
});
afterEach(cleanup);

describe("ReviewScreen (lista virtualizada)", () => {
  it("sale la cabecera de cada sección y cada una de sus tarjetas", () => {
    estado.actual = listo({
      ...emptyReview,
      matches: [
        {
          id: "m1",
          status: "PROPOSED",
          draft: entry("d1", "BIZUM UNO", -1),
          bank: entry("b1", "BIZUM DOS", -1),
          explanation: "x",
        },
      ],
      uncategorized: [group],
      pending: [entry("p1", "PAGO PENDIENTE", -5)],
      months: [{ month: "2026-10", count: 3 }],
    });
    render(<ReviewScreen />);
    expect(screen.getByText("¿Es el mismo pago? (1)")).toBeTruthy();
    expect(screen.getByText("Sin categoría (1)")).toBeTruthy();
    expect(screen.getByText("Pendientes de confirmar (1)")).toBeTruthy();
    expect(screen.getByText("MERCADONA")).toBeTruthy();
    expect(screen.getByText("Es el mismo")).toBeTruthy();
    expect(screen.getByText("Confirmar")).toBeTruthy();
  });

  it("un grupo es una fila que abre su hoja, con sus respuestas (024)", () => {
    estado.actual = listo({ ...emptyReview, uncategorized: [group] });
    render(<ReviewScreen />);
    expect(screen.queryByTestId("hoja")).toBeNull();
    expect(screen.queryByText("Dejar sin categoría")).toBeNull();
    fireEvent.click(screen.getByText("MERCADONA"));
    expect(screen.getByTestId("hoja").textContent).toContain("MERCADONA");
    expect(screen.getByText("Dejar sin categoría")).toBeTruthy();
    // Un grupo de gastos no ofrece atarlo a otro gasto.
    expect(screen.queryByText("Es la devolución de un gasto")).toBeNull();
  });

  it("020: «Confirmar la exacta» con un traspaso exacto, y atar un ingreso desde su grupo", () => {
    const exacta = {
      id: "t2",
      status: "PROPOSED",
      amountCents: 100,
      businessDaysApart: 0,
      outgoing: { ...entry("o", "SALE", -100), accountId: "bbva" },
      incoming: { ...entry("i", "ENTRA", 100), accountId: "ahorro" },
      createdAt: "2026-11-04T10:00:00.000Z",
    };
    const bizum = {
      merchant: "",
      count: 1,
      totalCents: 900,
      person: true,
      entries: [{ ...entry("e9", "BIZUM INVENTADO", 900), type: "DEPOSIT" }],
    };
    estado.actual = listo({ ...emptyReview, transfers: [exacta], uncategorized: [group, bizum] });
    render(<ReviewScreen />);
    expect(screen.getByText("Confirmar la exacta")).toBeTruthy();
    fireEvent.click(screen.getByText("BIZUM INVENTADO"));
    fireEvent.click(screen.getByText("Es la devolución de un gasto"));
    // La del grupo se ha cerrado: solo queda la de atar.
    expect(screen.getAllByTestId("hoja")).toHaveLength(1);
    expect(screen.getByTestId("hoja").textContent).toContain("Es la devolución de un gasto");
    expect(screen.queryByText("Dejar sin categoría")).toBeNull();
  });

  it("023: lo que se puede deshacer sale en un aviso con «Deshacer»; lo demás, sin él", () => {
    estado.actual = { ...listo(emptyReview), message: "Hecho.", undo: "u1" };
    const { unmount } = render(<ReviewScreen />);
    expect(screen.getByText("Hecho.")).toBeTruthy();
    expect(screen.getByText("Deshacer")).toBeTruthy();
    unmount();
    estado.actual = { ...listo(emptyReview), message: "Hecho." };
    render(<ReviewScreen />);
    expect(screen.getByText("Hecho.")).toBeTruthy();
    expect(screen.queryByText("Deshacer")).toBeNull();
  });

  it("con la cola vacía sale «Lo tienes todo al día»", () => {
    estado.actual = listo(emptyReview);
    render(<ReviewScreen />);
    expect(screen.getByText(/Lo tienes todo al día/)).toBeTruthy();
  });

  it("023: dice cuántas cosas quedan al menú y en «Todos», y vuelve a Movimientos", () => {
    const onPendientes = vi.fn();
    const onBack = vi.fn();
    const vista = (review: object) => {
      estado.actual = listo(review);
      return <ReviewScreen onBack={onBack} onPendientes={onPendientes} />;
    };
    const meses = [{ month: "2026-10", count: 4 }];
    const { rerender } = render(
      vista({ ...emptyReview, uncategorized: [group], months: meses, total: 5, assistant: 2 }),
    );
    expect(onPendientes).toHaveBeenLastCalledWith(5);
    expect(screen.getByText("Todos (5)")).toBeTruthy();
    expect(screen.getByText("2 propuestas del asistente: resuélvelas en el PC")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Volver a Movimientos" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    // Al resolver una, el número baja en el acto.
    rerender(vista({ ...emptyReview, months: meses, total: 1, assistant: 1 }));
    expect(onPendientes).toHaveBeenLastCalledWith(1);
    // Queda una propuesta para el PC: no dice que esté todo al día.
    expect(screen.queryByText(/Lo tienes todo al día/)).toBeNull();
  });
});

describe("ReviewScreen: dinero con signo (encargo 012)", () => {
  it("lo que entra lleva «+»; lo que sale, «−»", () => {
    estado.actual = listo({
      ...emptyReview,
      pending: [entry("p1", "DEVOLUCION", 1250), entry("p2", "PAGO", -1250)],
    });
    render(<ReviewScreen />);
    expect(screen.getByText("+12,50 €")).toBeTruthy();
    expect(screen.getByText("−12,50 €")).toBeTruthy();
  });
});

describe("ReviewScreen: avisos del fondo (encargo 003)", () => {
  const aviso = (id: string) => ({
    id,
    kind: "MISSED_BUY",
    entry: null,
    dueDate: "2026-11-09",
    amountCents: 5000,
    explanation: "La aportación prevista del 9 nov no está en el extracto de MyInvestor.",
  });

  it("dice cuántos avisos hay y que se resuelven en el PC", () => {
    estado.actual = listo({
      ...emptyReview,
      fund: [aviso("a"), aviso("b")],
      months: [{ month: "2026-11", count: 2 }],
    });
    render(<ReviewScreen />);
    expect(screen.getByText("2 avisos del fondo: resuélvelos en el PC")).toBeTruthy();
    cleanup();
    estado.actual = listo({ ...emptyReview, fund: [aviso("a")] });
    render(<ReviewScreen />);
    expect(screen.getByText("1 aviso del fondo: resuélvelo en el PC")).toBeTruthy();
  });

  it("sin avisos del fondo (o sin el campo, de una versión vieja) no sale la línea", () => {
    estado.actual = listo({ ...emptyReview, fund: [] });
    render(<ReviewScreen />);
    expect(screen.queryByText(/avisos? del fondo/)).toBeNull();
    cleanup();
    estado.actual = listo({ ...emptyReview });
    render(<ReviewScreen />);
    expect(screen.queryByText(/avisos? del fondo/)).toBeNull();
  });
});

describe("ReviewScreen: avisos de préstamos (encargo 006, P3)", () => {
  const aviso = (id: string) => ({
    id,
    loanId: "hipoteca",
    loanName: "Hipoteca",
    kind: "MISSED",
    entry: null,
    dueOn: "2026-11-30",
    expectedCents: 74_210,
    explanation: "La cuota de «Hipoteca» del 30 nov no ha llegado.",
  });

  it("dice cuántos avisos hay y que se resuelven en el PC", () => {
    estado.actual = listo({
      ...emptyReview,
      loans: [aviso("a"), aviso("b")],
      months: [{ month: "2026-11", count: 2 }],
    });
    render(<ReviewScreen />);
    expect(screen.getByText("2 avisos de préstamos: resuélvelos en el PC")).toBeTruthy();
    cleanup();
    estado.actual = listo({ ...emptyReview, loans: [aviso("a")] });
    render(<ReviewScreen />);
    expect(screen.getByText("1 aviso de préstamos: resuélvelo en el PC")).toBeTruthy();
  });

  it("sin avisos (o sin el campo, de una versión vieja) no sale la línea", () => {
    estado.actual = listo({ ...emptyReview, loans: [] });
    render(<ReviewScreen />);
    expect(screen.queryByText(/avisos? de préstamos/)).toBeNull();
    cleanup();
    estado.actual = listo({ ...emptyReview });
    render(<ReviewScreen />);
    expect(screen.queryByText(/avisos? de préstamos/)).toBeNull();
  });
});
