import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fichaPrestamo, simulacion } from "../home/fixtures";
import type { Result } from "../http";
import {
  chartSummary,
  formatRate,
  LoanScreen,
  parseCents,
  rowLabel,
  yearlyBars,
} from "./LoanScreen";

vi.mock("expo-blur", () => ({
  BlurView: () => null,
  BlurTargetView: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("@expo/ui/jetpack-compose", () => ({
  Host: ({ children }: { children?: unknown }) => children ?? null,
  RNHostView: ({ children }: { children?: unknown }) => children ?? null,
  ModalBottomSheet: ({ children }: { children?: unknown }) => children ?? null,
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

const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");
const hasText = (text: string) =>
  screen.getAllByText((_, el) => el?.children.length === 0 && plain(el.textContent) === text);
const hasPart = (part: string) =>
  screen.getAllByText((_, el) => el?.children.length === 0 && plain(el.textContent).includes(part));

type D = ReturnType<typeof fichaPrestamo>;
const ok = (data: unknown): Result<never> => ({ ok: true, data }) as never;
const mal = (message: string): Result<never> => ({
  ok: false,
  error: { kind: "REJECTED", message },
});
const NOW = () => new Date("2026-11-12T10:00:00Z");

beforeEach(() => {
  // react-native-web no trae «Reducir transparencia»: en el móvil real siempre existe.
  Object.assign(AccessibilityInfo, {
    isReduceTransparencyEnabled: () => Promise.resolve(false),
  });
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
  vi.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function pintar(
  d: D | (() => Promise<Result<never>>) = fichaPrestamo(),
  simular: (r: unknown) => Promise<Result<never>> = async () => ok(simulacion()),
) {
  const onBack = vi.fn();
  const onOpenWorth = vi.fn();
  const cargar = typeof d === "function" ? d : async () => ok(d);
  const sim = vi.fn(simular);
  render(
    <LoanScreen
      cargar={cargar as never}
      simular={sim as never}
      onBack={onBack}
      onOpenWorth={onOpenWorth}
      now={NOW}
    />,
  );
  return { onBack, onOpenWorth, sim };
}

describe("ayudas de la ficha", () => {
  it("el tipo se escribe sin ceros de más", () => {
    expect(formatRate(23500)).toBe("2,35 %");
    expect(formatRate(30000)).toBe("3 %");
    expect(formatRate(0)).toBe("0 %");
    expect(formatRate(12345)).toBe("1,2345 %");
  });

  it("un importe a la española, sin decimales de coma flotante", () => {
    expect(parseCents("5000")).toBe(500000);
    expect(parseCents("5.000")).toBe(500000);
    expect(parseCents("5.000,5")).toBe(500050);
    expect(parseCents("2000,50")).toBe(200050);
    expect(parseCents("12.5")).toBe(1250);
    expect(parseCents("0")).toBe(0);
    for (const malo of ["", "mucho", "5.00.0", "1,234", "1.2345", "-3"])
      expect(parseCents(malo)).toBeNull();
  });

  it("la gráfica agrupa por año y su resumen dice lo que queda, hasta cuándo y los intereses", () => {
    const d = fichaPrestamo() as never;
    expect(yearlyBars((d as D).rows as never)).toEqual([
      { year: "2026", principalCents: 360000, interestCents: 40000 },
      { year: "2027", principalCents: 240000, interestCents: 20000 },
    ]);
    const texto = plain(chartSummary(d));
    expect(texto).toContain("Quedan 4.200 € hasta febrero de 2027");
    expect(texto).toContain("llevas pagados 200 € de intereses");
    expect(texto).toContain("te quedan 400 €");
    expect(
      plain(
        chartSummary(
          fichaPrestamo({ interestPaidCents: 0, interestLeftCents: 0, endsOn: null }) as never,
        ),
      ),
    ).toBe("Quedan 4.200 €. Este préstamo no tiene intereses.");
  });

  it("el content-desc de una fila dice la cuota, la fecha, el reparto y el estado", () => {
    const rows = (fichaPrestamo() as D).rows as never as Array<Parameters<typeof rowLabel>[0]>;
    expect(plain(rowLabel(rows[0] as never, true))).toBe(
      "Cuota 1, 30/09/2026, 1.000,00 €, capital 900,00 €, intereses 100,00 €, pagada",
    );
    expect(rowLabel(rows[2] as never, false)).toContain("próxima");
    expect(rowLabel(rows[2] as never, false)).not.toContain("intereses");
    expect(rowLabel(rows[3] as never, true)).toContain("pendiente");
  });
});

describe("LoanScreen: la ficha en el móvil (H9, H15)", () => {
  it("mientras carga, esqueletos y la flecha para volver", () => {
    render(
      <LoanScreen
        cargar={() => new Promise(() => undefined)}
        simular={vi.fn()}
        onBack={() => undefined}
        onOpenWorth={() => undefined}
        now={NOW}
      />,
    );
    expect(screen.getByLabelText("Cargando el préstamo")).toBeTruthy();
  });

  it("lo que debes, lo pagado, cuota, tipo, intereses y la gráfica con su resumen como content-desc", async () => {
    pintar();
    await waitFor(() => hasText("Lo que debes"));
    expect(hasText("Hipoteca de prueba").length).toBeGreaterThan(0);
    expect(hasText("Quedan 4 cuotas").length + hasPart("Quedan 4 cuotas").length).toBeGreaterThan(
      0,
    );
    expect(plain(screen.getByTestId("barra-pagado").getAttribute("aria-label"))).toBe(
      "Devuelto el 30 %",
    );
    expect(hasText("Intereses pagados").length).toBeGreaterThan(0);
    expect(hasText("2,35 %").length).toBeGreaterThan(0);
    const grafica = screen.getByTestId("grafica-capital-intereses");
    expect(plain(grafica.getAttribute("aria-label"))).toContain(
      "Quedan 4.200 € hasta febrero de 2027",
    );
    expect(hasPart("se hace en la web del PC").length).toBeGreaterThan(0);
  });

  it("«Todas las cuotas» no está en la ficha: abre su hoja, con «Pagada», «Próxima» y lo que queda", async () => {
    pintar();
    await waitFor(() => hasText("Lo que debes"));
    expect(screen.queryByLabelText(/^Cuota 3,/)).toBeNull();
    fireEvent.click(screen.getByText("Todas las cuotas"));
    await waitFor(() => screen.getByLabelText(/^Cuota 3,/));
    expect(hasText("Pagada").length).toBe(2);
    expect(hasText("Próxima").length).toBe(1);
    expect(hasPart("quedan 3.300,00 €").length).toBe(1);
  });

  it("una hipoteca larga empieza cerca de la próxima y se alarga por tandas", async () => {
    const base = (fichaPrestamo() as D).rows[0] as Record<string, unknown>;
    const rows = Array.from({ length: 120 }, (_, i) => ({
      ...base,
      n: i + 1,
      paid: i < 10,
      next: i === 10,
    }));
    pintar(fichaPrestamo({ rows }) as D);
    fireEvent.click(await screen.findByText("Todas las cuotas"));
    await waitFor(() => screen.getByLabelText(/^Cuota 11,/));
    expect(screen.queryByLabelText(/^Cuota 8,/)).toBeNull();
    expect(screen.getAllByLabelText(/^Cuota \d+,/)).toHaveLength(48);
    fireEvent.click(screen.getByText("Ver las 8 anteriores"));
    expect(screen.getByLabelText(/^Cuota 1,/)).toBeTruthy();
    fireEvent.click(screen.getByText("Ver más cuotas"));
    expect(hasText("Quedan 16 más.").length).toBe(1);
    fireEvent.click(screen.getByText("Ver más cuotas"));
    expect(screen.getByLabelText(/^Cuota 120,/)).toBeTruthy();
    expect(screen.queryByText("Ver más cuotas")).toBeNull();
  });

  it("un préstamo sin intereses no enseña intereses ni gráfica y dice «sin intereses»", async () => {
    const libre = fichaPrestamo({
      rateE6: 0,
      interestPaidCents: 0,
      interestLeftCents: 0,
      rows: (fichaPrestamo() as D).rows.map((r) => ({ ...r, interestCents: 0 })),
    });
    pintar(libre as D);
    await waitFor(() => hasText("Tipo 0 % sin intereses"));
    expect(screen.queryByTestId("grafica-capital-intereses")).toBeNull();
    expect(screen.queryByText("Intereses pagados")).toBeNull();
    fireEvent.click(screen.getByText("Todas las cuotas"));
    await waitFor(() => screen.getByLabelText(/^Cuota 3,/));
    expect(screen.queryByText(/ · intereses/)).toBeNull();
  });

  it("préstamo compartido: «tu parte» y el aviso de la devolución pendiente con su nombre", async () => {
    pintar(
      fichaPrestamo({
        sharePct: 50,
        compensation: { name: "Marta", monthPending: "2026-11", lastOn: null, lastCents: null },
      }) as D,
    );
    await waitFor(() => hasPart("tu parte: 50 %"));
    expect(hasText("Marta aún no ha pasado su parte de noviembre").length).toBeGreaterThan(0);
  });

  it("solo la deuda de la vivienda enlaza a ella (024)", async () => {
    const { onBack, onOpenWorth } = pintar(fichaPrestamo({ securesHome: true }) as D);
    fireEvent.click(await screen.findByText("Ver la vivienda"));
    expect(onOpenWorth).toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    cleanup();
    pintar(fichaPrestamo() as D);
    await waitFor(() => hasText("Lo que debes"));
    expect(screen.queryByText(/vivienda/i)).toBeNull();
  });

  it("sin saldo puesto: lo dice, que se pone en la web, y no hay simulador ni «0 €»", async () => {
    pintar(fichaPrestamo({ pendingCents: null, myPendingCents: null }) as D);
    await waitFor(() => hasPart("Aún no me has dicho cuánto queda por pagar"));
    expect(hasText("El saldo se pone en la web del PC.").length).toBeGreaterThan(0);
    expect(screen.queryByText("¿Y si amortizo?")).toBeNull();
    expect(screen.queryByText("Lo que debes")).toBeNull();
  });

  it("pagado: «Lo que debías», «Pagado el…», 100 % y la banda de que ya no está en Debo", async () => {
    pintar(
      fichaPrestamo({
        pendingCents: 0,
        myPendingCents: 0,
        paidPct: 100,
        closedOn: "2026-11-05",
        rows: (fichaPrestamo() as D).rows.map((r) => ({ ...r, paid: true, next: false })),
      }) as D,
    );
    await waitFor(() => hasText("Lo que debías"));
    expect(hasPart("Pagado el 05/11/2026").length).toBeGreaterThan(0);
    expect(plain(screen.getByTestId("barra-pagado").getAttribute("aria-label"))).toBe(
      "Devuelto el 100 %",
    );
    expect(hasPart("ya no aparece en Debo").length).toBeGreaterThan(0);
    expect(screen.queryByText("¿Y si amortizo?")).toBeNull();
  });

  it("pagado sin fecha de cierre usa la de la última cuota, y sin ninguna, hoy", async () => {
    const todas = (fichaPrestamo() as D).rows.map((r) => ({ ...r, paid: true, next: false }));
    pintar(fichaPrestamo({ pendingCents: 0, paidPct: 100, rows: todas }) as D);
    await waitFor(() => hasPart("Pagado el 26/02/2027"));
    cleanup();
    pintar(fichaPrestamo({ pendingCents: 0, paidPct: 100, rows: [] }) as D);
    await waitFor(() => hasPart("Pagado el 12/11/2026"));
  });

  it("el servidor dice que no: la causa y «Reintentar»; «Patrimonio» vuelve", async () => {
    const cargar = vi
      .fn()
      .mockResolvedValueOnce(mal("No existe el préstamo hipoteca."))
      .mockResolvedValue(ok(fichaPrestamo()));
    const { onBack } = pintar(cargar);
    await waitFor(() => hasPart("(No existe el préstamo hipoteca.)"));
    fireEvent.click(screen.getByText("Volver"));
    expect(onBack).toHaveBeenCalled();
    fireEvent.click(screen.getByText("Reintentar"));
    await waitFor(() => hasText("Lo que debes"));
    expect(cargar).toHaveBeenCalledTimes(2);
  });

  it("si pedir lanza, sale el error con su causa", async () => {
    pintar(async () => {
      throw new Error("Se cayó.");
    });
    await waitFor(() => hasPart("(Se cayó.)"));
    cleanup();
    pintar(async () => {
      throw "texto suelto";
    });
    await waitFor(() => hasPart("(texto suelto)"));
  });
});

describe("LoanScreen: el simulador, en su hoja (H10)", () => {
  const abrir = async (simular?: (r: unknown) => Promise<Result<never>>) => {
    const c = pintar(fichaPrestamo() as D, simular);
    await waitFor(() => screen.getByText("¿Y si amortizo?"));
    fireEvent.click(screen.getByText("¿Y si amortizo?"));
    const campo = await screen.findByLabelText("Importe a amortizar en euros");
    return { ...c, campo };
  };
  const escribir = (campo: HTMLElement, valor: string) =>
    fireEvent.change(campo, { target: { value: valor } });

  it("al abrirlo pide un importe y no calcula hasta tenerlo", async () => {
    const { sim } = await abrir();
    expect(hasText("Escribe un importe para ver qué pasaría.").length).toBeGreaterThan(0);
    expect(hasText("Solo es un cálculo: no apunto nada.").length).toBeGreaterThan(0);
    expect(sim).not.toHaveBeenCalled();
  });

  it("con importe compara, dice «Te ahorras…» con su content-desc y la comisión como máximo", async () => {
    const { sim, campo } = await abrir();
    escribir(campo, "5000");
    await waitFor(() => screen.getByTestId("ahorro"));
    expect(sim).toHaveBeenCalledWith({
      amountCents: 500000,
      on: "2026-11-30",
      mode: "REDUCE_TERM",
    });
    expect(plain(screen.getByTestId("ahorro").getAttribute("aria-label"))).toBe(
      "Te ahorras 120 € en intereses, menos intereses",
    );
    expect(hasText("1 cuota menos.").length).toBeGreaterThan(0);
    expect(hasPart("como mucho 25 €").length).toBeGreaterThan(0);
  });

  it("cambiar a «Bajar la cuota» vuelve a calcular con ese modo", async () => {
    const { sim, campo } = await abrir();
    escribir(campo, "1000");
    await waitFor(() => screen.getByTestId("ahorro"));
    fireEvent.click(screen.getByText("Bajar la cuota"));
    await waitFor(() =>
      expect(sim).toHaveBeenLastCalledWith({
        amountCents: 100000,
        on: "2026-11-30",
        mode: "REDUCE_PAYMENT",
      }),
    );
  });

  it("más que lo que debes: «queda pagado»; mal escrito avisa sin llamar", async () => {
    const { sim, campo } = await abrir(async () => ok(simulacion({ paysOff: true, after: null })));
    escribir(campo, "mucho");
    expect(hasPart("Escribe un importe, por ejemplo").length).toBeGreaterThan(0);
    expect(sim).not.toHaveBeenCalled();
    escribir(campo, "99999");
    await waitFor(() => hasText("Si pagas todo, el préstamo queda pagado."));
  });

  it("sin comisión no la nombra; con comisión exacta no dice «como mucho»; y sin cuotas ahorradas no lo dice", async () => {
    let respuesta: Result<never> = ok(simulacion({ feeCents: 0 }));
    const { campo } = await abrir(async () => respuesta);
    escribir(campo, "1000");
    await waitFor(() => screen.getByTestId("ahorro"));
    expect(screen.queryByText(/Comisión por amortizar/)).toBeNull();
    respuesta = ok(simulacion({ feeCents: 2500, feeIsMax: false, installmentsSaved: 0 }));
    escribir(campo, "1001");
    await waitFor(() => hasPart("Comisión por amortizar: 25 €."));
    expect(screen.queryByText(/cuotas? menos/)).toBeNull();
  });

  it("un error del servidor o una excepción se enseñan y limpian el resultado", async () => {
    let respuesta: () => Promise<Result<never>> = async () => mal("La fecha no vale.");
    const { campo } = await abrir(() => respuesta());
    escribir(campo, "1000");
    await waitFor(() => hasText("La fecha no vale."));
    respuesta = async () => {
      throw new Error("Sin red.");
    };
    escribir(campo, "1001");
    await waitFor(() => hasText("Sin red."));
    respuesta = async () => {
      throw "suelto";
    };
    escribir(campo, "1002");
    await waitFor(() => hasText("suelto"));
    await act(async () => undefined);
  });

  it("un préstamo sin cuota próxima no calcula", async () => {
    const hecho = fichaPrestamo({
      rows: (fichaPrestamo() as D).rows.map((r) => ({ ...r, next: false })),
    });
    const sim = vi.fn();
    render(
      <LoanScreen
        cargar={async () => ok(hecho)}
        simular={sim as never}
        onBack={() => undefined}
        onOpenWorth={() => undefined}
        now={NOW}
      />,
    );
    await waitFor(() => screen.getByText("¿Y si amortizo?"));
    fireEvent.click(screen.getByText("¿Y si amortizo?"));
    escribir(await screen.findByLabelText("Importe a amortizar en euros"), "1000");
    await act(async () => undefined);
    expect(sim).not.toHaveBeenCalled();
  });
});
