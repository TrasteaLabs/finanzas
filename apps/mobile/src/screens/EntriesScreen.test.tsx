import { type EntryFilters, NO_ENTRY_FILTERS, setAmountsHidden } from "@finanzas/panel";
import type { EntriesResponse, EntrySummary } from "@finanzas/schema/api";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AccessibilityInfo } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { categories, entry } from "../review/fixtures";

// Lo nativo que no existe en el navegador.
vi.mock("expo-blur", () => ({ BlurView: () => null, BlurTargetView: () => null }));
vi.mock("expo-haptics", () => ({ notificationAsync: () => Promise.resolve() }));
vi.mock("react-native-svg", () => {
  const vacio = () => null;
  return { default: vacio, Svg: vacio, Path: vacio, Circle: vacio, Line: vacio };
});
vi.mock("@expo/ui/jetpack-compose", () => ({
  Host: ({ children }: { children?: unknown }) => children ?? null,
  RNHostView: ({ children }: { children?: unknown }) => children ?? null,
  ModalBottomSheet: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("./ReviewScreen", () => ({
  ReviewScreen: ({ onBack }: { onBack: () => void }) => (
    <button type="button" onClick={onBack} aria-label="Volver a Movimientos" />
  ),
}));
vi.mock("./mes/HojaMovimiento", async (original) => ({
  ...(await original<typeof import("./mes/HojaMovimiento")>()),
  HojaMovimiento: ({ entryId, onChanged }: { entryId: string; onChanged: () => void }) => (
    <button type="button" data-testid="hoja" onClick={onChanged}>
      {entryId}
    </button>
  ),
}));

import { EntriesScreen, type MovimientosApi } from "./EntriesScreen";

const mov = (id: string, over: Partial<EntrySummary> = {}): EntrySummary =>
  ({ ...entry(id, `COMPRA ${id}`, -1000), categoryId: "super", ...over }) as EntrySummary;
const pagina = (entries: EntrySummary[], over: Partial<EntriesResponse> = {}): EntriesResponse => ({
  entries,
  nextCursor: null,
  ...over,
});
const con = (f: Partial<EntryFilters>): EntryFilters => ({ ...NO_ENTRY_FILTERS, ...f });
const plano = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ");

function servidor(responde: (f: EntryFilters, cursor?: string) => EntriesResponse | Error) {
  const getEntries = vi.fn(async (f: EntryFilters, p: { limit: number; cursor?: string }) => {
    const r = responde(f, p.cursor);
    return r instanceof Error
      ? { ok: false, error: { kind: "OFFLINE", message: r.message } }
      : { ok: true, data: r };
  });
  const api = {
    getEntries,
    getAccounts: async () => ({
      ok: true,
      data: { accounts: [{ id: "bbva", name: "Cuenta de prueba", balanceCents: 123456 }] },
    }),
    getCategories: async () => ({ ok: true, data: categories }),
    hoja: {},
  } as unknown as MovimientosApi;
  return { api, getEntries };
}

beforeEach(() => {
  Object.assign(AccessibilityInfo, { isReduceTransparencyEnabled: () => Promise.resolve(false) });
  vi.spyOn(AccessibilityInfo, "addEventListener").mockReturnValue({
    remove: () => undefined,
  } as never);
  vi.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
});
afterEach(() => {
  cleanup();
  setAmountsHidden(false);
  vi.restoreAllMocks();
});

describe("Movimientos en el móvil (023)", () => {
  it("por días, sin sumar traspasos ni lo que está fuera del análisis, y con lo que hay que saber", async () => {
    const { api } = servidor(() =>
      pagina([
        mov("a"),
        mov("b", { amountCents: -5000, excludedFromAnalysis: true }),
        mov("c", { amountCents: -7000, type: "TRANSFER", categoryId: null }),
        mov("d", { effectiveDate: "2026-10-02", amountCents: -200, reimbursedCents: 150 }),
      ]),
    );
    render(<EntriesScreen api={api} />);
    expect(plano((await screen.findByTestId("dia-2026-10-03")).textContent)).toBe("−10,00 €");
    // Un día con un solo movimiento no repite su total (024).
    expect(screen.queryByTestId("dia-2026-10-02")).toBeNull();
    await screen.findByRole("button", {
      name: /COMPRA b, .*Supermercado, Cuenta de prueba, Fuera del análisis/,
    });
    screen.getByRole("button", { name: /COMPRA c, .*Traspaso, Cuenta de prueba$/ });
    screen.getByRole("button", { name: /COMPRA d, .*1,50.€ devueltos/ });
    expect(screen.queryByTestId("total-filtrado")).toBeNull();
    expect(screen.queryByTestId("filtros-puestos")).toBeNull();
  });

  it("los filtros con los que se llega se ven, dan su total y se quitan", async () => {
    const { api, getEntries } = servidor((f) =>
      f.categoryId === ""
        ? pagina([mov("todo")])
        : pagina([mov("a")], { totals: { count: 1, expenseCents: 1000, incomeCents: 0 } }),
    );
    const filtros = con({ categoryId: "super", from: "2026-10-01", to: "2026-10-31" });
    render(<EntriesScreen api={api} filtros={filtros} />);
    expect(plano((await screen.findByTestId("total-filtrado")).textContent)).toContain(
      "Gasto10,00 €1 movimiento",
    );
    await screen.findByRole("button", { name: "Quitar el filtro Supermercado" });
    fireEvent.click(screen.getByRole("button", { name: "Quitar el filtro Octubre de 2026" }));
    await waitFor(() =>
      expect(getEntries).toHaveBeenLastCalledWith(con({ categoryId: "super" }), { limit: 100 }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Quitar filtros" }));
    await screen.findByText("COMPRA todo");
    expect(screen.queryByTestId("filtros-puestos")).toBeNull();
  });

  it("solo con una cuenta, arriba su saldo", async () => {
    const { api } = servidor(() =>
      pagina([mov("a")], { totals: { count: 1, expenseCents: 1000, incomeCents: 0 } }),
    );
    render(<EntriesScreen api={api} filtros={con({ accountId: "bbva" })} />);
    await waitFor(() =>
      expect(plano(screen.getByTestId("total-filtrado").textContent)).toMatch(
        /^Saldo hoy1\.?234,56 €Gasto10,00 €/,
      ),
    );
  });

  it("«Más» abre en la web importar, y categorías y reglas", async () => {
    const { api } = servidor(() => pagina([mov("a")]));
    const abrirWeb = vi.fn();
    render(<EntriesScreen api={api} abrirWeb={abrirWeb} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Más: importar/ }));
    fireEvent.click(await screen.findByText("Categorías y reglas"));
    expect(abrirWeb).toHaveBeenCalledWith("#/categorias");
    cleanup();
    render(<EntriesScreen api={api} />);
    expect(screen.queryByRole("button", { name: /^Más/ })).toBeNull();
  });

  it("busca al dejar de escribir, no con cada letra; sin nada, ofrece quitar los filtros", async () => {
    const { api, getEntries } = servidor((f) => pagina(f.q === "" ? [mov("a")] : []));
    render(<EntriesScreen api={api} />);
    await screen.findByText("COMPRA a");
    const campo = screen.getByLabelText("Buscar un movimiento");
    for (const value of ["l", "lu", "luz "]) fireEvent.change(campo, { target: { value } });
    await screen.findByText("No hay movimientos con estos filtros.");
    expect(getEntries.mock.calls.map(([f]) => f.q)).toEqual(["", "luz"]);
    const [quitar] = screen.getAllByRole("button", { name: "Quitar filtros" });
    fireEvent.click(quitar as HTMLElement);
    await screen.findByText("COMPRA a");
    expect((screen.getByLabelText("Buscar un movimiento") as HTMLInputElement).value).toBe("");
  });

  it("mes, cuenta, categoría y tipo se eligen en su hoja", async () => {
    const { api, getEntries } = servidor(() => pagina([mov("a")]));
    render(<EntriesScreen api={api} now={() => new Date("2026-11-07T08:00:00Z")} />);
    await screen.findByText("COMPRA a");
    const elegir = async (pildora: string, opcion: string) => {
      fireEvent.click(screen.getByRole("button", { name: pildora }));
      fireEvent.click(await screen.findByRole("button", { name: opcion }));
    };
    await elegir("Mes", "Octubre de 2026");
    await elegir("Cuenta", "Cuenta de prueba");
    await elegir("Tipo", "Solo gastos");
    await elegir("Categoría", "Ocio");
    await waitFor(() =>
      expect(getEntries).toHaveBeenLastCalledWith(
        con({
          from: "2026-10-01",
          to: "2026-10-31",
          accountId: "bbva",
          flow: "EXPENSE",
          categoryId: "ocio",
        }),
        { limit: 100 },
      ),
    );
  });

  it("«Cargar más» añade; corregir un movimiento no vacía la lista ni la devuelve al principio", async () => {
    let nombre = "antes";
    const { api, getEntries } = servidor((_, cursor) =>
      cursor === undefined
        ? pagina(
            Array.from({ length: 100 }, (_x, i) => mov(`p${i}`)),
            { nextCursor: "2" },
          )
        : pagina([mov("z", { effectiveDate: "2026-10-01", description: nombre })]),
    );
    const onChanged = vi.fn();
    render(<EntriesScreen api={api} onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole("button", { name: "Cargar más" }));
    fireEvent.click(await screen.findByText("antes"));
    expect(screen.getByTestId("hoja").textContent).toBe("z");
    nombre = "después";
    fireEvent.click(screen.getByTestId("hoja"));
    expect(screen.getByText("antes")).toBeTruthy();
    await screen.findByText("después");
    expect(screen.getByText("No hay más.")).toBeTruthy();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(getEntries).toHaveBeenLastCalledWith(NO_ENTRY_FILTERS, { limit: 100, cursor: "2" });
  });

  it("sin servidor y sin nada guardado con esos filtros, lo dice y deja quitarlos", async () => {
    const { api } = servidor((f) =>
      f.accountId === "" ? pagina([mov("a")]) : new Error("No llego al servidor."),
    );
    render(<EntriesScreen api={api} filtros={con({ accountId: "bbva" })} />);
    const aviso = await screen.findByRole("alert");
    within(aviso).getByText("No llego al servidor.");
    within(aviso).getByRole("button", { name: "Reintentar" });
    fireEvent.click(within(aviso).getByRole("button", { name: "Quitar filtros" }));
    await screen.findByText("COMPRA a");
  });

  it("«Por decidir» solo ocupa sitio si hay algo; se abre encima y al volver se pide de nuevo", async () => {
    const { api, getEntries } = servidor(() => pagina([mov("a")]));
    const onEstado = vi.fn();
    const { rerender } = render(<EntriesScreen api={api} />);
    await screen.findByText("COMPRA a");
    expect(screen.queryByText(/por decidir/)).toBeNull();
    rerender(<EntriesScreen api={api} pendientes={3} onEstado={onEstado} />);
    screen.getByText("Tienes 3 cosas por decidir.");
    fireEvent.click(screen.getByRole("button", { name: /por decidir$/ }));
    expect(onEstado).toHaveBeenLastCalledWith({ filtros: NO_ENTRY_FILTERS, decidir: true });
    const antes = getEntries.mock.calls.length;
    fireEvent.click(screen.getByLabelText("Volver a Movimientos"));
    await waitFor(() => expect(getEntries.mock.calls.length).toBe(antes + 1));
    await screen.findByText("COMPRA a");
  });

  it("con el modo privado, ni una cifra", async () => {
    const { api } = servidor(() =>
      pagina([mov("a")], { totals: { count: 1, expenseCents: 1000, incomeCents: 0 } }),
    );
    act(() => setAmountsHidden(true));
    const { container } = render(<EntriesScreen api={api} filtros={con({ accountId: "bbva" })} />);
    await screen.findByText("COMPRA a");
    expect(container.textContent).not.toMatch(/\d,\d{2}/);
    expect(container.innerHTML).toContain("importe oculto");
  });
});
