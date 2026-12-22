import { describe, expect, it } from "vitest";
import {
  type BillDef,
  billKey,
  billMonth,
  type Charge,
  detectRecurring,
  expectedDates,
  freeUntilPayday,
  isDirectDebit,
  linkCharges,
  monthlyEquivalent,
  nextPayday,
  priceChanges,
} from "./bills";
import {
  AGUA,
  ALQUILER,
  BILLS_LEDGER,
  BILLS_TODAY,
  FINANCIACION,
  GASOLINA,
  GIMNASIO,
  LUZ,
  NOMINA_COBROS,
  PADEL,
  SEGURO,
  SUPER,
  SUSCRIPCIONES,
  TELEFONO,
  TRASPASO,
} from "./bills.fixtures";

let seq = 0;
function ch(date: string, amountCents: number, over: Partial<Charge> = {}): Charge {
  seq += 1;
  return {
    entryId: `t${seq}`,
    date,
    amountCents,
    key: "ACREEDOR",
    accountId: "bbva",
    kind: "BILL",
    directDebit: true,
    name: "Acreedor",
    ...over,
  };
}

function def(over: Partial<BillDef> = {}): BillDef {
  return {
    id: "b1",
    keys: [{ key: "ACREEDOR", bandCents: 0 }],
    period: "MONTHLY",
    anchorOn: "2026-10-12",
    amountCents: 5000,
    variable: false,
    pausedOn: null,
    createdAt: "2026-10-15T08:00:00.000Z",
    ...over,
  };
}

describe("billKey", () => {
  it("los dos formatos del banco del mismo acreedor dan la misma clave", () => {
    expect(billKey("ADEUDO RECIBO LUZ DEL SUR SA Nº 83921746")).toBe("LUZ SUR");
    expect(billKey("ADEUDOS // RECIBOS // LUZ DEL SUR SLU")).toBe("LUZ SUR");
    expect(billKey("Adeudo MOVITEL TELECOM SLU")).toBe(billKey("RECIBO MOVITEL TELECOM SA"));
  });

  it("quita formas jurídicas, números largos, acentos y palabras repetidas; ordena", () => {
    expect(billKey("Seguros Áurora S.A. póliza 55120993 ES0021000418450200051332")).toBe(
      "AURORA POLIZA SEGUROS",
    );
    expect(billKey("sur luz LUZ")).toBe("LUZ SUR");
    expect(billKey("COMPRA TARJ 4B 1234 STREAMFLIX")).toBe("STREAMFLIX");
  });

  it("dos acreedores distintos no se juntan", () => {
    expect(billKey("RECIBO LUZ DEL SUR")).not.toBe(billKey("RECIBO LUZ DEL NORTE"));
  });

  it("un concepto que solo trae palabras del banco da la clave vacía", () => {
    expect(billKey("PAGO CON TARJETA")).toBe("");
    expect(billKey("")).toBe("");
  });
});

describe("isDirectDebit", () => {
  it("adeudo, recibo o domiciliación, con o sin acento", () => {
    expect(isDirectDebit("ADEUDO RECIBO LUZ")).toBe(true);
    expect(isDirectDebit("Recibo gimnasio")).toBe(true);
    expect(isDirectDebit("Domiciliación seguro")).toBe(true);
  });

  it("una compra de tarjeta o una transferencia no lo es", () => {
    expect(isDirectDebit("COMPRA TARJ 4B 1234 STREAMFLIX")).toBe(false);
    expect(isDirectDebit("TRASPASO A CUENTA AHORRO")).toBe(false);
  });
});

describe("expectedDates", () => {
  it("recorta el día a fin de mes (31 → 30, febrero)", () => {
    expect(
      expectedDates({ period: "MONTHLY", anchorOn: "2026-01-31" }, "2026-02-01", "2026-04-30"),
    ).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
  });

  it("también hacia atrás desde el ancla", () => {
    expect(
      expectedDates({ period: "MONTHLY", anchorOn: "2026-01-31" }, "2025-11-01", "2025-12-31"),
    ).toEqual(["2025-11-30", "2025-12-31"]);
  });

  it("bimestral, trimestral, semestral y anual saltan de su ancla", () => {
    expect(
      expectedDates({ period: "BIMONTHLY", anchorOn: "2026-09-08" }, "2026-01-01", "2026-12-31"),
    ).toEqual(["2026-01-08", "2026-03-08", "2026-05-08", "2026-07-08", "2026-09-08", "2026-11-08"]);
    expect(
      expectedDates({ period: "QUARTERLY", anchorOn: "2026-02-20" }, "2026-04-01", "2026-12-31"),
    ).toEqual(["2026-05-20", "2026-08-20", "2026-11-20"]);
    expect(
      expectedDates({ period: "SEMIANNUAL", anchorOn: "2026-03-10" }, "2026-01-01", "2027-12-31"),
    ).toEqual(["2026-03-10", "2026-09-10", "2027-03-10", "2027-09-10"]);
    expect(
      expectedDates({ period: "ANNUAL", anchorOn: "2026-03-10" }, "2027-01-01", "2027-12-31"),
    ).toEqual(["2027-03-10"]);
  });

  it("un ancla en 29 de febrero cae el 28 los años que no son bisiestos", () => {
    expect(
      expectedDates({ period: "ANNUAL", anchorOn: "2024-02-29" }, "2025-01-01", "2025-12-31"),
    ).toEqual(["2025-02-28"]);
  });

  it("sin fechas en el intervalo, vacío", () => {
    expect(
      expectedDates({ period: "ANNUAL", anchorOn: "2026-03-10" }, "2026-04-01", "2026-12-31"),
    ).toEqual([]);
    expect(
      expectedDates({ period: "MONTHLY", anchorOn: "2026-03-10" }, "2026-12-31", "2026-01-01"),
    ).toEqual([]);
  });
});

describe("detectRecurring (H1) con el libro inventado", () => {
  const proposals = detectRecurring(BILLS_LEDGER, { today: BILLS_TODAY, known: [], dismissed: [] });
  const by = (key: string) => proposals.filter((p) => p.key === key);

  it("salen luz, teléfono, seguro, agua, gimnasio, cada suscripción por separado y el traspaso", () => {
    expect(proposals.map((p) => `${p.key}:${p.bandCents}`)).toEqual(
      [
        "FORMA GIMNASIO:3500",
        "LUZ SUR:0",
        "MOVITEL TELECOM:3990",
        "AURORA POLIZA SEGUROS:8500",
        "STREAMFLIX:999",
        "STREAMFLIX:1499",
        "AHORRO CUENTA TRASPASO:20000",
        "AGUAS VALLE:0",
      ].sort((a, b) => {
        const [ka = "", ba = ""] = a.split(":");
        const [kb = "", bb = ""] = b.split(":");
        return ka.localeCompare(kb) || Number(ba) - Number(bb);
      }),
    );
  });

  it("no salen supermercado, gasolina, pádel, la financiación terminada ni el alquiler antiguo", () => {
    for (const key of [SUPER, GASOLINA, PADEL, FINANCIACION, ALQUILER].map(
      (l) => (l[0] as Charge).key,
    )) {
      expect(by(key)).toEqual([]);
    }
  });

  it("la luz es variable, de cualquier importe, con su rango y la media de los 3 últimos", () => {
    const luz = by("LUZ SUR")[0];
    expect(luz).toMatchObject({
      kind: "BILL",
      period: "MONTHLY",
      variable: true,
      bandCents: 0,
      minCents: 4500,
      maxCents: 7900,
      amountCents: 6233, // (5600 + 6200 + 6600 + 5900) → últimos 3: 6200, 6600, 5900 = 18700 / 3
      anchorOn: "2026-11-12",
    });
    expect(luz?.charges).toHaveLength(12);
  });

  it("el teléfono es fijo, con su último importe y la banda de los anteriores", () => {
    expect(by("MOVITEL TELECOM")[0]).toMatchObject({
      variable: false,
      period: "MONTHLY",
      amountCents: 4290,
      bandCents: 3990,
      anchorOn: "2026-10-26",
    });
  });

  it("seguro trimestral, agua bimestral variable, gimnasio mensual", () => {
    expect(by("AURORA POLIZA SEGUROS")[0]).toMatchObject({ period: "QUARTERLY", variable: false });
    expect(by("AGUAS VALLE")[0]).toMatchObject({
      period: "BIMONTHLY",
      variable: true,
      minCents: 2400,
      maxCents: 3900,
    });
    expect(by("FORMA GIMNASIO")[0]).toMatchObject({ period: "MONTHLY", amountCents: 3500 });
  });

  it("las dos suscripciones del mismo comercio salen por separado, por importe", () => {
    const subs = by("STREAMFLIX");
    expect(subs.map((p) => [p.bandCents, p.amountCents, p.charges.length])).toEqual([
      [999, 999, 12],
      [1499, 1499, 12],
    ]);
    expect(SUSCRIPCIONES).toHaveLength(32);
  });

  it("el traspaso a una cuenta propia es de tipo OWN_TRANSFER", () => {
    expect(by("AHORRO CUENTA TRASPASO")[0]?.kind).toBe("OWN_TRANSFER");
    expect(TRASPASO).toHaveLength(16);
  });

  it("lo ya añadido no vuelve a salir, ni siquiera con una subida de importe", () => {
    const out = detectRecurring(BILLS_LEDGER, {
      today: BILLS_TODAY,
      known: [
        { key: "MOVITEL TELECOM", bandCents: 4290 },
        { key: "LUZ SUR", bandCents: 0 },
      ],
      dismissed: [],
    });
    expect(out.map((p) => p.key)).not.toContain("MOVITEL TELECOM");
    expect(out.map((p) => p.key)).not.toContain("LUZ SUR");
    expect(out.map((p) => p.key)).toContain("FORMA GIMNASIO");
  });

  it("«No es un recibo» quita solo esa banda y no vuelve a salir con un cargo nuevo", () => {
    const out = detectRecurring(BILLS_LEDGER, {
      today: BILLS_TODAY,
      known: [],
      dismissed: [{ key: "STREAMFLIX", bandCents: 999 }],
    });
    expect(out.filter((p) => p.key === "STREAMFLIX").map((p) => p.bandCents)).toEqual([1499]);
    const withNew = detectRecurring(
      [...BILLS_LEDGER, ch("2026-11-09", 999, { key: "STREAMFLIX", directDebit: false })],
      { today: BILLS_TODAY, known: [], dismissed: [{ key: "STREAMFLIX", bandCents: 999 }] },
    );
    expect(withNew.filter((p) => p.key === "STREAMFLIX").map((p) => p.bandCents)).toEqual([1499]);
  });

  it("descartar con banda 0 descarta todo el comercio", () => {
    const out = detectRecurring(BILLS_LEDGER, {
      today: BILLS_TODAY,
      known: [],
      dismissed: [{ key: "STREAMFLIX", bandCents: 0 }],
    });
    expect(out.map((p) => p.key)).not.toContain("STREAMFLIX");
  });

  it("los cargos de después de hoy y los de clave vacía no cuentan", () => {
    const out = detectRecurring(
      [
        ...GIMNASIO.filter((c) => c.date < "2026-10-01"),
        ch("2026-12-01", 3500, { key: GIMNASIO[0]?.key as string }),
        ...[1, 2, 3, 4].map((m) => ch(`2026-0${m}-10`, 1000, { key: "" })),
      ],
      { today: "2026-10-05", known: [], dismissed: [] },
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.anchorOn).toBe("2026-09-01");
  });

  it("con solo dos cargos, o dos meses distintos, no hay propuesta", () => {
    const two = [ch("2026-09-10", 1000), ch("2026-10-10", 1000)];
    expect(detectRecurring(two, { today: "2026-10-20", known: [], dismissed: [] })).toEqual([]);
    const sameMonth = [ch("2026-09-10", 1000), ch("2026-09-20", 1000), ch("2026-10-10", 1000)];
    expect(detectRecurring(sameMonth, { today: "2026-10-20", known: [], dismissed: [] })).toEqual(
      [],
    );
  });

  it("dos cargos en un mes cuentan una vez al medir el periodo", () => {
    const withDouble = [
      ch("2026-07-10", 1000),
      ch("2026-08-10", 1000),
      ch("2026-08-12", 1000),
      ch("2026-09-10", 1000),
    ];
    expect(
      detectRecurring(withDouble, { today: "2026-09-20", known: [], dismissed: [] }),
    ).toHaveLength(1);
  });

  it("un cargo estable por tarjeta (suscripción) sale; uno variable por tarjeta, no", () => {
    const stable = [1, 2, 3, 4].map((m) => ch(`2026-0${m}-10`, 1000, { directDebit: false }));
    const wobbly = [1, 2, 3, 4].map((m) =>
      ch(`2026-0${m}-10`, [1000, 2000, 3500, 800][m - 1] as number, { directDebit: false }),
    );
    expect(detectRecurring(stable, { today: "2026-04-20", known: [], dismissed: [] })).toHaveLength(
      1,
    );
    expect(detectRecurring(wobbly, { today: "2026-04-20", known: [], dismissed: [] })).toEqual([]);
  });

  it("una luz domiciliada que varía poco (±15 %) sale como un solo recibo variable, no como varios fijos", () => {
    const wobble = [
      1000, 1150, 900, 1100, 950, 1120, 880, 1050, 1180, 920, 1080, 970, 1130, 890, 1060, 1010,
    ];
    const luz = wobble.map((c, i) =>
      ch(
        `${2025 + Math.floor((7 + i) / 12)}-${String(((7 + i) % 12) + 1).padStart(2, "0")}-12`,
        c * 5,
      ),
    );
    const out = detectRecurring(luz, { today: "2026-11-20", known: [], dismissed: [] });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ variable: true, period: "MONTHLY", bandCents: 0 });
  });

  it("descartar una suscripción no oculta otra del mismo comercio con importe más de un 10 % distinto", () => {
    const sub = (cents: number) =>
      [1, 2, 3, 4].map((m) => ch(`2026-0${m}-10`, cents, { directDebit: false }));
    const out = detectRecurring([...sub(999), ...sub(1199)], {
      today: "2026-04-20",
      known: [],
      dismissed: [{ key: "ACREEDOR", bandCents: 999 }],
    });
    expect(out.map((p) => p.bandCents)).toEqual([1199]);
  });

  it("variable domiciliado sin periodo regular, o parado hace tiempo, no sale", () => {
    const irregular = ["2026-01-05", "2026-02-20", "2026-04-10", "2026-06-01"].map((d, i) =>
      ch(d, [1000, 2200, 3300, 4400][i] as number),
    );
    expect(detectRecurring(irregular, { today: "2026-04-10", known: [], dismissed: [] })).toEqual(
      [],
    );
    const old = [1, 2, 3, 4].map((m) =>
      ch(`2026-0${m}-10`, [1000, 2000, 3500, 800][m - 1] as number),
    );
    expect(detectRecurring(old, { today: "2026-07-20", known: [], dismissed: [] })).toEqual([]);
    expect(detectRecurring(old, { today: "2026-05-20", known: [], dismissed: [] })).toHaveLength(1);
  });

  it("los límites de cada periodo: 25-35 días mensual, 55-70 bimestral, 85-100 trimestral", () => {
    const cases: [number, string | undefined][] = [
      [24, undefined],
      [25, "MONTHLY"],
      [35, "MONTHLY"],
      [36, undefined],
      [54, undefined],
      [55, "BIMONTHLY"],
      [70, "BIMONTHLY"],
      [71, undefined],
      [84, undefined],
      [85, "QUARTERLY"],
      [100, "QUARTERLY"],
      [101, undefined],
    ];
    for (const [gap, period] of cases) {
      const dates = [0, 1, 2, 3].map((i) => {
        const ms = Date.parse("2026-01-31T00:00:00Z") + i * gap * 86_400_000;
        return new Date(ms).toISOString().slice(0, 10);
      });
      const last = dates[3] as string;
      const out = detectRecurring(
        dates.map((d) => ch(d, 1000)),
        { today: last, known: [], dismissed: [] },
      );
      expect(out[0]?.period, `salto de ${gap} días`).toBe(period);
    }
  });

  it("un recibo que lleva más de dos periodos sin cargo ya no sale; con exactamente dos, sí", () => {
    const monthly = ["2026-01-10", "2026-02-10", "2026-03-10"].map((d) => ch(d, 1000));
    expect(
      detectRecurring(monthly, { today: "2026-05-09", known: [], dismissed: [] }),
    ).toHaveLength(1);
    expect(detectRecurring(monthly, { today: "2026-05-10", known: [], dismissed: [] })).toEqual([]);
  });
});

describe("linkCharges (H4)", () => {
  it("cae en la ventana de ±7 días de la fecha esperada (el 7.º sí, el 8.º no)", () => {
    const d = def({ anchorOn: "2026-10-26", amountCents: 3990 });
    const link = (date: string) => linkCharges([d], [ch(date, 3990, { entryId: "x" })]).get("x");
    expect(link("2026-11-19")).toBe("b1");
    expect(link("2026-11-18")).toBeUndefined();
    expect(link("2026-12-03")).toBe("b1");
    expect(link("2026-12-04")).toBeUndefined();
  });

  it("en un recibo trimestral la ventana es la mitad del periodo", () => {
    const d = def({ period: "QUARTERLY", anchorOn: "2026-02-20", amountCents: 8500 });
    const link = (date: string) => linkCharges([d], [ch(date, 8500, { entryId: "x" })]).get("x");
    expect(link("2026-07-04")).toBe("b1");
    expect(link("2026-07-05")).toBeUndefined();
  });

  it("el importe fijo admite una subida de hasta el 25 %", () => {
    const d = def({ amountCents: 3990 });
    const link = (cents: number) =>
      linkCharges([d], [ch("2026-11-12", cents, { entryId: "x" })]).get("x");
    expect(link(4987)).toBe("b1");
    expect(link(4988)).toBeUndefined();
    expect(link(2993)).toBe("b1");
    expect(link(2992)).toBeUndefined();
  });

  it("un recibo variable acepta cualquier importe", () => {
    const d = def({ variable: true });
    expect(linkCharges([d], [ch("2026-11-12", 100000, { entryId: "x" })]).get("x")).toBe("b1");
  });

  it("con varias bandas del mismo origen gana la de importe más cercano", () => {
    const a = def({ id: "a", keys: [{ key: "ACREEDOR", bandCents: 999 }], amountCents: 999 });
    const b = def({ id: "b", keys: [{ key: "ACREEDOR", bandCents: 1499 }], amountCents: 1499 });
    const link = (cents: number) =>
      linkCharges([a, b], [ch("2026-11-12", cents, { entryId: "x" })]).get("x");
    expect(link(1499)).toBe("b");
    expect(link(999)).toBe("a");
    expect(link(1200)).toBe("a");
    expect(linkCharges([b, a], [ch("2026-11-12", 1200, { entryId: "x" })]).get("x")).toBe("a");
  });

  it("el recibo fijo gana al variable del mismo origen", () => {
    const variable = def({ id: "v", variable: true });
    const fixed = def({ id: "f", amountCents: 5000 });
    expect(
      linkCharges([variable, fixed], [ch("2026-11-12", 5000, { entryId: "x" })]).get("x"),
    ).toBe("f");
    expect(
      linkCharges([fixed, variable], [ch("2026-11-12", 5000, { entryId: "x" })]).get("x"),
    ).toBe("f");
  });

  it("a igual importe gana la fecha esperada más cercana, sea cual sea el orden", () => {
    const early = def({ id: "early", anchorOn: "2026-10-10" });
    const late = def({ id: "late", anchorOn: "2026-10-14" });
    expect(linkCharges([early, late], [ch("2026-11-13", 5000, { entryId: "x" })]).get("x")).toBe(
      "late",
    );
    expect(linkCharges([late, early], [ch("2026-11-13", 5000, { entryId: "x" })]).get("x")).toBe(
      "late",
    );
  });

  it("otra clave o fuera de la banda del origen, no enlaza", () => {
    const d = def({ keys: [{ key: "ACREEDOR", bandCents: 1000 }], amountCents: 1000 });
    const link = (over: Partial<Charge>) =>
      linkCharges([d], [ch("2026-11-12", 1000, { entryId: "x", ...over })]).get("x");
    expect(link({})).toBe("b1");
    expect(link({ key: "OTRO" })).toBeUndefined();
    expect(link({ amountCents: 2000 })).toBeUndefined();
  });

  it("un recibo parado a mano sigue enlazando su historial", () => {
    const d = def({ pausedOn: "2026-11-01" });
    expect(linkCharges([d], [ch("2026-11-12", 5000, { entryId: "x" })]).get("x")).toBe("b1");
  });
});

describe("priceChanges (H6)", () => {
  const series = (...cents: number[]) => cents.map((c, i) => ch(`2026-0${i + 1}-10`, c));

  it("+2 % y +0,50 € sí; +2 % y +0,49 € no", () => {
    expect(priceChanges(series(2500, 2550), false)).toEqual([
      { on: "2026-02-10", fromCents: 2500, toCents: 2550, direction: "UP" },
    ]);
    expect(priceChanges(series(2500, 2549), false)).toEqual([]);
  });

  it("los dos umbrales: +0,50 € pero menos del 2 % no marca", () => {
    expect(priceChanges(series(40000, 40050), false)).toEqual([]);
  });

  it("también las bajadas", () => {
    expect(priceChanges(series(3990, 3490), false)).toEqual([
      { on: "2026-02-10", fromCents: 3990, toCents: 3490, direction: "DOWN" },
    ]);
  });

  it("dos subidas seguidas", () => {
    const out = priceChanges(series(3590, 3990, 4290), false);
    expect(out.map((c) => [c.fromCents, c.toCents])).toEqual([
      [3590, 3990],
      [3990, 4290],
    ]);
  });

  it("los variables no marcan subida; sin cargos o con uno, nada", () => {
    expect(priceChanges(series(2500, 5000), true)).toEqual([]);
    expect(priceChanges([], false)).toEqual([]);
    expect(priceChanges(series(2500), false)).toEqual([]);
  });

  it("ordena por fecha antes de comparar", () => {
    expect(priceChanges([ch("2026-02-10", 2600), ch("2026-01-10", 2500)], false)).toHaveLength(1);
  });
});

describe("billMonth (H4, H5, H6)", () => {
  const TODAY = "2026-11-15";
  const prior = (...days: string[]) => days.map((d) => ch(d, 5000));

  it("Pagado: enseña el cargo enlazado", () => {
    const c = ch("2026-11-12", 5000, { entryId: "n" });
    const row = billMonth(def(), [...prior("2026-10-12"), c], [], "2026-11", TODAY);
    expect(row).toMatchObject({
      status: "PAID",
      dueOn: "2026-11-12",
      paidOn: "2026-11-12",
      paidCents: 5000,
      entryIds: ["n"],
      doubleCharged: false,
      daysLate: 0,
      expectedCents: 5000,
      variable: false,
      minCents: null,
      maxCents: null,
      change: null,
    });
  });

  it("Pendiente hasta el 4.º día; Retrasado desde el 5.º, con los días", () => {
    const d = def({ anchorOn: "2026-10-08" });
    const history = prior("2026-10-08");
    expect(billMonth(d, history, [], "2026-11", "2026-11-08")).toMatchObject({
      status: "PENDING",
      daysLate: 0,
    });
    expect(billMonth(d, history, [], "2026-11", "2026-11-12")).toMatchObject({
      status: "PENDING",
      dueOn: "2026-11-08",
    });
    expect(billMonth(d, history, [], "2026-11", "2026-11-13")).toMatchObject({
      status: "LATE",
      daysLate: 5,
    });
    expect(billMonth(d, history, [], "2026-11", TODAY)).toMatchObject({
      status: "LATE",
      daysLate: 7,
    });
  });

  it("No toca este mes: un recibo bimestral en el mes en medio", () => {
    const d = def({ period: "BIMONTHLY", anchorOn: "2026-09-08" });
    expect(billMonth(d, [], [], "2026-10", TODAY)).toMatchObject({
      status: "NOT_THIS_MONTH",
      dueOn: null,
      paidOn: null,
      entryIds: [],
      expectedCents: 5000,
    });
    expect(billMonth(d, [], [], "2026-11", TODAY)).toMatchObject({ dueOn: "2026-11-08" });
  });

  it("Parado: parado a mano, con o sin fecha ese mes", () => {
    const stopped = def({ pausedOn: "2026-11-01" });
    expect(billMonth(stopped, [], [], "2026-11", TODAY)).toMatchObject({
      status: "STOPPED",
      dueOn: "2026-11-12",
    });
    expect(billMonth(stopped, [ch("2026-11-12", 5000)], [], "2026-11", TODAY)).toMatchObject({
      status: "STOPPED",
      paidOn: "2026-11-12",
    });
    const bimonthly = def({ period: "BIMONTHLY", anchorOn: "2026-09-08", pausedOn: "2026-10-01" });
    expect(billMonth(bimonthly, [], [], "2026-10", TODAY)).toMatchObject({
      status: "STOPPED",
      dueOn: null,
    });
  });

  it("Parado: venció sin cargo y faltó también el periodo anterior", () => {
    const d = def({ anchorOn: "2026-10-08" });
    expect(billMonth(d, [], [], "2026-11", TODAY)).toMatchObject({
      status: "STOPPED",
      dueOn: "2026-11-08",
      daysLate: 0,
    });
  });

  it("Parado sin haber vencido: faltaron los dos periodos anteriores; con uno, solo Pendiente", () => {
    const d = def({ anchorOn: "2026-10-26" });
    expect(billMonth(d, [], [], "2026-11", TODAY)).toMatchObject({
      status: "STOPPED",
      dueOn: "2026-11-26",
    });
    expect(billMonth(d, [ch("2026-09-26", 5000)], [], "2026-11", TODAY)).toMatchObject({
      status: "PENDING",
    });
    expect(billMonth(d, [ch("2026-10-26", 5000)], [], "2026-11", TODAY)).toMatchObject({
      status: "PENDING",
    });
  });

  it("meses futuros: un recibo sano no sale Parado por cargos que aún no han llegado", () => {
    const d = def({ anchorOn: "2026-11-12" });
    const linked = [ch("2026-09-12", 5000), ch("2026-10-12", 5000), ch("2026-11-12", 5000)];
    for (const month of ["2026-12", "2027-01", "2027-02"]) {
      expect(billMonth(d, linked, [], month, TODAY).status, month).toBe("PENDING");
    }
  });

  it("un recibo que vuelve a pagarse tras estar parado deja de estarlo", () => {
    const d = def({ anchorOn: "2026-10-08" });
    expect(billMonth(d, [ch("2026-11-09", 5000)], [], "2026-11", TODAY).status).toBe("PAID");
  });

  it("cobrado dos veces: los dos cargos y la marca", () => {
    const a = ch("2026-11-11", 5000, { entryId: "a" });
    const b = ch("2026-11-13", 5000, { entryId: "b" });
    expect(billMonth(def(), [b, a], [], "2026-11", TODAY)).toMatchObject({
      status: "PAID",
      doubleCharged: true,
      entryIds: ["a", "b"],
      paidOn: "2026-11-11",
    });
  });

  it("una devolución con el mismo importe a ±10 días anula el cargo", () => {
    const c = ch("2026-11-12", 5000, { entryId: "c" });
    const refund = (date: string, cents = 5000) => ch(date, cents, { entryId: `r${date}${cents}` });
    const status = (refunds: Charge[]) => billMonth(def(), [c], refunds, "2026-11", TODAY).status;
    expect(status([refund("2026-11-22")])).toBe("STOPPED");
    expect(status([refund("2026-11-02")])).toBe("STOPPED");
    expect(status([refund("2026-11-23")])).toBe("PAID");
    expect(status([refund("2026-11-14", 4000)])).toBe("PAID");
  });

  it("una devolución anula un solo cargo de dos iguales", () => {
    const a = ch("2026-11-11", 5000, { entryId: "a" });
    const b = ch("2026-11-12", 5000, { entryId: "b" });
    const row = billMonth(def(), [a, b], [ch("2026-11-13", 5000)], "2026-11", TODAY);
    expect(row).toMatchObject({ status: "PAID", doubleCharged: false, entryIds: ["b"] });
  });

  it("variable: «unos X €» con la media de los 3 últimos y su rango", () => {
    const d = def({ variable: true, amountCents: 1 });
    const linked = [4000, 5000, 6000, 8000].map((c, i) =>
      ch(`2026-${String(i + 7).padStart(2, "0")}-12`, c),
    );
    const row = billMonth(d, linked, [], "2026-11", TODAY);
    expect(row).toMatchObject({
      expectedCents: 6333,
      minCents: 4000,
      maxCents: 8000,
      change: null,
    });
  });

  it("sin cargos enlazados, el esperado es el de la plantilla y un variable no tiene rango", () => {
    expect(
      billMonth(def({ variable: true, amountCents: 7777 }), [], [], "2026-11", TODAY),
    ).toMatchObject({
      expectedCents: 7777,
      minCents: null,
      maxCents: null,
    });
  });

  it("fijo: el esperado es el del último cargo; los de después de hoy no cuentan", () => {
    const linked = [ch("2026-10-12", 5000), ch("2026-11-12", 5400), ch("2026-12-12", 9000)];
    expect(billMonth(def(), linked, [], "2026-11", TODAY).expectedCents).toBe(5400);
  });

  it("Sube: marca el mes del cambio y el siguiente, no los demás", () => {
    const linked = [ch("2026-09-12", 5000), ch("2026-10-12", 5400)];
    const change = { on: "2026-10-12", fromCents: 5000, toCents: 5400, direction: "UP" };
    expect(billMonth(def(), linked, [], "2026-10", TODAY).change).toEqual(change);
    expect(billMonth(def(), linked, [], "2026-11", TODAY).change).toEqual(change);
    expect(billMonth(def(), linked, [], "2026-12", TODAY).change).toBeNull();
    expect(billMonth(def(), linked, [], "2026-09", TODAY).change).toBeNull();
  });

  it("el libro inventado: teléfono con dos subidas y luz variable", () => {
    const phone = def({
      anchorOn: "2026-10-26",
      amountCents: 4290,
      keys: [{ key: TELEFONO[0]?.key as string, bandCents: 3990 }],
    });
    const row = billMonth(phone, TELEFONO, [], "2026-11", BILLS_TODAY);
    expect(row).toMatchObject({
      status: "PENDING",
      dueOn: "2026-11-26",
      expectedCents: 4290,
      change: { fromCents: 3990, toCents: 4290, direction: "UP" },
    });
    expect(priceChanges(TELEFONO, false).map((c) => c.toCents)).toEqual([3990, 4290]);
    const water = def({
      period: "BIMONTHLY",
      anchorOn: "2026-09-08",
      variable: true,
      amountCents: 3300,
    });
    expect(billMonth(water, AGUA, [], "2026-11", BILLS_TODAY)).toMatchObject({
      status: "LATE",
      daysLate: 7,
      expectedCents: 3133,
    });
    expect(billMonth(water, AGUA, [], "2026-10", BILLS_TODAY).status).toBe("NOT_THIS_MONTH");
    expect(LUZ).toHaveLength(16);
    expect(SEGURO).toHaveLength(5);
    expect(GIMNASIO).toHaveLength(16);
  });
});

describe("nextPayday (H8)", () => {
  const cobro = (date: string, amountCents = 200000) => ({ date, amountCents });

  it("nómina a primeros de mes tras haber sido a fin de mes: no la mueve la de antes", () => {
    expect(nextPayday(NOMINA_COBROS, BILLS_TODAY)).toEqual({
      on: "2026-12-04", // el día 6 es domingo: viernes anterior
      rule: "DAY",
      estimated: true,
      late: false,
    });
  });

  it("a fin de mes (dos últimos cobros el último día hábil): LAST_BUSINESS_DAY, ignorando la paga extra", () => {
    const upToJuly = NOMINA_COBROS.filter((c) => c.date <= "2026-07-31");
    expect(nextPayday(upToJuly, "2026-08-10")).toEqual({
      on: "2026-08-31",
      rule: "LAST_BUSINESS_DAY",
      estimated: true,
      late: false,
    });
  });

  it("una paga extra a mitad de mes no cuenta (por el día habitual)", () => {
    const cobros = [cobro("2026-05-29"), cobro("2026-06-15", 100000), cobro("2026-06-30")];
    expect(nextPayday(cobros, "2026-07-05")).toMatchObject({
      on: "2026-07-31",
      rule: "LAST_BUSINESS_DAY",
    });
  });

  it("con dos cobros en un mes a igual distancia, el último", () => {
    const cobros = [cobro("2026-08-15"), cobro("2026-09-10"), cobro("2026-09-20")];
    expect(nextPayday(cobros, "2026-09-30")).toMatchObject({ on: "2026-10-20", rule: "DAY" });
  });

  it("si todos los meses tienen dos cobros, el de mayor importe; a igual importe, el último", () => {
    const larger = [cobro("2026-09-10", 100), cobro("2026-09-25", 200)];
    expect(nextPayday(larger, "2026-09-30")).toMatchObject({ on: "2026-10-23" }); // 25 oct = domingo
    const same = [cobro("2026-09-10", 100), cobro("2026-09-25", 100)];
    expect(nextPayday(same, "2026-09-30")).toMatchObject({ on: "2026-10-23" }); // 25 oct = domingo
  });

  it("un día 1 en fin de semana (cobrado el viernes anterior) no se toma por paga extra ni por retraso", () => {
    const cobros = [cobro("2026-06-01"), cobro("2026-07-01"), cobro("2026-07-31")];
    expect(nextPayday(cobros, "2026-08-05")).toEqual({
      on: "2026-08-31",
      rule: "DAY",
      estimated: true,
      late: false,
    });
  });

  it("un solo cobro: regla DAY", () => {
    expect(nextPayday([cobro("2026-10-14")], "2026-10-20")).toMatchObject({
      on: "2026-11-13", // 14 nov es sábado
      rule: "DAY",
    });
  });

  it("un día que no existe el mes siguiente se recorta (31 → 30)", () => {
    expect(nextPayday([cobro("2026-10-31")], "2026-11-01")).toMatchObject({ on: "2026-11-30" });
  });

  it("sin cobros, o solo futuros, no hay nómina", () => {
    expect(nextPayday([], BILLS_TODAY)).toBeNull();
    expect(nextPayday([cobro("2026-12-01")], BILLS_TODAY)).toBeNull();
  });

  it("si la fecha ya pasó sin cobro, sigue usándose y se marca retrasada", () => {
    expect(nextPayday([cobro("2026-08-14")], BILLS_TODAY)).toEqual({
      on: "2026-09-14",
      rule: "DAY",
      estimated: true,
      late: true,
    });
    expect(nextPayday([cobro("2026-08-14")], "2026-09-14")?.late).toBe(false);
  });
});

describe("freeUntilPayday (H8)", () => {
  const items = [
    { dueOn: "2026-11-20", cents: 3990, kind: "BILL" as const },
    { dueOn: "2026-11-26", cents: 6000, kind: "BILL" as const },
    { dueOn: "2026-12-02", cents: 70000, kind: "LOAN" as const },
    { dueOn: "2026-12-03", cents: 20000, kind: "OWN_TRANSFER" as const },
    { dueOn: "2026-12-05", cents: 99999, kind: "BILL" as const },
  ];

  it("saldo menos recibos, cuotas y a tus cuentas hasta la nómina; lo de después no cuenta", () => {
    expect(freeUntilPayday(250000, items, "2026-12-04", "2026-11-19")).toEqual({
      balanceCents: 250000,
      billsCents: 9990,
      loansCents: 70000,
      ownCents: 20000,
      freeCents: 150010,
      count: 4,
      counts: { bills: 2, loans: 1, own: 1 },
      until: "2026-12-04",
    });
  });

  it("el día de la nómina entra; negativo cuando falta dinero", () => {
    const out = freeUntilPayday(50000, items, "2026-12-05", "2026-11-19");
    expect(out.count).toBe(5);
    expect(out.freeCents).toBe(50000 - 9990 - 99999 - 70000 - 20000);
    expect(out.freeCents).toBeLessThan(0);
  });

  it("sin nada pendiente, todo el saldo es libre", () => {
    expect(freeUntilPayday(12345, [], "2026-12-04", "2026-11-19")).toMatchObject({
      freeCents: 12345,
      count: 0,
    });
    expect(freeUntilPayday(12345, items, "2026-11-01", "2026-10-20")).toMatchObject({
      freeCents: 12345,
      count: 0,
    });
  });

  it("con la nómina retrasada cuenta lo que vence hasta hoy, y sigue diciendo la fecha esperada (022)", () => {
    const out = freeUntilPayday(250000, items, "2026-11-27", "2026-12-02");
    expect(out).toMatchObject({ loansCents: 70000, billsCents: 9990, ownCents: 0, count: 3 });
    expect(out.until).toBe("2026-11-27");
  });
});

describe("monthlyEquivalent (014)", () => {
  it("reparte el importe entre los meses del periodo, al céntimo y las mitades hacia arriba", () => {
    expect(monthlyEquivalent(999, "MONTHLY")).toBe(999);
    expect(monthlyEquivalent(1200, "ANNUAL")).toBe(100);
    expect(monthlyEquivalent(1000, "QUARTERLY")).toBe(333);
    expect(monthlyEquivalent(5, "BIMONTHLY")).toBe(3);
    expect(monthlyEquivalent(1000, "SEMIANNUAL")).toBe(167);
  });
});
