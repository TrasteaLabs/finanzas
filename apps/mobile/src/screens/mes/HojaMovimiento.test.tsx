import { ENTRY_TEXTS } from "@finanzas/panel";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-blur", () => ({ BlurView: () => null, BlurTargetView: () => null }));
vi.mock("@expo/ui/jetpack-compose", () => ({
  Host: ({ children }: { children?: unknown }) => children ?? null,
  RNHostView: ({ children }: { children?: unknown }) => children ?? null,
  ModalBottomSheet: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("expo-haptics", () => ({ selectionAsync: () => Promise.resolve() }));
vi.mock("react-native-svg", () => {
  const vacio = () => null;
  return { default: vacio, Svg: vacio, Path: vacio, Line: vacio, Circle: vacio };
});

import { MANUAL_TRANSFER_NOTE, setAmountsHidden, spoken } from "@finanzas/panel";
import { categorias, detalleMes, entry, movimiento, regla } from "../../home/fixtures";
import type { Result } from "../../http";
import { MesScreen } from "../MesScreen";
import { HojaMovimiento, type HojaMovimientoApi, nombreCategoria } from "./HojaMovimiento";

/** La hoja de un movimiento en el móvil (015). Datos inventados; nada va al servidor real. */
const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");
const ok = <T,>(data: T): Result<T> => ({ ok: true, data });
const rechazo = (message: string) => ({ ok: false, error: { kind: "REJECTED", message } }) as const;

function api(over: Partial<Record<keyof HojaMovimientoApi, unknown>> = {}) {
  const base = {
    getEntry: vi.fn(async () => ok(movimiento())),
    getCategories: vi.fn(async () => ok({ categories: categorias })),
    getMerchantImpact: vi.fn(async () =>
      ok({ merchant: "CENA INVENTADA", others: 3, manual: 1, ruleId: "r1" }),
    ),
    patchEntry: vi.fn(async () => ok({ appliedCount: 3, rule: null })),
    getRuleImpact: vi.fn(async () => ok({ rule: regla, entries: 4 })),
    recategorizeRule: vi.fn(async () => ok({ rule: regla, changed: 4 })),
    deleteRule: vi.fn(async () => ok({ ok: true })),
    getRefundCandidates: vi.fn(async () => ok({ remainingCents: 0, candidates: [] })),
    createRefund: vi.fn(async () => ok({})),
    deleteRefund: vi.fn(async () => ok({ ok: true })),
    getTransferCandidates: vi.fn(async () => ok({ candidates: [] })),
    markTransfer: vi.fn(async () => ok(movimiento())),
    unmarkTransfer: vi.fn(async () => ok(movimiento())),
    confirmTransfer: vi.fn(async () => ok({})),
    rejectTransfer: vi.fn(async () => ok({})),
    setExcluded: vi.fn(async () => ok(movimiento())),
    createBill: vi.fn(async () => ok({ name: "CENA INVENTADA" })),
    ...over,
  };
  return base as typeof base & HojaMovimientoApi;
}

function abrir(a: HojaMovimientoApi, onChanged = vi.fn()) {
  render(
    <HojaMovimiento
      api={a}
      entryId="e1"
      cuenta={() => "Cuenta inventada"}
      onClose={() => undefined}
      onChanged={onChanged}
    />,
  );
  return onChanged;
}

beforeEach(() => {
  Object.assign(AccessibilityInfo, { isReduceTransparencyEnabled: () => Promise.resolve(false) });
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
});
afterEach(cleanup);

/** Abre una de las filas plegadas de la hoja (024). */
async function desplegar(titulo: string) {
  fireEvent.click(await screen.findByRole("button", { name: titulo }));
}

describe("la hoja de un movimiento (015)", () => {
  it("dice la categoría con su madre, por qué y la regla con cuántos usa", async () => {
    abrir(api());
    const hoja = plain((await screen.findByTestId("hoja-movimiento")).textContent);
    expect(hoja).toContain("8 nov · Cuenta inventada");
    await waitFor(() => expect(screen.getByText("Comida › Restaurantes")).toBeTruthy());
    await desplegar(ENTRY_TEXTS.sections.rule);
    expect(plain((await screen.findByTestId("la-regla")).textContent)).toContain(
      "«CENA INVENTADA» → Restaurantes · la usan 4 movimientos.",
    );
  });

  it("«solo este»: no crea regla ni toca los demás, y la hoja sigue abierta con el cambio", async () => {
    const a = api();
    const onChanged = abrir(a);
    fireEvent.click(await screen.findByText("Cambiar la categoría"));
    // Solo las de gasto para un cargo: «Nómina» (ingreso) no se ofrece.
    fireEvent.click(await screen.findByLabelText("Ocio"));
    expect(screen.queryByLabelText("Nómina")).toBeNull();
    fireEvent.click(screen.getByText("Guardar"));
    await waitFor(() =>
      expect(a.patchEntry).toHaveBeenCalledWith("e1", {
        categoryId: "ocio",
        createRule: false,
        allOfMerchant: false,
      }),
    );
    expect((await screen.findByTestId("hoja-hecho")).textContent).toBe(
      "Ahora es «Ocio». Solo este: la regla no cambia.",
    );
    expect(onChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(a.getEntry).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("hoja-movimiento")).toBeTruthy();
  });

  it("«todos los de <comercio>» dice cuántos antes y manda la regla con todo el comercio", async () => {
    const a = api();
    abrir(a);
    fireEvent.click(await screen.findByText("Cambiar la categoría"));
    fireEvent.click(await screen.findByLabelText("Ocio"));
    const todos = await screen.findByLabelText(
      "Todos los de CENA INVENTADA (3 más; 1 puestos a mano no se tocan)",
    );
    fireEvent.click(todos);
    fireEvent.click(screen.getByText("Guardar"));
    await waitFor(() =>
      expect(a.patchEntry).toHaveBeenCalledWith("e1", {
        categoryId: "ocio",
        createRule: true,
        allOfMerchant: true,
      }),
    );
    expect((await screen.findByTestId("hoja-hecho")).textContent).toBe(
      "«Ocio» para este y 3 más de CENA INVENTADA.",
    );
  });

  it("sin comercio legible solo cabe «solo este»", async () => {
    abrir(
      api({
        getMerchantImpact: vi.fn(async () =>
          ok({ merchant: null, others: 0, manual: 0, ruleId: null }),
        ),
      }),
    );
    fireEvent.click(await screen.findByText("Cambiar la categoría"));
    fireEvent.click(await screen.findByLabelText("Ocio"));
    await screen.findByText("Solo este movimiento");
    expect(screen.queryByText(/^Todos los de/)).toBeNull();
  });

  it("cambiar la regla dice a cuántos toca y los cambia; quitarla avisa de que conservan la suya", async () => {
    const a = api();
    abrir(a);
    await desplegar(ENTRY_TEXTS.sections.rule);
    await screen.findByTestId("la-regla");
    fireEvent.click(screen.getByText("Cambiar la regla"));
    expect(
      screen.getByText("Cambiará los 4 movimientos que puso esta regla; los puestos a mano, no."),
    ).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Ocio"));
    fireEvent.click(screen.getByText("Cambiar 4"));
    await waitFor(() => expect(a.recategorizeRule).toHaveBeenCalledWith("r1", "ocio"));
    expect((await screen.findByTestId("hoja-hecho")).textContent).toBe(
      "La regla va ahora a «Ocio»: 4 cambiados.",
    );

    fireEvent.click(await screen.findByText("Quitar la regla"));
    expect(
      screen.getByText(
        "Los 4 movimientos conservan su categoría; los nuevos de este comercio volverán a preguntar.",
      ),
    ).toBeTruthy();
    const quitar = screen.getAllByText("Quitar la regla");
    fireEvent.click(quitar[quitar.length - 1] as HTMLElement);
    await waitFor(() => expect(a.deleteRule).toHaveBeenCalledWith("r1"));
    expect((await screen.findByTestId("hoja-hecho")).textContent).toBe("Regla quitada.");
  });

  it("una devolución que el servidor rechaza enseña su frase tal cual y no cambia nada", async () => {
    const ingreso = { ...entry("e9", "2026-11-10", "BIZUM INVENTADO", 9000), categoryId: null };
    const gasto = entry("e1", "2026-11-08", "CENA INVENTADA", -4000);
    const a = api({
      getEntry: vi.fn(async () =>
        ok(movimiento({ ...ingreso, ruleId: null, categorySource: null })),
      ),
      getRefundCandidates: vi.fn(async () =>
        ok({
          remainingCents: 9000,
          candidates: [{ entry: gasto, share: "HALF", remainingCents: 4000 }],
        }),
      ),
      createRefund: vi.fn(async () =>
        rechazo("La devolución pasa de lo que le queda al gasto (40,00 €)."),
      ),
    });
    const onChanged = abrir(a);
    await desplegar(ENTRY_TEXTS.sections.link);
    fireEvent.click(await screen.findByText("Es la devolución de un gasto"));
    expect(await screen.findByText("8 nov · −40,00 € · es la mitad")).toBeTruthy();
    fireEvent.click(screen.getByText("Atar"));
    expect(
      await screen.findByText("La devolución pasa de lo que le queda al gasto (40,00 €)."),
    ).toBeTruthy();
    expect(a.createRefund).toHaveBeenCalledWith({ incomeEntryId: "e9", expenseEntryId: "e1" });
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.queryByTestId("hoja-hecho")).toBeNull();
  });

  it("las devoluciones atadas se desatan", async () => {
    const a = api({
      getEntry: vi.fn(async () =>
        ok(
          movimiento({
            reimbursedCents: 2000,
            reimbursements: [
              {
                id: "rb1",
                cents: 2000,
                other: {
                  id: "e9",
                  description: "BIZUM INVENTADO",
                  effectiveDate: "2026-11-10",
                  amountCents: 2000,
                },
              },
            ],
          }),
        ),
      ),
    });
    abrir(a);
    expect(plain((await screen.findByTestId("hoja-movimiento")).textContent)).toContain(
      "le devolvieron 20,00 €",
    );
    fireEvent.click(screen.getByLabelText("Desatar la devolución de 20,00 €"));
    await waitFor(() => expect(a.deleteRefund).toHaveBeenCalledWith("rb1"));
    expect((await screen.findByTestId("hoja-hecho")).textContent).toBe(
      "Desatado: las cifras vuelven a contarlo entero y recupera su categoría.",
    );
  });

  it("un traspaso que no se marcó a mano (préstamo, fondo, pareja confirmada) no se desmarca aquí", async () => {
    const a = api({
      getEntry: vi.fn(async () =>
        ok(movimiento({ type: "TRANSFER", explanation: "Cuota del préstamo inventado." })),
      ),
    });
    abrir(a);
    await screen.findByTestId("hoja-movimiento");
    expect(screen.queryByText("No es un traspaso")).toBeNull();
    expect(screen.queryByText("Es un traspaso entre mis cuentas")).toBeNull();
    // Un traspaso no es gasto: ni categoría ni recibo.
    expect(screen.queryByText("Cambiar la categoría")).toBeNull();
    expect(screen.queryByText("Convertir en recibo")).toBeNull();
  });

  it("el traspaso marcado a mano sí se desmarca; un gasto se marca como traspaso", async () => {
    const a = api({
      getEntry: vi.fn(async () =>
        ok(movimiento({ type: "TRANSFER", explanation: MANUAL_TRANSFER_NOTE })),
      ),
    });
    abrir(a);
    fireEvent.click(await screen.findByText("No es un traspaso"));
    await waitFor(() => expect(a.unmarkTransfer).toHaveBeenCalledWith("e1"));
    cleanup();

    const b = api();
    abrir(b);
    await desplegar(ENTRY_TEXTS.sections.link);
    fireEvent.click(await screen.findByText("Es un traspaso entre mis cuentas"));
    // Sin otra pata posible, lo dice y deja marcar solo este.
    await screen.findByText(/No hay en tus otras cuentas/);
    fireEvent.click(screen.getByText("Solo este: la otra cuenta no está en la app"));
    await waitFor(() => expect(b.markTransfer).toHaveBeenCalledWith("e1", undefined));
    expect((await screen.findByTestId("hoja-hecho")).textContent).toContain(
      "Marcado como traspaso",
    );
  });

  it("convertir en recibo con su periodo", async () => {
    const a = api();
    abrir(a);
    await desplegar(ENTRY_TEXTS.sections.bill);
    fireEvent.click(await screen.findByText("Trimestral"));
    fireEvent.click(screen.getByText("Convertir en recibo"));
    await waitFor(() =>
      expect(a.createBill).toHaveBeenCalledWith({ entryId: "e1", period: "QUARTERLY" }),
    );
    expect((await screen.findByTestId("hoja-hecho")).textContent).toBe(
      "«CENA INVENTADA» ya es un recibo.",
    );
  });

  it("en modo privado, la línea de la fecha con lo devuelto se lee sin puntos", async () => {
    setAmountsHidden(true);
    try {
      abrir(api({ getEntry: vi.fn(async () => ok(movimiento({ reimbursedCents: 2000 }))) }));
      await screen.findByTestId("hoja-movimiento");
      const linea = screen.getByText(/le devolvieron/);
      expect(linea.getAttribute("aria-label")).toBe(spoken(linea.textContent ?? ""));
      expect(linea.getAttribute("aria-label")).not.toContain("•");
    } finally {
      setAmountsHidden(false);
    }
  });

  it("020: un gasto ve solo las de gasto, en sus dos niveles y sin escribir", async () => {
    abrir(api());
    fireEvent.click(await screen.findByText("Cambiar la categoría"));
    expect(await screen.findByLabelText("Comida › Restaurantes")).toBeTruthy();
    expect(screen.getByLabelText("Comida › Supermercado")).toBeTruthy();
    expect(screen.getByLabelText("Ocio")).toBeTruthy();
    expect(screen.queryByLabelText("Nómina")).toBeNull();
    expect(screen.queryByText("De ingreso")).toBeNull();
    // Escribir acorta la lista (sin acentos ni mayúsculas).
    fireEvent.change(screen.getByLabelText("Buscar categoría"), { target: { value: "SUPER" } });
    expect(screen.queryByLabelText("Ocio")).toBeNull();
    expect(screen.getByLabelText("Comida › Supermercado")).toBeTruthy();
  });

  it("020: un ingreso ve primero las de ingreso y, aparte, las de gasto como devolución", async () => {
    const ingreso = { ...entry("e9", "2026-11-10", "BIZUM INVENTADO", 900), categoryId: null };
    const a = api({
      getEntry: vi.fn(async () =>
        ok(movimiento({ ...ingreso, ruleId: null, categorySource: null })),
      ),
    });
    abrir(a);
    fireEvent.click(await screen.findByText("Cambiar la categoría"));
    expect(await screen.findByText("De ingreso")).toBeTruthy();
    expect(screen.getByText("Es la devolución de un gasto de…")).toBeTruthy();
    expect(screen.getByLabelText("Nómina")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Ocio"));
    fireEvent.click(screen.getByText("Guardar"));
    await waitFor(() =>
      expect(a.patchEntry).toHaveBeenCalledWith("e9", {
        categoryId: "ocio",
        createRule: false,
        allOfMerchant: false,
      }),
    );
  });

  it("020: un ingreso con categoría de gasto dice que resta de ese gasto", async () => {
    const ingreso = { ...entry("e9", "2026-11-10", "BIZUM INVENTADO", 900), categoryId: "ocio" };
    abrir(api({ getEntry: vi.fn(async () => ok(movimiento({ ...ingreso, ruleId: null }))) }));
    expect(await screen.findByText("Resta del gasto en «Ocio».")).toBeTruthy();
  });

  it("020: atado como devolución lleva la del gasto y no se cambia aquí", async () => {
    const ingreso = { ...entry("e9", "2026-11-10", "BIZUM INVENTADO", 900) };
    abrir(
      api({
        getEntry: vi.fn(async () =>
          ok(
            movimiento({
              ...ingreso,
              categoryId: "restaurantes",
              categoryFromEntryId: "e1",
              ruleId: null,
              categorySource: null,
              reimbursements: [
                {
                  id: "rb1",
                  cents: 900,
                  other: {
                    id: "e1",
                    description: "CENA INVENTADA",
                    effectiveDate: "2026-11-08",
                    amountCents: -4000,
                  },
                },
              ],
            }),
          ),
        ),
      }),
    );
    expect(await screen.findByText(/La lleva del gasto al que está atado/)).toBeTruthy();
    expect(screen.queryByText("Cambiar la categoría")).toBeNull();
    expect(screen.getByText("Desatar")).toBeTruthy();
    // Atado no se deja fuera del análisis: primero se desata.
    expect(screen.queryByText("Dejar fuera del análisis")).toBeNull();
  });

  it("020: un traspaso se marca con su otra pata (las dos a la vez)", async () => {
    const otra = { ...entry("e5", "2026-11-09", "TRASPASO INVENTADO", 4000), accountId: "ahorro" };
    const a = api({ getTransferCandidates: vi.fn(async () => ok({ candidates: [otra] })) });
    abrir(a);
    await desplegar(ENTRY_TEXTS.sections.link);
    fireEvent.click(await screen.findByText("Es un traspaso entre mis cuentas"));
    expect(await screen.findByText(/Cuál es el otro movimiento/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Marcar los dos: este y TRASPASO INVENTADO"));
    await waitFor(() => expect(a.markTransfer).toHaveBeenCalledWith("e1", "e5"));
    expect((await screen.findByTestId("hoja-hecho")).textContent).toBe(
      "Marcados los dos como un traspaso entre tus cuentas.",
    );
  });

  it("020: en un traspaso propuesto la hoja lo dice y se decide ahí", async () => {
    const a = api({
      getEntry: vi.fn(async () =>
        ok(
          movimiento({
            pendingTransfer: {
              id: "tc1",
              other: {
                id: "e5",
                description: "TRASPASO INVENTADO",
                effectiveDate: "2026-11-09",
                amountCents: 4000,
                accountId: "ahorro",
              },
            },
          }),
        ),
      ),
    });
    abrir(a);
    expect(await screen.findByText(/Parece un traspaso entre tus cuentas/)).toBeTruthy();
    expect(screen.queryByText("Cambiar la categoría")).toBeNull();
    fireEvent.click(screen.getByText("Sí, es un traspaso"));
    await waitFor(() => expect(a.confirmTransfer).toHaveBeenCalledWith("tc1"));
    expect((await screen.findByTestId("hoja-hecho")).textContent).toBe(
      "Confirmado: es un traspaso entre tus cuentas.",
    );
  });

  it("020: dejar fuera del análisis y volver a contarlo", async () => {
    const a = api();
    abrir(a);
    await desplegar(ENTRY_TEXTS.sections.analysis);
    fireEvent.click(await screen.findByText("Dejar fuera del análisis"));
    await waitFor(() => expect(a.setExcluded).toHaveBeenCalledWith("e1", true));
    expect((await screen.findByTestId("hoja-hecho")).textContent).toBe(
      "Fuera del análisis: ya no cuenta en las cifras del mes.",
    );
    cleanup();

    const b = api({
      getEntry: vi.fn(async () => ok(movimiento({ excludedFromAnalysis: true }))),
    });
    abrir(b);
    expect(await screen.findByText("Fuera del análisis")).toBeTruthy();
    fireEvent.click(screen.getByText("Volver a contarlo"));
    await waitFor(() => expect(b.setExcluded).toHaveBeenCalledWith("e1", false));
  });

  it("nombreCategoria: sin categoría, sin madre y una que ya no existe", () => {
    expect(nombreCategoria(null, categorias)).toBe("Sin categoría");
    expect(nombreCategoria("ocio", categorias)).toBe("Ocio");
    expect(nombreCategoria("borrada", categorias)).toBe("borrada");
  });
});

describe("la hoja desde el detalle del mes (015)", () => {
  it("tocar un movimiento la abre; al guardar, el mes se vuelve a pedir sin cerrarla", async () => {
    const getMonth = vi.fn(async () => ok(detalleMes() as never));
    const hoja = api();
    const onChanged = vi.fn();
    render(
      <MesScreen
        api={{ getMonth, hoja }}
        mes="2026-11"
        onBack={() => undefined}
        onChanged={onChanged}
      />,
    );
    fireEvent.click(await screen.findByLabelText(/^Comida:/));
    fireEvent.click(screen.getByLabelText(/^CENA INVENTADA, 8 nov/));
    await desplegar(ENTRY_TEXTS.sections.analysis);
    fireEvent.click(await screen.findByText("Dejar fuera del análisis"));
    await waitFor(() => expect(getMonth).toHaveBeenCalledTimes(2));
    expect(onChanged).toHaveBeenCalledTimes(1);
    // Ni la hoja ni la categoría abierta se han ido: el mes no pasó por «cargando».
    expect(screen.getByTestId("hoja-movimiento")).toBeTruthy();
    expect(screen.getByTestId("mes-abierta-comida")).toBeTruthy();
  });

  it("020: los de fuera del análisis salen aparte, atenuados, y se abren para volver a contarlos", async () => {
    const getMonth = vi.fn(async () =>
      ok({
        ...detalleMes(),
        excluded: [
          {
            id: "e7",
            date: "2026-11-03",
            description: "RECARGA INVENTADA",
            accountId: "bbva",
            amountCents: -25000,
          },
        ],
      } as never),
    );
    const hoja = api();
    render(<MesScreen api={{ getMonth, hoja }} mes="2026-11" onBack={() => undefined} />);
    fireEvent.click(
      await screen.findByLabelText(/^RECARGA INVENTADA, 3 nov: −250,00 €, fuera del análisis/),
    );
    await waitFor(() => expect(hoja.getEntry).toHaveBeenCalledWith("e7"));
  });

  it("sin cliente de la hoja, los movimientos solo se leen", async () => {
    render(
      <MesScreen
        api={{ getMonth: async () => ok(detalleMes() as never) }}
        mes="2026-11"
        onBack={() => undefined}
      />,
    );
    fireEvent.click(await screen.findByLabelText(/^Comida:/));
    fireEvent.click(screen.getByLabelText(/^CENA INVENTADA, 8 nov/));
    expect(screen.queryByTestId("hoja-movimiento")).toBeNull();
  });
});
