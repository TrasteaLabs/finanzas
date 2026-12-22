/** «De dónde sale esta cifra» (encargo 022): las partes suman la cifra o no se enseñan. Inventado. */
import { describe, expect, it } from "vitest";
import {
  type BillPartData,
  EXPLAIN_TEXTS,
  type Explanation,
  explainBalance,
  explainBills,
  explainCap,
  explainCard,
  explainFree,
  explainFund,
  explainGain,
  explainHave,
  explainHref,
  explainMonth,
  explainNet,
  explainNormal,
  explainOwe,
  explainOwned,
  explainSpent,
  type WorthData,
} from "./explica";
import { formatCents } from "./format";
import type { FundData } from "./patrimonio";
import type { PeriodData } from "./period";
import type { SpendingData } from "./spending";

const labels = (e: Explanation | null) => e?.parts.map((p) => p.label);
const cents = (e: Explanation | null) => e?.parts.map((p) => p.cents);
const suma = (e: Explanation) => e.parts.reduce((n, p) => n + p.cents, 0);

const november: PeriodData = {
  month: "2026-11",
  from: "2026-11-01",
  to: "2026-11-30",
  kind: "CALENDAR",
  late: false,
  expectedOn: null,
  note: null,
};

describe("los enlaces de cada parte", () => {
  it("cada destino tiene su ruta, con lo raro del nombre escapado", () => {
    expect(explainHref({ kind: "account", id: "b/1" })).toBe("#/movimientos?cuenta=b%2F1");
    expect(explainHref({ kind: "category", id: "casa", month: "2026-11" })).toBe(
      "#/mes?mes=2026-11&categoria=casa",
    );
    expect(explainHref({ kind: "month", month: "2026-10" })).toBe("#/mes?mes=2026-10");
    expect(explainHref({ kind: "loan", id: "l1" })).toBe("#/prestamo/l1");
    expect(explainHref({ kind: "worth", zone: null })).toBe("#/patrimonio");
    expect(explainHref({ kind: "worth", zone: "debo" })).toBe("#/patrimonio?zona=debo");
    expect(explainHref({ kind: "fund" })).toBe("#/patrimonio/inversion");
    expect(explainHref({ kind: "pias" })).toBe("#/pias");
    expect(explainHref({ kind: "home" })).toBe("#/vivienda");
    expect(EXPLAIN_TEXTS.button("Tengo")).toBe("De dónde sale: Tengo");
  });
});

describe("el saldo total", () => {
  const account = (over: object) => ({
    accountId: "banco",
    name: "Banco",
    balanceCents: 1000,
    ...over,
  });
  const panel = (accounts: object[], balance: object = {}) =>
    ({
      today: "2026-11-15",
      balance: {
        totalCents: 4000,
        excludesInvestments: false,
        investmentsPriceDate: "2026-11-13",
        ...balance,
      },
      accounts,
    }) as unknown as Parameters<typeof explainBalance>[0];

  it("cada cuenta con lo que suma; la pendiente no entra y el fondo va a su valor", () => {
    const e = explainBalance(
      panel([
        account({}),
        account({
          accountId: "fondo",
          name: "Fondo",
          balanceCents: 2000,
          inTotalCents: 3000,
          marketValueCents: 3000,
        }),
        account({ accountId: "espera", name: "Espera", pending: true }),
      ]),
    );
    expect(cents(e)).toEqual([1000, 3000]);
    expect(e.parts.map((p) => p.target)).toEqual([
      { kind: "account", id: "banco" },
      { kind: "worth", zone: null },
    ]);
    expect(e.dates).toContain("El fondo va al precio del 13 nov");
    expect(e.includes).toContain("el fondo");
    expect(e.value).toBe(formatCents(4000));
  });

  it("si las partes no suman (un servidor de antes), no se enseñan", () => {
    const e = explainBalance(
      panel([account({})], { excludesInvestments: true, investmentsPriceDate: null }),
    );
    expect(e.parts).toEqual([]);
    expect(e.dates).toBe("De hoy, 15 nov.");
    expect(e.includes).not.toContain("el fondo");
  });
});

const spending: SpendingData = {
  month: "2026-11",
  totalCents: 10000,
  normalCents: 7000,
  loans: { cents: 5000, count: 2, paidCount: 2 },
  subscriptions: { cents: 1000, monthlyCents: 1000, count: 1, proratedCount: 0 },
  rest: { cents: 4000, top: null },
  parts: {
    loans: [
      { categoryId: "l1", name: "Hipoteca", cents: 3000 },
      { categoryId: "l2", name: "Coche", cents: 2000 },
    ],
    subscriptions: [
      { categoryId: null, name: "Streaming", cents: 1000 },
      { categoryId: null, name: "Nube", cents: 0 },
    ],
    rest: [
      { categoryId: null, name: "Sin categoría", cents: 2500 },
      { categoryId: "ocio", name: "Ocio", cents: 750 },
      { categoryId: "casa", name: "Casa", cents: 750 },
    ],
  },
  normalMonths: [
    { month: "2026-08", cents: 6000 },
    { month: "2026-09", cents: 7000 },
    { month: "2026-10", cents: 8000 },
  ],
  year: {
    months: ["2026-10", "2026-11"],
    firstMonth: "2026-10",
    series: [
      { categoryId: null, name: "Sin categoría", color: null, cents: [0, 2500] },
      { categoryId: "casa", name: "Casa", color: null, cents: [9000, 7500] },
      { categoryId: "ropa", name: "Ropa", color: null, cents: [100, 0] },
    ],
  },
};

describe("el gasto", () => {
  it("el mes por categorías: sin categoría al final y lo que vale cero fuera", () => {
    const e = explainSpent(spending, november);
    expect(e.title).toBe("Gasto de noviembre");
    expect(e.dates).toBe("Del 1 al 30 nov. Cuenta el día en que el banco lo cobra.");
    expect(labels(e)).toEqual(["Casa", "Sin categoría"]);
    expect(e.parts.map((p) => p.target)).toEqual([
      { kind: "category", id: "casa", month: "2026-11" },
      { kind: "month", month: "2026-11" },
    ]);
    expect(explainSpent(spending).dates).toContain("De noviembre");
  });

  it("el detalle de un mes dice lo mismo", () => {
    const e = explainMonth({
      month: "2026-10",
      period: { from: "2026-09-30", to: "2026-10-29" },
      totalCents: 900,
      categories: [{ categoryId: "casa", name: "Casa", totalCents: 900 }],
    });
    expect(e.title).toBe("Gasto de octubre");
    expect(e.dates).toMatch(/^Del 30 sept? al 29 oct\./);
    expect(suma(e)).toBe(900);
  });

  it("las tres fichas suman el mes, y cada una sus partes", () => {
    const loans = explainCard(spending, "LOANS", november);
    const subs = explainCard(spending, "SUBSCRIPTIONS", november);
    const rest = explainCard(spending, "MONTH", november);
    expect(labels(loans)).toEqual(["Hipoteca", "Coche"]);
    expect(labels(subs)).toEqual(["Streaming"]);
    // A igual importe, por nombre.
    expect(labels(rest)).toEqual(["Casa", "Ocio", "Sin categoría"]);
    for (const e of [loans, subs, rest]) expect(suma(e)).toBe(e.cents);
    expect(loans.cents + subs.cents + rest.cents).toBe(spending.totalCents);
  });

  it("un servidor de antes no manda las partes: sin suma, pero con su explicación", () => {
    const old: SpendingData = {
      ...spending,
      parts: undefined,
      normalMonths: undefined,
    };
    for (const card of ["LOANS", "SUBSCRIPTIONS", "MONTH"] as const) {
      expect(explainCard(old, card).parts).toEqual([]);
    }
    const none: SpendingData = {
      ...old,
      loans: null,
      subscriptions: { monthlyCents: 0, count: 0, proratedCount: 0 },
    };
    expect(explainCard(none, "LOANS").cents).toBe(0);
    expect(explainCard(none, "SUBSCRIPTIONS").cents).toBe(0);
    // La hoja da la misma cifra que la ficha, que con un servidor de antes es lo que cuestan al mes.
    const monthly = { monthlyCents: 2298, count: 2, proratedCount: 1 };
    const subs = explainCard({ ...old, subscriptions: monthly }, "SUBSCRIPTIONS");
    expect(subs.cents).toBe(2298);
    expect(subs.includes).toContain("cuestan al mes");
    expect(explainNormal(old)).toMatchObject({
      parts: [],
      middle: null,
      dates: "De los meses enteros anteriores, hasta 3.",
    });
  });

  it("lo normal: los meses, la suma y entre cuántos; con uno solo lo dice; sin media, nada", () => {
    const e = explainNormal(spending);
    expect(cents(e)).toEqual([6000, 7000, 8000]);
    expect(e?.dates).toBe("De agosto, septiembre y octubre.");
    expect(e?.middle).toBe(`Suman ${formatCents(21000)}, entre 3 meses.`);
    const one = explainNormal({
      normalCents: 8000,
      normalMonths: [{ month: "2026-10", cents: 8000 }],
    });
    expect(one?.dates).toBe("De octubre.");
    expect(one?.middle).toContain("Antes solo hay un mes entero");
    // Vale también al mirar un mes pasado: no habla del mes en curso.
    expect(`${one?.includes} ${one?.excludes}`).not.toContain("en curso");
    expect(explainNormal({ normalCents: null })).toBeNull();
  });

  it("el techo: solo lo que se puede mover", () => {
    const parts = [{ categoryId: "ocio", name: "Ocio", cents: 750 }];
    expect(labels(explainCap({ spentCents: 750, period: november, parts }))).toEqual(["Ocio"]);
    expect(explainCap({ spentCents: 750, period: november }).parts).toEqual([]);
  });
});

const asset = (over: Partial<WorthData["assets"][number]>): WorthData["assets"][number] => ({
  id: "accounts",
  kind: "ACCOUNTS",
  name: "Cuentas",
  valueCents: 1000,
  asOf: null,
  linkedPendingCents: null,
  ownedCents: null,
  estimatedQuarter: null,
  ...over,
});
const home = asset({
  id: "home",
  kind: "HOME",
  name: "Vivienda",
  valueCents: 5000,
  fullValueCents: 10000,
  sharePct: 50,
  linkedPendingCents: 3000,
  ownedCents: 2000,
  asOf: "2026-10-01",
});
const worth: WorthData = {
  netCents: 2500,
  assetsCents: 6000,
  debtsCents: 3500,
  dataAt: "2026-11-15T09:00:00.000Z",
  assets: [asset({}), home],
  loans: [
    { id: "l1", name: "Hipoteca", myPendingCents: 3000, sharePct: 50 },
    { id: "l2", name: "Coche", myPendingCents: 500, sharePct: 100 },
  ],
  missingPending: [],
};

describe("el patrimonio", () => {
  it("neto = Tengo − Debo, y cada lado con lo suyo", () => {
    expect(cents(explainNet(worth, "2026-11-15"))).toEqual([6000, -3500]);
    const have = explainHave(worth);
    expect(cents(have)).toEqual([1000, 5000]);
    expect(have.parts[0]?.target).toBeNull();
    expect(have.parts[1]?.label).toMatch(/^Vivienda, tu 50/);
    expect(have.dates).toContain("15 nov");
    const owe = explainOwe(worth);
    expect(labels(owe)?.[0]).toMatch(/^Hipoteca, tu parte: 50/);
    expect(labels(owe)?.[1]).toBe("Coche");
    expect(suma(owe)).toBe(3500);
  });

  it("lo que falta por saber se dice por su nombre", () => {
    const w: WorthData = {
      ...worth,
      assetsCents: 1000,
      debtsCents: 500,
      assets: [asset({}), asset({ id: "p", kind: "PIAS", name: "PIAS", valueCents: null })],
      loans: [
        { id: "l1", name: "Hipoteca", myPendingCents: null, sharePct: 100 },
        { id: "l2", name: "Coche", myPendingCents: 500, sharePct: 100 },
      ],
      missingPending: ["Hipoteca"],
    };
    expect(explainHave(w).excludes).toContain("Falta poner el valor de PIAS.");
    expect(labels(explainHave(w))).toEqual(["Cuentas"]);
    expect(explainOwe(w).excludes).toContain("Tampoco Hipoteca");
    expect(labels(explainOwe(w))).toEqual(["Coche"]);
  });

  it("«Ya es tuyo»: lo que vale menos lo que queda; con cualquier dato que falte, nada", () => {
    const e = explainOwned(home);
    expect(cents(e)).toEqual([5000, -3000]);
    expect(e?.dates).toContain("con el valor del 1 oct");
    const plain = explainOwned({ ...home, sharePct: 100, asOf: null });
    expect(labels(plain)?.[0]).toBe("Vivienda");
    expect(plain?.dates).toBe("De hoy.");
    expect(explainOwned({ ...home, estimatedQuarter: "2026-Q2" })?.dates).toContain("INE");
    for (const k of ["ownedCents", "valueCents", "linkedPendingCents"] as const) {
      expect(explainOwned({ ...home, [k]: null })).toBeNull();
    }
  });
});

describe("el fondo", () => {
  const fund = (over: Partial<FundData> = {}): FundData => ({
    contributedCents: 10000,
    plannedCents: 0,
    gainCents: 800,
    gainBasisPoints: 800,
    price: { date: "2026-11-13" },
    ...over,
  });

  it("vale = has puesto + ganas, con lo previsto aparte", () => {
    const e = explainFund(fund({ plannedCents: 500 }));
    expect(labels(e)).toEqual(["Has puesto", "Previsto, sin confirmar", "Ganas"]);
    expect(suma(e)).toBe(e.cents);
    expect(e.cents).toBe(11300);
    expect(e.note).toContain("No es lo que gana al año");
    expect(explainFund(fund({ gainCents: -200 })).parts.at(-1)).toMatchObject({
      label: "Pierdes",
      cents: -200,
    });
  });

  it("la ganancia = lo que vale − lo puesto; sin precio no hay", () => {
    const e = explainGain(fund());
    expect(cents(e)).toEqual([10800, -10000]);
    expect(e?.dates).toBe("Desde tu primera compra. Al precio del 13 nov, el último que hay.");
    const none = fund({ gainCents: null, gainBasisPoints: null, price: null });
    expect(explainGain(none)).toBeNull();
    expect(explainFund(none)).toMatchObject({ cents: 10000, note: null });
    expect(explainFund(none).dates).toContain("Aún no hay precio");
  });
});

describe("recibos", () => {
  const bill = (over: Partial<BillPartData>): BillPartData => ({
    id: "b1",
    kind: "BILL",
    name: "Agua",
    status: "PENDING",
    dueOn: "2026-11-20",
    expectedCents: 1000,
    loanId: null,
    ...over,
  });
  const tab = (leftCents: number) => ({ leftTitle: "Queda por pagar", leftCents, paidCents: 400 });

  it("con varias clases, una parte por clase; lo pagado no entra", () => {
    const rows = [
      bill({}),
      bill({ id: "b2", status: "LATE", expectedCents: 500 }),
      bill({ id: "b3", status: "PAID", expectedCents: 400 }),
      bill({ id: "l", kind: "LOAN", loanId: "l1", expectedCents: 3000 }),
      bill({ id: "o", kind: "OWN_TRANSFER", expectedCents: 200 }),
    ];
    const e = explainBills(tab(4700), rows, "del 1 al 30 nov");
    expect(labels(e)).toEqual(["Recibos (2)", "Préstamos (1)", "A tus cuentas (1)"]);
    expect(e.dates).toBe("Del 1 al 30 nov, el mes natural entero.");
    expect(e.excludes).toContain(formatCents(400));
  });

  it("con una sola, cada pago con su día; la cuota lleva a su préstamo", () => {
    const e = explainBills(
      tab(3500),
      [
        bill({ kind: "LOAN", loanId: "l1", name: "Coche", expectedCents: 3000 }),
        bill({ id: "b2", kind: "LOAN", name: "Otro", dueOn: null, expectedCents: 500 }),
      ],
      "del 1 al 30 nov",
    );
    expect(labels(e)).toEqual(["Coche, el 20 nov", "Otro"]);
    expect(e.parts.map((p) => p.target)).toEqual([{ kind: "loan", id: "l1" }, null]);
  });

  it("libre hasta la nómina: saldo menos lo que falta; si no llega, lo avisa", () => {
    const free = {
      freeCents: 6000,
      billsCents: 1000,
      loansCents: 3000,
      ownCents: 0,
      balanceCents: 10000,
      count: 2,
      until: "2026-12-04",
      accountName: "Banco",
    };
    const payday = { on: "2026-12-04", name: "Empresa beta", late: false };
    const e = explainFree(free, payday);
    expect(cents(e)).toEqual([10000, -1000, -3000]);
    expect(e.includes).toContain("en Banco");
    expect(e.dates).toContain("Empresa beta");
    expect(e.note).toBeNull();
    const short = explainFree(
      { ...free, balanceCents: 1000, freeCents: -3000, accountName: undefined },
      { ...payday, late: true },
    );
    expect(short.dates).toContain("se retrasa");
    expect(short.includes).toContain("la cuenta donde cobras");
    expect(short.note).toContain("Te faltan");
  });
});
