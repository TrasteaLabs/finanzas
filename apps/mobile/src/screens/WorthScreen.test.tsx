import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccessibilityInfo, AppState } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { patrimonio, prestamo } from "../home/fixtures";
import type { Result } from "../http";
import { homeLabel, loanLabel, minus, plus, WorthScreen, worthLine } from "./WorthScreen";

// Lo nativo que no existe en el navegador: sin desenfoque ni háptica en los tests.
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

/** react-native-web normaliza los espacios: el fino (U+202F) puede llegar como uno normal. */
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");
const hasText = (text: string) =>
  screen.getAllByText((_, el) => el?.children.length === 0 && plain(el.textContent) === text);
const hasPart = (part: string) =>
  screen.getAllByText((_, el) => el?.children.length === 0 && plain(el.textContent).includes(part));

type W = ReturnType<typeof patrimonio>;
const ok = (w: W): Result<never> => ({ ok: true, data: w }) as never;
const mal = (message: string): Result<never> => ({
  ok: false,
  error: { kind: "OFFLINE", message },
});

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

async function pintar(cargar: () => Promise<Result<never>>) {
  const onFicha = vi.fn();
  render(<WorthScreen cargar={cargar as never} onFicha={onFicha} />);
  return { onFicha };
}

describe("ayudas de Patrimonio", () => {
  it("«+» para lo que tengo y «−» para lo que debo, sin ceros con signo", () => {
    expect(plus(100000)).toBe("+1.000 €".replace(" ", String.fromCharCode(0x202f)));
    expect(minus(100000)).toBe("−1.000 €".replace(" ", String.fromCharCode(0x202f)));
    expect(plus(-100000)).toBe("−1.000 €".replace(" ", String.fromCharCode(0x202f)));
    expect(minus(0)).toBe("0 €".replace(" ", String.fromCharCode(0x202f)));
  });

  it("la línea de datos: referencia y hora; sin neto anterior no hay referencia", () => {
    const line = worthLine(patrimonio() as never);
    expect(plain(line[0])).toBe("1.286 € más que el 31 oct");
    expect(line[1]).toBe("datos de las 07:02");
    expect(worthLine(patrimonio({ previousNetCents: null }) as never)).toHaveLength(1);
    expect(plain(worthLine(patrimonio({ previousNetCents: 12748210 }) as never)[0])).toBe(
      "igual que el 31 oct",
    );
    expect(plain(worthLine(patrimonio({ previousNetCents: 13000000 }) as never)[0])).toBe(
      "2.518 € menos que el 31 oct",
    );
  });

  it("el content-desc de una tarjeta de préstamo la lee entera; sin saldo, lo dice", () => {
    const frase = plain(loanLabel(prestamo() as never));
    expect(frase).toContain("Hipoteca de prueba, debes 142.518 €");
    expect(frase).toContain("Devuelto el 15 %");
    expect(frase).toContain("Quedan 254 cuotas");
    expect(frase).toContain("acaba el 31 ene 2048");
    expect(loanLabel(prestamo({ pendingCents: null }) as never)).toContain("No cuenta en Debo");
    expect(
      plain(
        loanLabel(
          prestamo({ sharePct: 50, pendingCents: 1_000_000, myPendingCents: 500_000 }) as never,
        ),
      ),
    ).toContain("debes 5.000 €, de 10.000 € en total");
    expect(loanLabel(prestamo({ endsOn: null }) as never)).not.toContain("acaba el");
  });
});

describe("WorthScreen: Patrimonio en el móvil (H13, H15)", () => {
  it("mientras carga, esqueletos y ningún «Cargando…» a la vista", () => {
    render(<WorthScreen cargar={() => new Promise(() => undefined)} onFicha={() => undefined} />);
    expect(screen.getByLabelText("Cargando Patrimonio")).toBeTruthy();
    expect(screen.queryByText(/Cargando…/)).toBeNull();
  });

  it("el neto y tres zonas: Cuentas, Inversiones y vivienda (con la fecha de cada dato) y Debo (013)", async () => {
    await pintar(async () => ok(patrimonio()));
    await waitFor(() => hasText("Debo −142.518 €"));
    expect(hasText("Cuentas +128.451 €").length).toBeGreaterThan(0);
    expect(hasText("Inversiones y vivienda +498.863 €").length).toBeGreaterThan(0);
    expect(screen.queryAllByText((_, el) => plain(el?.textContent).startsWith("Tengo +"))).toEqual(
      [],
    );
    expect(hasPart("1.286 € más que el 31 oct").length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/Hipoteca de prueba, debes 142.518/)).toBeTruthy();
    expect(hasText("valor del 14 mar").length).toBeGreaterThan(0);
    expect(hasPart("valor del 2 oct · ya es viejo").length).toBeGreaterThan(0);
    expect(hasText("Fondo de MyInvestor").length).toBeGreaterThan(0);
  });

  it("la barra «Pagado» lleva su content-desc y su valor", async () => {
    await pintar(async () => ok(patrimonio()));
    await waitFor(() => screen.getByTestId("barra-pagado"));
    const barra = screen.getByTestId("barra-pagado");
    expect(plain(barra.getAttribute("aria-label"))).toBe("Devuelto el 15 %");
    expect(barra.getAttribute("role")).toBe("progressbar");
  });

  it("tocar una tarjeta de préstamo abre su ficha", async () => {
    const { onFicha } = await pintar(async () => ok(patrimonio()));
    fireEvent.click(await screen.findByLabelText(/Hipoteca de prueba, debes/));
    expect(onFicha).toHaveBeenCalledWith("hipoteca");
  });

  it("sin préstamos: la frase, que el alta se hace en la web, y la vivienda sin valor no pone 0 €", async () => {
    await pintar(async () =>
      ok(
        patrimonio({
          loans: [],
          debtsCents: 0,
          assets: [
            {
              id: "home",
              kind: "HOME",
              name: "Vivienda",
              valueCents: null,
              asOf: null,
              stale: false,
              note: "Aún no me has dicho cuánto vale",
              loanIds: [],
              linkedPendingCents: null,
              ownedCents: null,
              ownedPct: null,
              ownedMissing: "LOAN",
            },
          ],
        }),
      ),
    );
    await waitFor(() => hasPart("Aún no me has contado tus deudas"));
    expect(hasPart("se dan de alta en la web del PC").length).toBeGreaterThan(0);
    expect(hasText("Aún no me has dicho cuánto vale").length).toBeGreaterThan(0);
    expect(
      hasPart("valores de la vivienda y de los PIAS se ponen en la web").length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(/0,00/)).toBeNull();
  });

  it("un préstamo sin saldo no cuenta en Debo y lo dice; los pagados se cuentan aparte y abren su ficha", async () => {
    const { onFicha } = await pintar(async () =>
      ok(
        patrimonio({
          loans: [prestamo({ pendingCents: null, myPendingCents: null })],
          missingPending: ["Hipoteca de prueba"],
          paidOff: [
            prestamo({
              id: "coche",
              name: "Coche",
              pendingCents: 0,
              paidPct: 100,
              closedOn: "2026-11-05",
            }),
          ],
        }),
      ),
    );
    await waitFor(() => hasPart("Hipoteca de prueba no cuenta en Debo"));
    expect(hasText("1 préstamo pagado").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText("Coche · pagado"));
    expect(onFicha).toHaveBeenCalledWith("coche");
  });

  it("varios sin saldo y varios pagados: en plural", async () => {
    await pintar(async () =>
      ok(
        patrimonio({
          loans: [
            prestamo({ pendingCents: null }),
            prestamo({ id: "b", name: "Otro", pendingCents: null }),
          ],
          missingPending: ["Hipoteca de prueba", "Otro"],
          paidOff: [
            prestamo({ id: "p1", name: "P1", pendingCents: 0 }),
            prestamo({ id: "p2", name: "P2", pendingCents: 0 }),
          ],
        }),
      ),
    );
    await waitFor(() => hasPart("Hipoteca de prueba, Otro no cuentan en Debo"));
    expect(hasText("2 préstamos pagados").length).toBeGreaterThan(0);
  });

  it("la vivienda estimada con el índice del INE dice de dónde sale (021)", async () => {
    const w = patrimonio();
    const home = w.assets.find((a) => a.kind === "HOME");
    Object.assign(home ?? {}, {
      valueCents: 23_000_000,
      asOf: "2026-06-30",
      estimatedQuarter: "2026T2",
    });
    await pintar(async () => ok(w));
    await waitFor(() =>
      hasText("Estimado con el índice de precios de vivienda del INE, 2.º trimestre de 2026"),
    );
  });

  it("préstamo compartido dice «tu parte»", async () => {
    await pintar(async () => ok(patrimonio({ loans: [prestamo({ sharePct: 50 })] })));
    await waitFor(() => hasPart("tu parte: 50 %"));
  });

  it("«El servidor de casa no contesta…» con la causa, y «Reintentar» vuelve a pedir", async () => {
    const cargar = vi
      .fn()
      .mockResolvedValueOnce(mal("No llego al servidor."))
      .mockResolvedValue(ok(patrimonio()));
    await pintar(cargar);
    await waitFor(() => hasPart("(No llego al servidor.)"));
    expect(hasText("El servidor de casa no contesta").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText("Reintentar"));
    await waitFor(() => hasText("Debo −142.518 €"));
    expect(cargar).toHaveBeenCalledTimes(2);
  });

  it("si pedir lanza, sale el error con su causa y no se queda en esqueletos", async () => {
    await pintar(async () => {
      throw new Error("Se cayó.");
    });
    await waitFor(() => hasPart("(Se cayó.)"));
    await act(async () => undefined);
    await pintar(async () => {
      throw "texto suelto";
    });
    await waitFor(() => hasPart("(texto suelto)"));
  });
});

/** La vivienda con su hipoteca vinculada (P9): vale 200.000 €, quedan 142.518 €, ya es tuyo el 29 %. */
const conVivienda = (
  over: Record<string, unknown> = {},
  loans = [prestamo({ securesHome: true })],
) => {
  const base = patrimonio();
  return patrimonio({
    loans,
    assets: base.assets.map((a) =>
      a.kind === "HOME"
        ? {
            ...a,
            valueCents: 20000000,
            loanIds: ["hipoteca"],
            linkedPendingCents: 14251800,
            ownedCents: 5748200,
            ownedPct: 29,
            ownedMissing: null,
            ...over,
          }
        : a,
    ),
  });
};

describe("WorthScreen: la vivienda y su hipoteca (P9)", () => {
  it("enseña lo que queda, lo que ya es tuyo y la barra con su palabra y su content-desc", async () => {
    await pintar(async () => ok(conVivienda()));
    await waitFor(() => screen.getByTestId("barra-vivienda"));
    expect(hasText("Queda de hipoteca").length).toBeGreaterThan(0);
    expect(hasText("Ya es tuyo").length).toBeGreaterThan(0);
    expect(hasText("−142.518 €").length).toBeGreaterThan(0);
    expect(hasText("+57.482 €").length).toBeGreaterThan(0);
    expect(hasText("ya es tuyo el 29 %").length).toBeGreaterThan(0);
    const barra = screen.getByTestId("barra-vivienda");
    expect(plain(barra.getAttribute("aria-label"))).toBe("ya es tuyo el 29 %");
    expect(barra.getAttribute("role")).toBe("progressbar");
    // La barra de la deuda sigue siendo una sola y distinta.
    expect(plain(screen.getByTestId("barra-pagado").getAttribute("aria-label"))).toBe(
      "Devuelto el 15 %",
    );
  });

  it("enlaza a la ficha de la hipoteca", async () => {
    const { onFicha } = await pintar(async () => ok(conVivienda()));
    fireEvent.click(await screen.findByText("Ver la hipoteca: Hipoteca de prueba"));
    expect(onFicha).toHaveBeenCalledWith("hipoteca");
  });

  it("la frase para el lector de pantalla y lo que falta, sin 0 €", () => {
    const home = (over: Record<string, unknown>) =>
      conVivienda(over).assets.find((a) => a.kind === "HOME") as never;
    const frase = plain(homeLabel(home({})));
    expect(frase).toContain("Queda de hipoteca 142.518 €");
    expect(frase).toContain("Ya es tuyo 57.482 €");
    expect(frase).toContain("ya es tuyo el 29 %");
    expect(homeLabel(home({ ownedMissing: "VALUE" }))).toMatch(/Pon cuánto vale la vivienda/);
    expect(homeLabel(home({ ownedMissing: "PENDING" }))).toMatch(/cuánto queda de la hipoteca/);
    expect(homeLabel(home({ ownedMissing: "LOAN" }))).toMatch(/Marca cuál de tus deudas/);
  });

  it("sin saldo, sin valor o sin deuda vinculada dice qué falta y no dibuja barra", async () => {
    for (const [missing, parte] of [
      ["VALUE", "Pon cuánto vale la vivienda"],
      ["PENDING", "Aún no me has dicho cuánto queda de la hipoteca"],
      ["LOAN", "Marca cuál de tus deudas es la hipoteca"],
    ] as const) {
      await pintar(async () =>
        ok(
          conVivienda({
            ownedMissing: missing,
            ownedCents: null,
            ownedPct: null,
            linkedPendingCents: null,
            loanIds: missing === "LOAN" ? [] : ["hipoteca"],
          }),
        ),
      );
      await waitFor(() => hasPart(parte));
      expect(screen.queryByTestId("barra-vivienda")).toBeNull();
      expect(screen.queryByText(/0,00/)).toBeNull();
      cleanup();
    }
  });
});

describe("Patrimonio: la zona «Cuentas» (013)", () => {
  const cuenta = (over: Record<string, unknown> = {}) => ({
    id: "personal",
    name: "Cuenta de prueba",
    type: "ASSET",
    imported: true,
    balanceCents: 100000,
    openingBalanceCents: 0,
    openingDate: "2026-01-01",
    lastMovementDate: "2026-11-06",
    ...over,
  });

  it("una fila por cuenta (sin el fondo), con lo previsto si lo hay; tocarla abre sus movimientos", async () => {
    const onCuenta = vi.fn();
    const cuentas = {
      accounts: [
        cuenta({ projection: { cents: 50000, plannedCount: 2 } }),
        cuenta({
          id: "tarjeta",
          name: "Tarjeta",
          balanceCents: -9547,
          lastMovementDate: null,
          imported: false,
        }),
        cuenta({ id: "myinvestor-fondo", name: "Fondo", marketValueCents: 1080000 }),
        // Los PIAS sin valor puesto no traen `marketValueCents`: van en Inversiones, no aquí.
        cuenta({ id: "bbva-pias", name: "PIAS de prueba" }),
      ],
    };
    render(
      <WorthScreen
        cargar={(async () => ok(patrimonio())) as never}
        cargarCuentas={(async () => ({ ok: true, data: cuentas })) as never}
        onCuenta={onCuenta}
        onFicha={() => undefined}
      />,
    );
    await waitFor(() => hasText("Cuenta de prueba"));
    expect(hasPart("hoy +1.000 €; esto tras 2 aportaciones previstas").length).toBe(1);
    expect(hasText("+500 €").length).toBeGreaterThan(0);
    expect(hasPart("sin importar").length).toBe(1);
    expect(hasText("−95 €").length).toBe(1);
    expect(screen.queryAllByText("Fondo")).toEqual([]);
    expect(screen.queryAllByText("PIAS de prueba")).toEqual([]);
    fireEvent.click(screen.getByText("Tarjeta"));
    expect(onCuenta).toHaveBeenCalledWith("tarjeta");
    expect(screen.queryByText(/movimientos se abren en la web/)).toBeNull();
  });

  it("al volver a la app pide otra vez sin vaciarse; si falla, se queda lo que había (023)", async () => {
    const oyentes: ((s: string) => void)[] = [];
    vi.spyOn(AppState, "addEventListener").mockImplementation(((
      _: string,
      f: (s: string) => void,
    ) => {
      oyentes.push(f);
      return { remove: () => undefined };
    }) as never);
    const cargar = vi.fn().mockResolvedValueOnce(ok(patrimonio())).mockResolvedValue(mal("no"));
    await pintar(cargar);
    await waitFor(() => hasText("Debo 142.518 €"));
    await act(async () => {
      for (const f of oyentes) f("active");
      expect(screen.queryByLabelText("Cargando Patrimonio")).toBeNull();
    });
    expect(cargar).toHaveBeenCalledTimes(2);
    hasText("Debo 142.518 €");
  });

  it("si las cuentas no llegan, queda la suma en una sola fila", async () => {
    render(
      <WorthScreen
        cargar={(async () => ok(patrimonio())) as never}
        cargarCuentas={(async () => mal("sin red")) as never}
        onFicha={() => undefined}
      />,
    );
    await waitFor(() => hasText("Cuentas +128.451 €"));
    expect(hasText("saldo de hoy").length).toBe(1);
  });
});
