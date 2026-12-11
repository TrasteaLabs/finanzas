import { describe, expect, it } from "vitest";
import {
  BILL_PERIOD_OPTIONS,
  CONFIRMED_PAIR_NOTE,
  categorySavedText,
  ENTRY_TEXTS,
  type EntrySheetData,
  type EntrySheetOffers,
  entriesCount,
  entryReason,
  entrySheetOffers,
  MANUAL_TRANSFER_NOTE,
  merchantScopeNote,
  pairLine,
  refundLine,
  ruleLine,
  SHARE_LABEL,
} from "./index";

const entry = (over: Partial<EntrySheetData> = {}): EntrySheetData => ({
  type: "WITHDRAWAL",
  amountCents: -1299,
  categoryId: "ocio",
  categorySource: "RULE",
  ruleId: "r1",
  reimbursements: [],
  ...over,
});

/**
 * Tabla de casos de atar (encargo 020). Repaso de los caminos que había antes de unificarlos:
 *
 * | Camino                         | Categoría                               | Se deshace                  | Varios          |
 * |--------------------------------|-----------------------------------------|-----------------------------|-----------------|
 * | Devolución (ingreso → gasto)   | el ingreso toma la del gasto y la sigue | «Desatar», desde los dos    | sí, varios ingresos a un gasto |
 * | Traspaso propuesto             | las dos patas se quedan sin ella        | desde 020, «No es un traspaso» (las dos) | 1 a 1  |
 * | Traspaso a mano con su pareja  | las dos patas se quedan sin ella        | «No es un traspaso» (las dos) | 1 a 1         |
 * | Traspaso a mano, solo uno      | esa pata se queda sin ella              | «No es un traspaso»         | —               |
 * | Pendiente de decidir           | no se toca hasta decidirlo              | se decide en la propia hoja | —               |
 *
 * Diferencias que había y se igualan: desatar devolvía el ingreso a la cola pero desmarcar un
 * traspaso lo dejaba revisado sin categoría (ahora los dos vuelven a la cola si ninguna regla lo
 * categoriza); el traspaso a mano solo tocaba una pata; un par confirmado no se podía deshacer; y
 * en un traspaso propuesto la hoja callaba los botones sin decir por qué.
 */
const CASES: Array<[string, Partial<EntrySheetData>, Partial<EntrySheetOffers>]> = [
  [
    "gasto con regla",
    {},
    {
      category: true,
      changeCategory: true,
      rule: true,
      link: true,
      refunds: false,
      findRefund: false,
      refundHint: true,
      markTransfer: true,
      unmarkTransfer: false,
      pendingTransfer: false,
      exclude: true,
      include: false,
      bill: true,
    },
  ],
  [
    "gasto con devoluciones atadas",
    { reimbursements: [{}] },
    { refunds: true, refundHint: false, markTransfer: false, exclude: false, changeCategory: true },
  ],
  [
    "ingreso sin atar",
    { type: "DEPOSIT", amountCents: 3000, categoryId: null, categorySource: null, ruleId: null },
    {
      changeCategory: true,
      findRefund: true,
      refundHint: false,
      markTransfer: true,
      exclude: true,
      bill: false,
    },
  ],
  [
    "ingreso atado (hereda la categoría)",
    { type: "DEPOSIT", amountCents: 3000, reimbursements: [{}], categoryFromEntryId: "g" },
    {
      category: true,
      changeCategory: false,
      rule: false,
      refunds: true,
      findRefund: true,
      markTransfer: false,
      exclude: false,
    },
  ],
  [
    "ingreso atado solo en parte (no hereda: lo que sobra lleva la suya)",
    { type: "DEPOSIT", amountCents: 5000, reimbursements: [{}] },
    { category: true, changeCategory: true, refunds: true, markTransfer: false, exclude: false },
  ],
  [
    "en un traspaso propuesto",
    { pendingTransfer: { id: "tc" } },
    {
      category: false,
      changeCategory: false,
      rule: false,
      link: false,
      findRefund: false,
      refundHint: false,
      markTransfer: false,
      pendingTransfer: true,
      exclude: false,
      bill: true,
    },
  ],
  [
    "fuera del análisis",
    { excludedFromAnalysis: true },
    {
      category: true,
      changeCategory: true,
      link: false,
      findRefund: false,
      refundHint: false,
      markTransfer: false,
      exclude: false,
      include: true,
    },
  ],
  [
    "traspaso marcado a mano",
    { type: "TRANSFER", explanation: MANUAL_TRANSFER_NOTE, categoryId: null },
    {
      category: false,
      changeCategory: false,
      rule: false,
      link: false,
      refunds: false,
      findRefund: false,
      refundHint: false,
      markTransfer: false,
      unmarkTransfer: true,
      pendingTransfer: false,
      exclude: false,
      include: false,
      bill: false,
    },
  ],
  [
    "par confirmado desde Revisión",
    { type: "TRANSFER", explanation: CONFIRMED_PAIR_NOTE, categoryId: null },
    { unmarkTransfer: true, exclude: false },
  ],
  [
    "cero céntimos",
    { amountCents: 0 },
    { findRefund: false, bill: false, markTransfer: false, exclude: false },
  ],
];

describe("entrySheetOffers: tabla de casos", () => {
  it.each(CASES)("%s", (_name, over, expected) => {
    expect(entrySheetOffers(entry(over))).toMatchObject(expected);
  });

  it("el gasto con regla lo trae todo y nada más", () => {
    expect(Object.keys(entrySheetOffers(entry())).sort()).toEqual(
      Object.keys(CASES[0]?.[2] ?? {}).sort(),
    );
  });

  it("solo se deshacen los traspasos a mano o confirmados a mano", () => {
    for (const explanation of [undefined, "Cuota del préstamo", "Aportación al fondo", ""]) {
      expect(entrySheetOffers(entry({ type: "TRANSFER", explanation })).unmarkTransfer).toBe(false);
    }
  });

  it("sin regla (a mano, IA o regla sin id) no hay bloque de la regla", () => {
    expect(entrySheetOffers(entry({ categorySource: "MANUAL" })).rule).toBe(false);
    expect(entrySheetOffers(entry({ categorySource: "AI" })).rule).toBe(false);
    expect(entrySheetOffers(entry({ ruleId: null })).rule).toBe(false);
  });

  it("pendingTransfer: null cuenta como sin propuesta", () => {
    expect(entrySheetOffers(entry({ pendingTransfer: null })).pendingTransfer).toBe(false);
  });
});

describe("textos de la hoja", () => {
  it("por qué tiene la categoría", () => {
    expect(entryReason(entry({ type: "TRANSFER" }))).toMatch(/traspaso/);
    expect(entryReason(entry({ categoryId: null }))).toBe("Aún no tiene categoría.");
    expect(entryReason(entry())).toBe("La puso una regla del comercio.");
    expect(entryReason(entry({ categorySource: "AI" }))).toBe("La propuso la IA y la aceptaste.");
    expect(entryReason(entry({ categorySource: "MANUAL" }))).toBe("La pusiste a mano.");
    expect(entryReason(entry({ categoryFromEntryId: "g" }))).toMatch(/gasto al que está atado/);
  });

  it("la otra pata de un traspaso y la propuesta pendiente", () => {
    const line = pairLine({
      description: "A AHORRO",
      effectiveDate: "2026-12-03",
      amountCents: -18000,
    });
    expect(line).toMatch(/^«A AHORRO» · 03\/12\/2026 · 180,00/);
    expect(ENTRY_TEXTS.pending(line)).toMatch(/^Parece un traspaso/);
    expect(ENTRY_TEXTS.pairWith(line)).toMatch(/^Traspaso con «A AHORRO»/);
  });

  it("recuentos y alcance del comercio", () => {
    expect(entriesCount(1)).toBe("1 movimiento");
    expect(entriesCount(5)).toBe("5 movimientos");
    expect(merchantScopeNote(0, 3)).toBe("no hay más; y los que lleguen irán aquí");
    expect(merchantScopeNote(4, 1)).toBe("4 más; 1 puestos a mano no se tocan");
    expect(merchantScopeNote(4, 0)).toBe("4 más");
  });

  it("lo que dice tras guardar", () => {
    expect(categorySavedText("ONE", "Ocio", 9, "X")).toBe(
      "Ahora es «Ocio». Solo este: la regla no cambia.",
    );
    expect(categorySavedText("MERCHANT", "Ocio", 4, "STREAMING")).toBe(
      "«Ocio» para este y 4 más de STREAMING.",
    );
    expect(categorySavedText("MERCHANT", "Ocio", 0, null)).toBe(
      "«Ocio» para este y 0 más de este comercio.",
    );
  });

  it("la regla y las devoluciones", () => {
    expect(ruleLine("STREAMING", "Suscripciones", 5)).toBe(
      "«STREAMING» → Suscripciones · la usan 5 movimientos.",
    );
    expect(ruleLine("X", null, 1)).toBe("«X» → — · la usan 1 movimiento.");
    const other = { description: "CENA", effectiveDate: "2026-11-03" };
    expect(refundLine(false, other, 3000)).toMatch(/^Devuelto por «CENA» · 03\/11\/2026 · 30,00/);
    expect(refundLine(true, other, 3000)).toMatch(/^Parte de «CENA»/);
  });

  it("frases con datos", () => {
    expect(ENTRY_TEXTS.allOf("BAR")).toBe("Todos los de BAR");
    expect(ENTRY_TEXTS.editRuleNote(1)).toMatch(/^Cambiará los 1 movimiento/);
    expect(ENTRY_TEXTS.removeRuleNote(2)).toMatch(/^Los 2 movimientos conservan/);
    expect(ENTRY_TEXTS.ruleChanged("Ocio", 3)).toBe("La regla va ahora a «Ocio»: 3 cambiados.");
    expect(ENTRY_TEXTS.linked("CENA")).toMatch(/«CENA»/);
    expect(ENTRY_TEXTS.billDone("Gimnasio")).toBe("«Gimnasio» ya es un recibo.");
    expect(ENTRY_TEXTS.refunded(1500)).toMatch(/^le devolvieron 15,00/);
    expect(SHARE_LABEL.HALF).toBe("la mitad");
    expect(BILL_PERIOD_OPTIONS.map(([v]) => v)).toEqual([
      "MONTHLY",
      "BIMONTHLY",
      "QUARTERLY",
      "SEMIANNUAL",
      "ANNUAL",
    ]);
  });
});
