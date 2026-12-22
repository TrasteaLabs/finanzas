import { describe, expect, it } from "vitest";
import { formatCents, MINUS, NNBSP } from "./format";
import { SPOKEN_MASK, setAmountsHidden } from "./privacy";
import {
  alertsBubble,
  groupDetail,
  homeView,
  type InvestmentsData,
  loanTexts,
  type PanelData,
  type PanelGroupData,
  TEXTS,
} from "./view";

const eur = (s: string) => `${s}${NNBSP}€`;

const group = (
  name: string,
  totalCents: number,
  averagePrevious3Cents: number | null,
  extra: Partial<PanelGroupData> = {},
): PanelGroupData => ({
  categoryId: name.toLowerCase(),
  name,
  icon: null,
  totalCents,
  averagePrevious3Cents,
  isNew: averagePrevious3Cents === null,
  details: [],
  ...extra,
});

function panel(over: Partial<PanelData> = {}): PanelData {
  return {
    today: "2026-11-07",
    month: "2026-11",
    dataAsOf: "2026-11-07T06:02:00.000Z",
    balance: {
      totalCents: 1688535,
      previousCloseCents: 1765335,
      previousCloseDate: "2026-10-31",
      excludesInvestments: true,
      investmentsPriceDate: null,
    },
    accounts: [
      {
        accountId: "bbva",
        name: "BBVA personal",
        balanceCents: 321460,
        source: "BANK",
        updatedAt: "2026-11-07T06:02:00.000Z",
      },
      {
        accountId: "efectivo",
        name: "Efectivo",
        balanceCents: -31240,
        source: "NOTIFICATIONS",
        updatedAt: "2026-11-06T20:12:00.000Z",
      },
      {
        accountId: "vieja",
        name: "Cuenta vieja",
        balanceCents: 0,
        source: "FILE",
        updatedAt: "2026-10-20T10:00:00.000Z",
      },
      { accountId: "nueva", name: "Nueva", balanceCents: 0, source: "MANUAL", updatedAt: null },
    ],
    history: [
      { month: "2026-09", date: "2026-09-30", closeCents: 1500000 },
      { month: "2026-10", date: "2026-10-31", closeCents: 1765335 },
      { month: "2026-11", date: "2026-11-07", closeCents: 1688535 },
    ],
    incomeExpense: {
      incomeCents: 100000,
      expenseCents: 176840,
      previous: { month: "2026-10", incomeCents: 210000, expenseCents: 190000 },
    },
    groups: [group("Casa", 120000, 100000), group("Comida", 56840, 74000), group("Ocio", 0, 2000)],
    recent: [
      {
        id: "e1",
        effectiveDate: "2026-11-06",
        description: "MERCADONA",
        accountId: "bbva",
        amountCents: -3862,
      },
      {
        id: "e2",
        effectiveDate: "2026-11-05",
        description: "NÓMINA",
        accountId: "bbva",
        amountCents: 100000,
      },
      {
        id: "e3",
        effectiveDate: "2026-11-04",
        description: "Algo",
        accountId: "borrada",
        amountCents: -100,
      },
    ],
    reviewPendingCount: 0,
    investments: null,
    ...over,
  };
}

const NOW = new Date("2026-11-07T08:00:00Z");

function readyOf(p: PanelData) {
  const v = homeView({ status: "ok", panel: p }, NOW);
  if (v.kind !== "ready") throw new Error(`esperaba ready y es ${v.kind}`);
  return v;
}

describe("homeView: estados (H8)", () => {
  it("cargando", () => {
    expect(homeView({ status: "loading" }, NOW)).toEqual({ kind: "loading" });
  });

  it("error, con la causa y «Reintentar»; la fecha sale del reloj de Madrid", () => {
    const v = homeView(
      { status: "error", cause: "No se puede conectar con el servidor." },
      new Date("2026-10-31T23:30:00Z"),
    );
    expect(v).toEqual({
      kind: "error",
      monthTitle: "Noviembre",
      day: "domingo 1 nov",
      title: TEXTS.errorTitle,
      text: TEXTS.errorText,
      cause: "No se puede conectar con el servidor.",
      retry: "Reintentar",
    });
  });

  it("vacío: sin movimientos, una frase y el siguiente paso", () => {
    const v = homeView({ status: "ok", panel: panel({ recent: [] }) }, NOW);
    expect(v).toMatchObject({
      kind: "empty",
      monthTitle: "Noviembre",
      day: "sábado 7 nov",
      title: "Aún no tengo movimientos tuyos",
      actions: [
        { label: "Importar un extracto", href: "#/importar" },
        { label: "Conectar el banco", href: "#/banco" },
      ],
    });
  });

  it("vacío: con cuentas pero sin movimientos sigue el de siempre, no el de «sin cuentas»", () => {
    const v = homeView({ status: "ok", panel: panel({ recent: [] }) }, NOW);
    expect(v).toMatchObject({ kind: "empty", title: TEXTS.emptyTitle });
    expect(v).not.toMatchObject({ title: TEXTS.noAccountsTitle });
  });

  it("listo: fecha, saldo y su línea de datos", () => {
    const v = readyOf(panel());
    expect(v.dateLine).toBe("Noviembre · sábado 7 nov");
    expect(v.balanceCents).toBe(1688535);
    expect(v.balanceLine).toEqual([
      `${eur("768")} menos que el 31 oct`,
      "sin contar inversiones",
      "datos de las 07:02",
    ]);
    // 012: lo que oye el lector, una vez, con valor final y referencia.
    expect(v.balanceSpoken).toBe(
      `Saldo total: ${eur("16.885")}, ${eur("768")} menos que el 31 oct`,
    );
  });

  it("la frase del saldo, con el modo privado, va enmascarada (012)", () => {
    setAmountsHidden(true);
    try {
      expect(readyOf(panel()).balanceSpoken).toBe(
        `Saldo total: ${SPOKEN_MASK}, ${SPOKEN_MASK} menos que el 31 oct`,
      );
    } finally {
      setAmountsHidden(false);
    }
  });
});

describe("homeView: textos", () => {
  it("día 1 sin gastos: «Aún no has gastado nada…», nunca «0 %» ni barras", () => {
    const v = readyOf(
      panel({
        today: "2026-11-01",
        dataAsOf: "2026-11-01T06:02:00.000Z",
        balance: {
          totalCents: 1765335,
          previousCloseCents: 1765335,
          previousCloseDate: "2026-10-31",
          excludesInvestments: true,
          investmentsPriceDate: null,
        },
        incomeExpense: { incomeCents: 0, expenseCents: 0, previous: null },
        groups: [group("Casa", 0, 120000), group("Comida", 0, 54000)],
      }),
    );
    expect(v.spend.empty).toBe(
      `Aún no has gastado nada este mes. Lo normal en un mes entero son ${eur("1.740")}.`,
    );
    expect(v.spend.rows).toEqual([]);
    expect(v.spend.more).toBeNull();
    expect(v.incomeExpense.result).toBe("Nada todavía en noviembre.");
    expect(v.incomeExpense.reference).toBeNull();
    expect(v.balanceLine[0]).toBe("igual que el 31 oct");
    expect(JSON.stringify(v)).not.toContain(`0${NNBSP}%`);
  });

  it("gasto negativo: «te han devuelto más de lo que has gastado», sin −X € como gasto (010, H10)", () => {
    const v = readyOf(
      panel({
        incomeExpense: { incomeCents: 0, expenseCents: -4500, previous: null },
        groups: [group("Casa", -4500, 120000)],
      }),
    );
    expect(v.spend.empty).toBe("Este mes te han devuelto más de lo que has gastado.");
    expect(v.spend.subtitle).toBe("Sin gasto este mes");
    expect(v.spend.rows).toEqual([]);
    expect(v.incomeExpense.expense.value).toBe(eur("0"));
    expect(v.incomeExpense.expense.part).toBe(0);
    expect(JSON.stringify(v.spend)).not.toContain(MINUS);
  });

  it("con period, el chip lleva el mes con su rango y el rango del resumen empieza en su primer día (010, H8)", () => {
    const base = readyOf(panel());
    expect(base.period).toBeNull();
    const v = readyOf(
      panel({
        period: {
          month: "2026-11",
          from: "2026-10-30",
          to: "2026-11-29",
          kind: "PAYDAY",
          late: false,
          expectedOn: null,
          note: null,
        },
      }),
    );
    expect(v.period).toEqual({ label: "Noviembre · 30 oct – 29 nov", note: null });
    expect(v.incomeExpense.range).toBe("del 30 oct al 7 nov");
  });

  it("sin gastos y sin media", () => {
    const v = readyOf(
      panel({ incomeExpense: { incomeCents: 0, expenseCents: 0, previous: null }, groups: [] }),
    );
    expect(v.spend.empty).toBe("Aún no has gastado nada este mes.");
    expect(v.spend.subtitle).toBe(eur("0"));
  });

  it("datos de más de un día: lo dice la línea de datos", () => {
    const v = readyOf(panel({ dataAsOf: "2026-11-05T06:02:00.000Z" }));
    expect(v.balanceLine[2]).toBe("datos del jueves 5 nov a las 07:02");
  });

  it("sin datos de sincronización ni importación: la línea no inventa hora", () => {
    const v = readyOf(panel({ dataAsOf: null }));
    expect(v.balanceLine).toEqual([`${eur("768")} menos que el 31 oct`, "sin contar inversiones"]);
  });

  it("sin cierre anterior: no hay referencia", () => {
    const v = readyOf(
      panel({
        balance: {
          totalCents: 100,
          previousCloseCents: null,
          previousCloseDate: null,
          excludesInvestments: true,
          investmentsPriceDate: null,
        },
      }),
    );
    expect(v.balanceLine[0]).toBe("sin contar inversiones");
    expect(v.balanceSpoken).toBe(`Saldo total: ${eur("1")}`);
  });

  it("saldo que sube", () => {
    const v = readyOf(
      panel({
        balance: {
          totalCents: 200000,
          previousCloseCents: 100000,
          previousCloseDate: "2026-10-31",
          excludesInvestments: true,
          investmentsPriceDate: null,
        },
      }),
    );
    expect(v.balanceLine[0]).toBe(`${eur("1.000")} más que el 31 oct`);
  });

  it("la banda de la cola no sale con la cola vacía y sí con pendientes", () => {
    expect(readyOf(panel()).reviewBanner).toBeNull();
    expect(readyOf(panel({ reviewPendingCount: 23 })).reviewBanner).toEqual({
      text: "Tengo 23 movimientos que no sé clasificar.",
      action: { label: "Revisar", href: "#/cola" },
    });
    expect(readyOf(panel({ reviewPendingCount: 1 })).reviewBanner?.text).toBe(
      "Tengo 1 movimiento que no sé clasificar.",
    );
  });

  it("con 9 grupos salen 6 y «3 grupos más»", () => {
    const groups = Array.from({ length: 9 }, (_, i) => group(`G${i}`, (9 - i) * 1000, 3000));
    const v = readyOf(
      panel({
        groups,
        incomeExpense: { incomeCents: 0, expenseCents: 45000, previous: null },
      }),
    );
    expect(v.spend.rows.map((r) => r.name)).toEqual(["G0", "G1", "G2", "G3", "G4", "G5"]);
    expect(v.spend.more).toMatchObject({ count: 3, text: "3 grupos más", value: eur("60") });
    expect(v.spend.more?.rows.map((r) => [r.name, r.value])).toEqual([
      ["G6", eur("30")],
      ["G7", eur("20")],
      ["G8", eur("10")],
    ]);
    expect(v.spend.subtitle).toBe(`${eur("450")} · lo normal en un mes entero: ${eur("270")}`);
  });

  it("con 7 grupos salen los 7; un grupo sin gasto este mes no ocupa fila", () => {
    const groups = Array.from({ length: 7 }, (_, i) => group(`G${i}`, 1000, null));
    const v = readyOf(panel({ groups: [...groups, group("Cero", 0, 500)] }));
    expect(v.spend.rows).toHaveLength(7);
    expect(v.spend.more).toBeNull();
    expect(v.spend.rows[0]?.mark).toBeNull();
    expect(v.spend.rows[0]?.icon).toBe("category");
  });

  it("barras proporcionales al mayor valor, con la marca de la media", () => {
    const v = readyOf(panel());
    expect(v.spend.rows[0]).toMatchObject({
      name: "Casa",
      value: eur("1.200"),
      part: 1,
      mark: 100000 / 120000,
    });
    expect(v.spend.legend).toEqual({ bar: "este mes", mark: "lo normal en un mes" });
  });

  it("un icono conocido se usa; uno desconocido pasa a «category»", () => {
    const v = readyOf(
      panel({
        groups: [
          group("A", 100, null, { icon: "receipt_long" }),
          group("B", 100, null, { icon: "no_existe" }),
          group("Sin categoría", 100, null, { categoryId: null }),
        ],
      }),
    );
    expect(v.spend.rows.map((r) => r.icon)).toEqual(["receipt_long", "category", "category"]);
    expect(v.spend.rows[2]).toMatchObject({ categoryId: null, key: "g:none:2" });
  });

  it("ingresos y gastos en palabras", () => {
    const v = readyOf(panel());
    expect(v.incomeExpense).toEqual({
      range: "del 1 al 7 nov",
      income: { value: eur("1.000"), part: 100000 / 176840 },
      expense: { value: eur("1.768"), part: 1 },
      result: `Sale ${eur("768")} más de lo que entra.`,
      reference: `En octubre entraron ${eur("2.100")} y salieron ${eur("1.900")}.`,
    });
    const more = readyOf(
      panel({ incomeExpense: { incomeCents: 200000, expenseCents: 50000, previous: null } }),
    );
    expect(more.incomeExpense.result).toBe(`Entra ${eur("1.500")} más de lo que sale.`);
    const tie = readyOf(
      panel({ incomeExpense: { incomeCents: 50000, expenseCents: 50010, previous: null } }),
    );
    expect(tie.incomeExpense.result).toBe("Entra lo mismo que sale.");
  });

  it("cuentas con su origen y hora; saldo negativo con el menos tipográfico", () => {
    const v = readyOf(panel());
    expect(v.accounts[0]?.label).toBe(`BBVA personal: ${eur("3.214,60")}, banco · 07:02`);
    expect(v.accounts.map(({ label: _, ...a }) => a)).toEqual([
      { accountId: "bbva", name: "BBVA personal", sub: "banco · 07:02", value: eur("3.214,60") },
      {
        accountId: "efectivo",
        name: "Efectivo",
        sub: "notificaciones · ayer 21:12",
        value: eur(`${MINUS}312,40`),
      },
      { accountId: "vieja", name: "Cuenta vieja", sub: "extracto · 20 oct", value: eur("0,00") },
      { accountId: "nueva", name: "Nueva", sub: "a mano", value: eur("0,00") },
    ]);
  });

  it("saldo total negativo", () => {
    const v = readyOf(
      panel({
        balance: {
          totalCents: -31240,
          previousCloseCents: -31240,
          previousCloseDate: "2026-10-31",
          excludesInvestments: true,
          investmentsPriceDate: null,
        },
      }),
    );
    expect(v.balanceCents).toBe(-31240);
    expect(v.balanceLine[0]).toBe("igual que el 31 oct");
  });

  it("movimientos recientes: fecha, cuenta e importe con signo", () => {
    const v = readyOf(panel());
    expect(v.recent).toEqual([
      {
        id: "e1",
        date: "6 nov",
        description: "MERCADONA",
        account: "BBVA personal",
        value: eur(`${MINUS}38,62`),
        incoming: false,
      },
      {
        id: "e2",
        date: "5 nov",
        description: "NÓMINA",
        account: "BBVA personal",
        value: `+${eur("1.000,00")}`,
        incoming: true,
      },
      {
        id: "e3",
        date: "4 nov",
        description: "Algo",
        account: "borrada",
        value: eur(`${MINUS}1,00`),
        incoming: false,
      },
    ]);
  });

  it("la línea de 12 meses: cierres y hoy", () => {
    const v = readyOf(panel());
    expect(v.history.map((h) => h.label)).toEqual([
      "Cierre del 30 sep",
      "Cierre del 31 oct",
      "Hoy, 7 nov",
    ]);
    expect(v.historyLabel).toBe("Saldo total al cierre de cada mes");
  });

  it("inversiones: sin la cuenta de MyInvestor, la tarjeta vacía y «sin contar inversiones»", () => {
    expect(readyOf(panel()).investments).toEqual({
      kind: "none",
      title: "Inversiones",
      text: "Tus inversiones aparecerán aquí cuando conecte MyInvestor.",
    });
    expect(readyOf(panel()).balanceLine).toContain("sin contar inversiones");
  });
});

// Encargo 003, P4 (H7, H8, H9): la tarjeta con el fondo.
const fund = (over: Partial<InvestmentsData> = {}): InvestmentsData => ({
  name: "Fondo inventado",
  contributedCents: 100000,
  plannedCents: 0,
  price: { date: "2026-11-05" },
  valueCents: 108000,
  gainCents: 8000,
  gainBasisPoints: 800,
  pendingPriceCount: 0,
  lastStatementDate: "2026-11-01",
  statementStale: false,
  plannedCount: 0,
  ...over,
});
const investmentsOf = (over: Partial<InvestmentsData> = {}, extra: Partial<PanelData> = {}) => {
  const v = readyOf(panel({ investments: fund(over), ...extra })).investments;
  if (v.kind !== "ready") throw new Error("la tarjeta debería tener el fondo");
  return v;
};

describe("tarjeta «Inversiones» con el fondo (003, P4)", () => {
  it("gana: valor, precio del día, aportado y la ganancia con palabra y signo", () => {
    const v = investmentsOf();
    expect(v).toMatchObject({
      title: "Inversiones",
      name: "Fondo inventado",
      value: eur("1.080"),
      priceLine: "precio del 5 nov",
      contributed: `Aportado: ${eur("1.000")}`,
      gain: { text: `Ganas ${eur("80")}, +8,0${NNBSP}%`, tone: "up" },
      notes: [],
    });
  });

  it("pierde: «Pierdes» y el menos tipográfico", () => {
    const v = investmentsOf({ valueCents: 90000, gainCents: -10000, gainBasisPoints: -1000 });
    expect(v.gain).toEqual({
      text: `Pierdes ${eur("100")}, ${MINUS}10,0${NNBSP}%`,
      tone: "down",
    });
  });

  it("ni gana ni pierde: lo dice con palabras", () => {
    const v = investmentsOf({ valueCents: 100000, gainCents: 0, gainBasisPoints: 0 });
    expect(v.gain).toEqual({ text: `Ni ganas ni pierdes, 0,0${NNBSP}%`, tone: "flat" });
  });

  it("una ganancia de menos de medio euro sale con céntimos, no como «0 €»", () => {
    const v = investmentsOf({ gainCents: 12, gainBasisPoints: 1 });
    expect(v.gain?.text).toBe(`Ganas 0,12${NNBSP}€, 0,0${NNBSP}%`);
  });

  it("aportado 0: la ganancia va sin porcentaje", () => {
    const v = investmentsOf({
      contributedCents: 0,
      valueCents: 5000,
      gainCents: 5000,
      gainBasisPoints: null,
    });
    expect(v.contributed).toBe(`Aportado: ${eur("0")}`);
    expect(v.gain).toEqual({ text: `Ganas ${eur("50")}`, tone: "up" });
    expect(investmentsOf({ gainCents: 0, gainBasisPoints: null }).gain?.text).toBe(
      "Ni ganas ni pierdes",
    );
  });

  it("sin precio: no pone 0 €, lo dice y no hay ganancia", () => {
    const v = investmentsOf({
      price: null,
      valueCents: null,
      gainCents: null,
      gainBasisPoints: null,
    });
    expect(v.value).toBeNull();
    expect(v.priceLine).toBe("Aún no hay precio del fondo");
    expect(v.gain).toBeNull();
    expect(v.label).not.toContain("Valor");
  });

  it("avisos: previstas, compras pendientes de precio y extracto viejo, en singular y plural", () => {
    expect(investmentsOf({ plannedCount: 1 }).notes).toEqual(["1 aportación prevista"]);
    expect(
      investmentsOf({
        plannedCount: 3,
        pendingPriceCount: 2,
        statementStale: true,
        lastStatementDate: "2026-10-03",
      }).notes,
    ).toEqual([
      "3 aportaciones previstas",
      "2 compras pendientes de precio",
      "Importa el extracto de MyInvestor para confirmar las aportaciones · último: 3 oct",
    ]);
    expect(investmentsOf({ pendingPriceCount: 1 }).notes).toEqual(["1 compra pendiente de precio"]);
  });

  it("sin extracto: lo dice", () => {
    expect(investmentsOf({ statementStale: true, lastStatementDate: null }).notes).toEqual([
      "Aún no has importado el extracto de MyInvestor",
    ]);
  });

  it("la etiqueta para el lector de pantalla lee la tarjeta entera", () => {
    const v = investmentsOf({ plannedCount: 2 });
    expect(v.label).toBe(
      [
        "Inversiones",
        "Fondo inventado",
        `Valor ${eur("1.080")}`,
        "precio del 5 nov",
        `Aportado: ${eur("1.000")}`,
        `Ganas ${eur("80")}, +8,0${NNBSP}%`,
        "2 aportaciones previstas",
      ].join(". ") + ".",
    );
  });

  it("el saldo dice «con el fondo a precio del …», o «aún sin precio»", () => {
    const withFund = (investmentsPriceDate: string | null) =>
      readyOf(
        panel({
          investments: fund(),
          balance: {
            totalCents: 1688535,
            previousCloseCents: 1765335,
            previousCloseDate: "2026-10-31",
            excludesInvestments: false,
            investmentsPriceDate,
          },
        }),
      ).balanceLine;
    expect(withFund("2026-11-05")).toEqual([
      `${eur("768")} menos que el 31 oct`,
      "con el fondo a precio del 5 nov",
      "datos de las 07:02",
    ]);
    expect(withFund(null)[1]).toBe("con el fondo aún sin precio");
  });

  it("Cuentas: el fondo a su valor y la cuenta con «previsto»", () => {
    const v = readyOf(
      panel({
        accounts: [
          {
            accountId: "fondo",
            name: "Fondo",
            balanceCents: 100000,
            marketValueCents: 108000,
            source: "MANUAL",
            updatedAt: null,
          },
          {
            accountId: "mi",
            name: "MyInvestor cuenta",
            balanceCents: 100000,
            projection: { cents: 95000, plannedCount: 1 },
            source: "FILE",
            updatedAt: null,
          },
          { accountId: "x", name: "X", balanceCents: 5, source: "MANUAL", updatedAt: null },
        ],
      }),
    ).accounts.map(({ label: _, ...a }) => a);
    expect(v).toEqual([
      { accountId: "fondo", name: "Fondo", sub: "a precio del fondo", value: formatCents(108000) },
      {
        accountId: "mi",
        name: "MyInvestor cuenta",
        sub: "extracto · previsto",
        value: formatCents(95000),
      },
      { accountId: "x", name: "X", sub: "a mano", value: formatCents(5) },
    ]);
  });
});

describe("groupDetail", () => {
  it("con media: lo normal y cuánto lleva, del 1 a hoy, y el detalle con sus barras", () => {
    const g = group("Casa", 14300, 38600, {
      details: [
        {
          categoryId: "vivienda",
          name: "Vivienda",
          totalCents: 10000,
          averagePrevious3Cents: 30000,
        },
        { categoryId: "luz", name: "Suministros", totalCents: 4300, averagePrevious3Cents: null },
        { categoryId: "vacio", name: "Vacío", totalCents: 0, averagePrevious3Cents: 0 },
      ],
    });
    const d = groupDetail(g, "2026-11-07");
    expect(d.title).toBe("Casa");
    expect(d.total).toBe(eur("143"));
    expect(d.summary).toBe(
      `Lo normal en un mes entero: ${eur("386")}. Llevas el 37${NNBSP}%, del 1 al 7 nov.`,
    );
    expect(d.rows.map((r) => r.name)).toEqual(["Vivienda", "Suministros"]);
    expect(d.rows[0]?.part).toBeCloseTo(1 / 3);
    expect(d.rows[1]?.mark).toBeNull();
    expect(d.noDetail).toBeNull();
  });

  it("grupo nuevo y sin detalle", () => {
    const d = groupDetail(group("Suscripciones", 1299, null), "2026-11-07");
    expect(d.summary).toBe("Es un grupo nuevo: aún no tengo media con la que compararlo.");
    expect(d.noDetail).toBe("Todo va a Suscripciones, sin detalle.");
    expect(d.rows).toEqual([]);
  });

  it("una devolución mayor que el gasto no da porcentaje negativo", () => {
    const d = groupDetail(group("Compras", -500, 1000), "2026-11-07");
    expect(d.summary).toContain(`Llevas el 0${NNBSP}%`);
  });
});

describe("préstamos y patrimonio en Inicio (encargo 006, P5; H5, H13)", () => {
  const loansGroupOf = (total: number) =>
    group("Préstamos", total, 90000, { categoryId: "prestamos", section: "LOANS" });
  const pay = (over = {}) => ({
    loanId: "hipoteca",
    name: "Hipoteca",
    paymentCents: 74210,
    netCents: 74210,
    paidOn: "2026-10-30",
    compensationName: null,
    compensationPending: false,
    compensationExpectedCents: null,
    ...over,
  });

  it("sin préstamos ni vivienda: nada nuevo y el gasto sigue como antes", () => {
    const v = readyOf(panel());
    expect(v.worth).toBeNull();
    expect(v.loans).toBeNull();
    expect(v.spend.split).toBeNull();
  });

  it("el gasto se parte en corrientes y cuotas, con su total, y las cuotas no salen entre los grupos", () => {
    const v = readyOf(
      panel({
        incomeExpense: { incomeCents: 0, expenseCents: 176840 + 74210, previous: null },
        groups: [group("Casa", 120000, 100000), group("Comida", 56840, 74000), loansGroupOf(74210)],
        loanPayments: [pay()],
      }),
    );
    expect(v.spend.rows.map((r) => r.name)).toEqual(["Casa", "Comida"]);
    expect(v.spend.split).toMatchObject({
      currentTitle: "Gastos corrientes",
      current: eur("1.768"),
      loansTitle: "Préstamos",
      loans: eur("742"),
      totalTitle: "Total del mes",
      total: eur("2.511"),
    });
    const split = v.spend.split;
    expect((split?.currentPart ?? 0) + (split?.loansPart ?? 0)).toBeCloseTo(1, 5);
    expect(v.loans).toMatchObject({ title: "Préstamos", total: eur("742") });
    expect(v.loans?.rows[0]).toMatchObject({
      name: "Hipoteca",
      value: eur("742"),
      line: "Cobrada el 30 oct",
      done: true,
      note: null,
    });
    expect(v.loans?.note).toBe(
      "La cuota entera cuenta como gasto; lo que baja tu deuda es el capital.",
    );
  });

  it("la cuota dice cuánto baja la deuda y cuánto son intereses, si se sabe", () => {
    const v = readyOf(
      panel({ loanPayments: [pay({ capitalCents: 50000, interestCents: 24210 })] }),
    );
    expect(v.loans?.rows[0]).toMatchObject({
      capital: formatCents(50000),
      interest: formatCents(24210),
    });
  });

  it("una cuenta que espera su primer extracto sale sin cifra", () => {
    const base = panel();
    const [first, ...others] = base.accounts;
    const v = readyOf({
      ...base,
      accounts: [{ ...(first as (typeof base.accounts)[number]), pending: true }, ...others],
    });
    expect(v.accounts[0]).toMatchObject({ value: "", sub: "esperando el primer extracto" });
    expect(v.accounts[0]?.label).toBe(`${first?.name}: esperando el primer extracto`);
  });

  it("solo cuotas: no hay filas de gasto corriente y no sale «aún no has gastado»", () => {
    const v = readyOf(
      panel({
        incomeExpense: { incomeCents: 0, expenseCents: 74210, previous: null },
        groups: [loansGroupOf(74210)],
        loanPayments: [pay()],
      }),
    );
    expect(v.spend.rows).toEqual([]);
    expect(v.spend.empty).toBeNull();
    expect(v.spend.split).toMatchObject({ current: eur("0"), currentPart: 0, loansPart: 1 });
  });

  it("una cuota sin cobrar aún y con la parte de Marta pendiente lo dice con su nombre", () => {
    const v = readyOf(
      panel({
        incomeExpense: { incomeCents: 0, expenseCents: 0, previous: null },
        groups: [],
        loanPayments: [
          pay({
            loanId: "reforma",
            name: "Reforma",
            paymentCents: 21240,
            netCents: 21240,
            paidOn: null,
            compensationName: "Marta",
            compensationPending: true,
            compensationExpectedCents: 10620,
          }),
        ],
      }),
    );
    expect(v.loans?.rows[0]).toMatchObject({
      line: "Aún sin cobrar este mes",
      done: false,
      note: "Marta te devolverá 106 €".replace(" €", `${NNBSP}€`),
    });
    expect(v.loans?.total).toBe(eur("0"));
    expect(v.spend.split).toBeNull();
  });

  it("con la devolución ya recibida, la fila enseña lo que te cuesta y la cuota entera", () => {
    const v = readyOf(
      panel({
        incomeExpense: { incomeCents: 0, expenseCents: 10620, previous: null },
        groups: [loansGroupOf(10620)],
        loanPayments: [
          pay({
            loanId: "reforma",
            name: "Reforma",
            paymentCents: 21240,
            netCents: 10620,
            compensationName: "Marta",
          }),
        ],
      }),
    );
    expect(v.loans?.rows[0]).toMatchObject({
      value: eur("106"),
      line: `Cobrada el 30 oct · cuota de ${eur("212")}`,
      note: null,
    });
  });

  it("un grupo de préstamos sin importe y sin cuotas no abre el bloque; con importe y sin cuotas, sí", () => {
    expect(readyOf(panel({ groups: [loansGroupOf(0)], loanPayments: [] })).loans).toBeNull();
    const v = readyOf(
      panel({
        incomeExpense: { incomeCents: 0, expenseCents: 74210, previous: null },
        groups: [loansGroupOf(74210)],
      }),
    );
    expect(v.loans).toMatchObject({ rows: [], total: eur("742") });
  });

  it("sin nombre de quien devuelve, el aviso no inventa uno", () => {
    const v = readyOf(
      panel({
        loanPayments: [pay({ paidOn: null, compensationPending: true, compensationName: null })],
        groups: [loansGroupOf(0)],
      }),
    );
    expect(v.loans?.rows[0]?.note).toBeNull();
  });

  it("la devolución pendiente sin importe esperado dice solo que falta", () => {
    const v = readyOf(
      panel({
        loanPayments: [
          pay({
            compensationPending: true,
            compensationName: "Marta",
            compensationExpectedCents: null,
          }),
        ],
      }),
    );
    expect(v.loans?.rows[0]?.note).toBe("Marta aún no ha pasado su parte");
  });

  it("patrimonio neto: la cifra, Tengo y Debo sin otro signo y la referencia en palabras", () => {
    const v = readyOf(
      panel({
        netWorth: {
          netCents: 12748200,
          assetsCents: 27000000,
          debtsCents: 14251800,
          previousNetCents: 12619600,
        },
      }),
    );
    expect(v.worth).toMatchObject({
      title: "Patrimonio neto",
      net: eur("127.482"),
      tengo: eur("270.000"),
      debo: eur("142.518"),
      reference: `${eur("1.286")} más que el 31 oct`,
    });
    expect(v.worth?.label).toContain("Tengo");
    expect(v.worth?.label).toContain("Debo");
  });

  it("neto negativo, igual que el mes pasado, sin referencia y sin deudas", () => {
    const base = { assetsCents: 100000, debtsCents: 0 };
    expect(
      readyOf(panel({ netWorth: { ...base, netCents: -320000, previousNetCents: -320010 } })).worth,
    ).toMatchObject({
      net: `${MINUS}${eur("3.200")}`,
      reference: "igual que el 31 oct",
      debo: eur("0"),
    });
    expect(
      readyOf(panel({ netWorth: { ...base, netCents: 500000, previousNetCents: 600000 } })).worth
        ?.reference,
    ).toBe(`${eur("1.000")} menos que el 31 oct`);
    expect(
      readyOf(panel({ netWorth: { ...base, netCents: 5, previousNetCents: null } })).worth
        ?.reference,
    ).toBeNull();
    expect(
      readyOf(
        panel({
          balance: { ...panel().balance, previousCloseDate: null },
          netWorth: { ...base, netCents: 5, previousNetCents: 1 },
        }),
      ).worth?.reference,
    ).toBeNull();
  });

  it("la fecha del neto es la suya, y sin dato del cierre lo dice (022)", () => {
    const base = { netCents: 5_000, assetsCents: 5_000, debtsCents: 0 };
    const con = (previousNetCents: number | null, previousNetDate: string | null) =>
      readyOf(panel({ netWorth: { ...base, previousNetCents, previousNetDate } })).worth?.reference;
    expect(con(1_000, "2026-09-30")).toBe(`${eur("40")} más que el 30 sep`);
    expect(con(null, "2026-09-30")).toBe("sin dato del mes pasado");
    expect(con(null, null)).toBeNull();
  });

  it("un cierre sin precio de entonces lo dice en la línea y no se compara (022)", () => {
    const p = panel();
    const v = readyOf(
      panel({
        balance: { ...p.balance, previousCloseCents: null },
        history: p.history.map((h, i) => (i === 0 ? { ...h, atCost: true, incomplete: true } : h)),
      }),
    );
    expect(v.balanceLine[0]).toBe("sin dato del mes pasado");
    expect(v.history[0]?.label).toContain("por lo aportado");
    expect(v.history[0]?.label).toContain("sin alguna cuenta que empieza después");
    expect(v.history.at(-1)?.label).toMatch(/^Hoy, /);
  });

  it("las frases de préstamos llevan su cifra y su palabra (no solo color)", () => {
    expect(loanTexts.paid(15)).toBe(`Devuelto el 15${NNBSP}%`);
    expect(loanTexts.left(254)).toBe("Quedan 254 cuotas");
    expect(loanTexts.left(1)).toBe("Quedan 1 cuota");
    expect(loanTexts.ends("2048-01-31")).toBe("acaba el 31 ene 2048");
    expect(loanTexts.share(50)).toBe(`tu parte: 50${NNBSP}%`);
    expect(loanTexts.otherPending("Marta", "2026-11")).toBe(
      "Marta aún no ha pasado su parte de noviembre",
    );
    expect(loanTexts.saved(1234500)).toBe(`Te ahorras ${eur("12.345")} en intereses`);
    expect(loanTexts.feeMax(2500)).toBe(`como mucho ${eur("25")}`);
    expect(loanTexts.staleDays(41)).toBe("Este valor tiene 41 días");
    expect(loanTexts.valueOf("2026-11-07")).toBe("valor del 7 nov");
    expect(loanTexts.owned(40)).toBe(`ya es tuyo el 40${NNBSP}%`);
    expect(loanTexts.valueOf("2026-11-03")).toBe("valor del 3 nov");
    expect(loanTexts.calc(100, 250)).toBe(
      `la app calculaba ${formatCents(100)}; tú dices ${formatCents(250)}`,
    );
  });
});

describe("Inicio nuevo (013): fichas, «cómo va el mes» y burbuja", () => {
  const acc = (id: string, cents: number, inTotal?: number) => ({
    accountId: id,
    name: id,
    balanceCents: cents,
    source: "MANUAL" as const,
    updatedAt: null,
    ...(inTotal === undefined ? {} : { inTotalCents: inTotal }),
  });
  const total = (cents: number) => ({
    totalCents: cents,
    previousCloseCents: null,
    previousCloseDate: null,
    excludesInvestments: true,
    investmentsPriceDate: null,
  });

  it("sin cuentas: el vacío de «se empieza en la web», aunque haya movimientos", () => {
    const v = homeView({ status: "ok", panel: panel({ accounts: [], balance: total(0) }) }, NOW);
    expect(v).toMatchObject({
      kind: "empty",
      title: "Aún no hay ninguna cuenta",
      text: "Se empieza en la web, desde el PC. Allí eliges cómo empezar y das de alta tus cuentas.",
      actions: [{ label: "Abrir la web", href: "#/" }],
    });
  });

  it("una cuenta: su ficha vale el total", () => {
    const v = readyOf(panel({ accounts: [acc("a", 1234, 1234)], balance: total(1234) }));
    expect(v.accounts.map((a) => a.value)).toEqual([formatCents(1234)]);
  });

  it("muchas cuentas: la ficha usa lo que cuenta en el total, y suman el total", () => {
    // El fondo: saldo 1.000 €, a precio 1.080 €, en el total con lo no valorado (1.100 €).
    const fondo = { ...acc("fondo", 100000, 110000), marketValueCents: 108000 };
    const prev = { ...acc("mi", 100000, 95000), projection: { cents: 95000, plannedCount: 1 } };
    const otras = Array.from({ length: 10 }, (_, i) =>
      acc(`c${i}`, 1000 * (i + 1), 1000 * (i + 1)),
    );
    const accounts = [fondo, prev, ...otras];
    const sum = accounts.reduce((n, a) => n + (a.inTotalCents ?? 0), 0);
    const v = readyOf(panel({ accounts, balance: total(sum) }));
    expect(v.accounts).toHaveLength(12);
    expect(v.accounts[0]?.value).toBe(formatCents(110000));
    expect(v.accounts[1]?.value).toBe(formatCents(95000));
    const parsed = v.accounts.reduce(
      (n, a) =>
        n +
        Number(
          a.value
            .replace(/[^\d,−-]/g, "")
            .replace(",", ".")
            .replace("−", "-"),
        ) *
          100,
      0,
    );
    expect(Math.round(parsed)).toBe(sum);
  });

  it("cómo va el mes: gastado frente a lo normal, entra y sale, recibos que quedan", () => {
    const v = readyOf(
      panel({ bills: { month: "2026-11", paidCents: 5000, leftCents: 12000, leftCount: 3 } }),
    );
    // Lo normal: la suma de las medias de los grupos (1.000 + 740 + 20 = 1.760 €).
    expect(v.month.spent).toEqual({
      title: "Gastado",
      value: eur("1.768"),
      part: 1,
      mark: 176000 / 176840,
      normal: `lo normal en un mes entero: ${eur("1.760")}`,
    });
    // Con la media del servidor, esa y no la suma redondeada de los grupos (022).
    const spending = {
      month: "2026-11",
      totalCents: 176840,
      loans: null,
      subscriptions: { cents: 0, monthlyCents: 0, count: 0, proratedCount: 0 },
      rest: { cents: 176840, top: null },
      year: { months: ["2026-11"], firstMonth: "2026-11", series: [] },
    };
    const conMedia = (normalCents: number | null) =>
      readyOf(panel({ spending: { ...spending, normalCents } })).month.spent.normal;
    expect(conMedia(150000)).toBe(`lo normal en un mes entero: ${eur("1.500")}`);
    expect(conMedia(null)).toBeNull();
    expect(v.month.io).toBe(`Entra ${eur("1.000")} · sale ${eur("768")} más de lo que entra`);
    expect(v.month.bills).toBe(`Queda por pagar ${eur("120")} en 3 pagos`);
    expect(v.month.range).toBe("del 1 al 7 nov");
    expect(v.month.label).toContain("Cómo va noviembre. Gastado");
  });

  it("un recibo, ninguno, sin recuento (servidor anterior) y sin recibos", () => {
    const line = (bills: PanelData["bills"]) => readyOf(panel({ bills })).month.bills;
    expect(line({ month: "2026-11", paidCents: 0, leftCents: 990, leftCount: 1 })).toBe(
      `Queda por pagar ${eur("10")} en 1 pago`,
    );
    expect(line({ month: "2026-11", paidCents: 990, leftCents: 0, leftCount: 0 })).toBe(
      "Ya está todo pagado este mes",
    );
    expect(line({ month: "2026-11", paidCents: 990, leftCents: 0 })).toBe(
      "Ya está todo pagado este mes",
    );
    expect(line({ month: "2026-11", paidCents: 0, leftCents: 990 })).toBe(
      `Queda por pagar ${eur("10")}`,
    );
    expect(line(null)).toBeNull();
    expect(line(undefined)).toBeNull();
  });

  it("sin media: sin marca ni «lo normal»; sin gasto, la barra vacía; devoluciones, 0 €", () => {
    const sinMedia = readyOf(panel({ groups: [group("Casa", 120000, null)] })).month.spent;
    expect(sinMedia.mark).toBeNull();
    expect(sinMedia.normal).toBeNull();
    const nada = readyOf(
      panel({ incomeExpense: { incomeCents: 0, expenseCents: 0, previous: null } }),
    ).month;
    expect(nada.spent.part).toBe(0);
    expect(nada.spent.mark).toBe(1);
    const vuelta = readyOf(
      panel({ incomeExpense: { incomeCents: 0, expenseCents: -500, previous: null } }),
    ).month;
    expect(vuelta.spent.value).toBe(eur("0"));
    expect(vuelta.io).toBe("Aún no ha entrado dinero este mes");
    const io = (incomeCents: number, expenseCents: number) =>
      readyOf(panel({ incomeExpense: { incomeCents, expenseCents, previous: null } })).month.io;
    expect(io(200000, 50000)).toBe(`Entra ${eur("2.000")} · ${eur("1.500")} más de lo que sale`);
    expect(io(100000, 100020)).toBe(`Entra ${eur("1.000")} · lo mismo que sale`);
  });

  it("con el modo privado, las cifras del bloque se tapan y el lector dice «importe oculto»", () => {
    setAmountsHidden(true);
    const m = readyOf(panel()).month;
    expect(m.spent.value).not.toMatch(/\d/);
    expect(m.label).toContain(SPOKEN_MASK);
    expect(readyOf(panel()).accounts[0]?.label).toContain(SPOKEN_MASK);
  });
});

describe("la burbuja de avisos (013)", () => {
  it("sin avisos: la campana sola", () => {
    expect(alertsBubble(0, 0)).toEqual({ count: 0, label: "Avisos", review: null });
  });

  it("uno y muchos avisos importantes", () => {
    expect(alertsBubble(1, 0).label).toBe("Avisos, 1 importante");
    expect(alertsBubble(12, 0)).toMatchObject({ count: 12, label: "Avisos, 12 importantes" });
  });

  it("los pendientes de revisión no suman a la campana: van como fila de la hoja", () => {
    expect(alertsBubble(0, 1)).toEqual({
      count: 0,
      label: "Avisos",
      review: { text: "Tengo 1 movimiento que no sé clasificar.", href: "#/cola" },
    });
    expect(alertsBubble(2, 5).review?.text).toBe("Tengo 5 movimientos que no sé clasificar.");
  });

  it("un recuento negativo (no debería) cuenta como ninguno", () => {
    expect(alertsBubble(-1, 0).count).toBe(0);
  });
});
