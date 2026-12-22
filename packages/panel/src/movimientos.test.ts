import { describe, expect, it } from "vitest";
import {
  type AccountMoney,
  accountFigure,
  countedCents,
  createEntriesList,
  type EntriesPage,
  type EntryFilters,
  entriesHref,
  entriesSummary,
  entryDays,
  entryMarks,
  filterTags,
  hasEntryFilters,
  monthFilter,
  NO_ENTRY_FILTERS,
  readEntriesHref,
  wholeMonth,
} from "./movimientos";

const con = (f: Partial<EntryFilters>): EntryFilters => ({ ...NO_ENTRY_FILTERS, ...f });

describe("lo que se dice de cada fila", () => {
  it("lo normal no dice nada; lo que no cuenta o no cuenta entero, sí", () => {
    const e = {
      type: "PURCHASE",
      status: "POSTED",
      effectiveDate: "2026-11-02",
      amountCents: -170,
    };
    const marcas = (x: object) => entryMarks({ ...e, ...x }).map((m) => m.replace(/\s/g, " "));
    expect(marcas({})).toEqual([]);
    expect(marcas({ reimbursedCents: 125 })).toEqual(["1,25 € devueltos"]);
    expect(marcas({ amountCents: 125, reimbursedCents: 125 })).toEqual(["Devuelve 1,25 €"]);
    expect(marcas({ status: "DRAFT", origin: "NOTIFICATION" })).toEqual([
      "Sin confirmar",
      "Del móvil",
    ]);
    expect(marcas({ status: "OTRO" })).toEqual(["OTRO"]);
    expect(marcas({ transferProposed: true, excludedFromAnalysis: true })).toEqual([
      "Traspaso por decidir",
      "Fuera del análisis",
    ]);
  });
});

describe("el enlace a Movimientos con filtros", () => {
  it("va y vuelve entero", () => {
    const f = con({
      from: "2026-10-30",
      to: "2026-11-29",
      accountId: "personal",
      categoryId: "comida",
      flow: "EXPENSE",
      status: "POSTED",
      q: "café & té",
      excluded: "1",
    });
    const href = entriesHref(f, true);
    expect(href).toBe(
      "#/movimientos?decidir=1&desde=2026-10-30&hasta=2026-11-29&cuenta=personal&categoria=comida&tipo=gastos&estado=POSTED&buscar=caf%C3%A9%20%26%20t%C3%A9&fuera=1",
    );
    expect(readEntriesHref(href)).toEqual({ filters: f, decide: true });
    expect(readEntriesHref(entriesHref({ flow: "INCOME" })).filters.flow).toBe("INCOME");
  });

  it("sin filtros es la lista entera, y lo que no se entiende se ignora", () => {
    expect(entriesHref()).toBe("#/movimientos");
    expect(readEntriesHref("#/movimientos")).toEqual({ filters: NO_ENTRY_FILTERS, decide: false });
    expect(
      readEntriesHref(
        "#/movimientos?desde=ayer&hasta=&tipo=x&estado=NADA&fuera=2&decidir=0&=a&buscar=%E0%A4%A",
      ),
    ).toEqual({ filters: NO_ENTRY_FILTERS, decide: false });
    expect(readEntriesHref("#/movimientos?buscar=pan+duro").filters.q).toBe("pan duro");
  });
});

describe("los filtros, a la vista", () => {
  const names = { account: (id: string) => `Cuenta ${id}`, category: (id: string) => `Cat ${id}` };
  const labels = (f: Partial<EntryFilters>) => filterTags(con(f), names).map((t) => t.label);

  it("una etiqueta por filtro, cada una con lo que hay que quitar", () => {
    const f = con({
      ...monthFilter("2026-11"),
      accountId: "a",
      categoryId: "c",
      flow: "INCOME",
      status: "DRAFT",
      excluded: "1",
      q: "bar",
    });
    const tags = filterTags(f, names);
    expect(tags.map((t) => t.label)).toEqual([
      "Noviembre de 2026",
      "Cuenta a",
      "Cat c",
      "Ingresos",
      "Sin confirmar",
      "Fuera del análisis",
      "«bar»",
    ]);
    // Quitarlas todas, una a una, deja la lista sin filtros.
    const nada = tags.reduce((acc, t) => ({ ...acc, ...t.clear }), f);
    expect(hasEntryFilters(f)).toBe(true);
    expect(hasEntryFilters(nada)).toBe(false);
    expect(filterTags(nada, names)).toEqual([]);
  });

  it("las fechas: un mes entero, un rango de nómina o un solo lado", () => {
    expect(labels({ from: "2026-10-30", to: "2026-11-29" })).toEqual(["Del 30 oct al 29 nov 2026"]);
    expect(labels({ from: "2026-11-03" })).toEqual(["Desde el 3 nov 2026"]);
    expect(labels({ to: "2026-11-03" })).toEqual(["Hasta el 3 nov 2026"]);
    expect(wholeMonth("2026-02-01", "2026-02-28")).toBe("2026-02");
    expect(wholeMonth("2026-02-01", "2026-02-27")).toBe("");
    expect(wholeMonth("", "2026-02-28")).toBe("");
    expect(monthFilter("")).toEqual({ from: "", to: "" });
  });

  it("«Sin categoría» con su nombre, y un estado que no conozco, tal cual", () => {
    expect(labels({ categoryId: "none", flow: "EXPENSE", status: "OTRO" })).toEqual([
      "Sin categoría",
      "Gastos",
      "OTRO",
    ]);
  });
});

const mov = (over: Record<string, unknown> = {}) => ({
  type: "WITHDRAWAL",
  status: "POSTED",
  effectiveDate: "2026-11-02",
  amountCents: -1000,
  ...over,
});

describe("lo que cuenta cada día", () => {
  it("sin traspasos, ni lo de fuera del análisis, ni lo que está sin confirmar; neto de devoluciones", () => {
    expect(countedCents(mov())).toBe(-1000);
    expect(countedCents(mov({ status: "RECONCILED", amountCents: 500 }))).toBe(500);
    expect(countedCents(mov({ reimbursedCents: 400 }))).toBe(-600);
    expect(countedCents(mov({ amountCents: 700, reimbursedCents: 400 }))).toBe(300);
    for (const fuera of [
      { type: "TRANSFER" },
      { transferProposed: true },
      { excludedFromAnalysis: true },
      { status: "DRAFT" },
    ]) {
      expect(countedCents(mov(fuera))).toBeNull();
    }
  });

  it("agrupa por días; un día en el que nada cuenta no lleva total", () => {
    const days = entryDays([
      mov(),
      mov({ amountCents: 300 }),
      mov({ type: "TRANSFER", amountCents: -99_999 }),
      mov({ effectiveDate: "2026-11-01", type: "TRANSFER" }),
    ]);
    expect(days.map((d) => [d.date, d.total, d.entries.length])).toEqual([
      ["2026-11-02", -700, 3],
      ["2026-11-01", null, 1],
    ]);
  });
});

describe("el total de lo filtrado", () => {
  const plain = (s: string) => s.replace(/\s/g, " ");
  const resumen = (
    t: { count: number; expenseCents: number; incomeCents: number },
    f: Partial<EntryFilters>,
    cuenta?: AccountMoney,
  ) => {
    const r = entriesSummary(t, con(f), cuenta);
    return { ...r, figures: r.figures.map((x) => `${x.label} ${plain(x.value)}`) };
  };

  it("gasto y lo que entró, cada uno con su nombre", () => {
    expect(resumen({ count: 3, expenseCents: 1234, incomeCents: 500 }, { q: "x" })).toEqual({
      count: "3 movimientos",
      figures: ["Gasto 12,34 €", "Entró 5,00 €"],
      note: "Sin contar traspasos, lo que está fuera del análisis ni lo que está sin confirmar.",
    });
  });

  it("filtrado por gastos o por ingresos, su cifra sale aunque sea cero", () => {
    const cero = { count: 0, expenseCents: 0, incomeCents: 0 };
    expect(resumen(cero, { flow: "EXPENSE" }).figures).toEqual(["Gasto 0,00 €"]);
    expect(resumen(cero, { flow: "INCOME" }).figures).toEqual(["Entró 0,00 €"]);
    expect(resumen(cero, { q: "nada" })).toEqual({
      count: "0 movimientos",
      figures: [],
      note: null,
    });
  });

  it("la cifra de una cuenta es la que cuenta en el total, con su nombre (023)", () => {
    const a = { balanceCents: 5000 };
    expect(accountFigure(a)).toEqual({ label: "Saldo hoy", cents: 5000 });
    expect(accountFigure({ ...a, inTotalCents: 5000 })?.label).toBe("Saldo hoy");
    // El fondo y los PIAS, lo que valen; el fondo sin precio, lo aportado con lo previsto.
    expect(accountFigure({ ...a, marketValueCents: 5600, inTotalCents: 5700 })).toEqual({
      label: "Valor hoy",
      cents: 5700,
    });
    expect(accountFigure({ ...a, marketValueCents: 5600 })?.cents).toBe(5600);
    expect(accountFigure({ ...a, inTotalCents: 5300 })?.label).toBe("Valor hoy");
    // Con aportaciones previstas, lo mismo que en Inicio y Patrimonio.
    const planned = { ...a, projection: { cents: 4000 } };
    expect(accountFigure(planned)).toEqual({ label: "Saldo con lo previsto", cents: 4000 });
    expect(accountFigure({ ...planned, inTotalCents: 4000 })?.cents).toBe(4000);
    // Esperando su primer extracto no hay cifra; ya con él, sí.
    expect(accountFigure({ ...a, inTotalCents: 0, setup: { pending: true } })).toBeNull();
    expect(accountFigure({ ...a, setup: { pending: false } })?.cents).toBe(5000);
  });

  it("una cuenta y nada más: primero su cifra", () => {
    const t = { count: 1, expenseCents: 0, incomeCents: 0 };
    expect(resumen(t, { accountId: "a" }, { balanceCents: 5000 })).toEqual({
      count: "1 movimiento",
      figures: ["Saldo hoy 50,00 €"],
      note: "Nada de esto cuenta como gasto ni como ingreso.",
    });
    expect(resumen(t, { accountId: "a", q: "x" }, { balanceCents: 5000 }).figures).toEqual([]);
    expect(resumen(t, { accountId: "a" }).figures).toEqual([]);
    const espera = { balanceCents: 0, setup: { pending: true } };
    expect(resumen(t, { accountId: "a" }, espera).figures).toEqual([]);
  });
});

describe("la lista por páginas", () => {
  type Pagina = EntriesPage<number, string>;
  /** Un servidor con `n` movimientos, que da como mucho `limit` desde el cursor. */
  const servidor = (n: () => number) => {
    const pedidas: { q: string; limit: number; cursor?: string }[] = [];
    const pedir = async (f: EntryFilters, page: { limit: number; cursor?: string }) => {
      pedidas.push({ q: f.q, ...page });
      const desde = Number(page.cursor ?? 0);
      const hasta = Math.min(n(), desde + page.limit);
      return {
        entries: Array.from({ length: hasta - desde }, (_, i) => desde + i),
        nextCursor: hasta < n() ? String(hasta) : null,
        ...(page.cursor === undefined ? { totals: `total ${n()}` } : {}),
      };
    };
    return { pedir, pedidas };
  };

  it("carga, trae más y, al volver a pedir, sigue enseñando lo que ya se veía", async () => {
    let n = 730;
    const { pedir, pedidas } = servidor(() => n);
    const fases: string[] = [];
    const lista = createEntriesList<number, string>(pedir, (s) =>
      fases.push(`${s.phase}${s.busy ? "…" : ""} ${s.entries.length}`),
    );
    await lista.more();
    await lista.reload();
    expect(pedidas).toEqual([]); // sin filtros puestos no hay nada que pedir
    await lista.load(con({ q: "a" }));
    expect(lista.get()).toMatchObject({ phase: "ready", next: "100", totals: "total 730" });
    for (let i = 0; i < 5; i++) await lista.more();
    expect(lista.get().entries).toHaveLength(600);
    n = 729;
    fases.length = 0;
    await lista.reload();
    // Ni se vacía ni vuelve a los primeros 100; y el total es el de ahora.
    expect(fases).toEqual(["ready… 600", "ready 600"]);
    expect(lista.get()).toMatchObject({ totals: "total 729", next: "600" });
    expect(pedidas.slice(-2)).toEqual([
      { q: "a", limit: 500 },
      { q: "a", limit: 100, cursor: "500" },
    ]);
    await lista.more();
    await lista.more();
    await lista.more();
    expect(lista.get()).toMatchObject({ next: null });
    expect(lista.get().entries).toHaveLength(729);
  });

  it("solo cuenta lo último que se pidió, aunque lo de antes llegue después o falle", async () => {
    const esperan: { q: string; ok: (p: Pagina) => void; mal: (e: unknown) => void }[] = [];
    const lista = createEntriesList<number, string>(
      (f) => new Promise((ok, mal) => esperan.push({ q: f.q, ok, mal })),
      () => undefined,
    );
    const a = lista.load(con({ q: "a" }));
    const b = lista.load(con({ q: "b" }));
    const c = lista.load(con({ q: "c" }));
    esperan[2]?.ok({ entries: [3], nextCursor: "1" });
    esperan[0]?.ok({ entries: [1], nextCursor: null });
    esperan[1]?.mal(new Error("tarde"));
    await Promise.all([a, b, c]);
    expect(lista.get()).toMatchObject({
      phase: "ready",
      entries: [3],
      totals: null,
      error: null,
    });
    // «Cargar más» a medias y cambiar de filtros: lo de antes no se pega a lo nuevo.
    for (const fin of ["ok", "mal"] as const) {
      const mas = lista.more();
      const otra = lista.load(con({ q: "d" }));
      if (fin === "ok") esperan.at(-2)?.ok({ entries: [4], nextCursor: null });
      else esperan.at(-2)?.mal(new Error("tarde"));
      esperan.at(-1)?.ok({ entries: [5], nextCursor: "1" });
      await Promise.all([mas, otra]);
      expect(lista.get()).toMatchObject({ entries: [5], error: null });
    }
  });

  it("un fallo con filtros nuevos vacía la lista; al volver a pedir o traer más, no", async () => {
    let falla: unknown = null;
    const { pedir } = servidor(() => 150);
    const lista = createEntriesList<number, string>(
      (f, p) => (falla === null ? pedir(f, p) : Promise.reject(falla)),
      () => undefined,
    );
    await lista.load(con({}));
    falla = new Error("No llego al servidor.");
    await lista.more();
    expect(lista.get()).toMatchObject({
      phase: "ready",
      busy: false,
      error: "No llego al servidor.",
    });
    await lista.reload();
    expect(lista.get().entries).toHaveLength(100);
    falla = "raro";
    await lista.more();
    expect(lista.get().error).toBe("raro");
    await lista.load(con({ q: "x" }));
    expect(lista.get()).toMatchObject({ phase: "error", entries: [], next: null, error: "raro" });
    falla = null;
    await lista.reload(); // «Reintentar»
    expect(lista.get()).toMatchObject({ phase: "ready", error: null });
  });
});
