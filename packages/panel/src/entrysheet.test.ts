import { describe, expect, it } from "vitest";
import {
  BILL_PERIOD_OPTIONS,
  categorySavedText,
  ENTRY_TEXTS,
  type EntrySheetData,
  entriesCount,
  entryReason,
  entrySheetOffers,
  MANUAL_TRANSFER_NOTE,
  merchantScopeNote,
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

describe("entrySheetOffers", () => {
  it("un gasto con regla: categoría, regla, devoluciones (solo la pista), traspaso y recibo", () => {
    expect(entrySheetOffers(entry())).toEqual({
      category: true,
      rule: true,
      refunds: true,
      findRefund: false,
      refundHint: true,
      markTransfer: true,
      unmarkTransfer: false,
      bill: true,
    });
  });

  it("un gasto ya con devolución no repite la pista", () => {
    expect(entrySheetOffers(entry({ reimbursements: [{}] })).refundHint).toBe(false);
  });

  it("un ingreso busca su gasto y no se convierte en recibo", () => {
    const o = entrySheetOffers(entry({ type: "DEPOSIT", amountCents: 3000 }));
    expect(o.findRefund).toBe(true);
    expect(o.refundHint).toBe(false);
    expect(o.bill).toBe(false);
  });

  it("sin regla (a mano, IA o regla sin id) no hay bloque de la regla", () => {
    expect(entrySheetOffers(entry({ categorySource: "MANUAL" })).rule).toBe(false);
    expect(entrySheetOffers(entry({ categorySource: "AI" })).rule).toBe(false);
    expect(entrySheetOffers(entry({ ruleId: null })).rule).toBe(false);
  });

  it("un traspaso marcado a mano se desmarca; el de un préstamo, un fondo o un par, no", () => {
    const manual = entrySheetOffers(
      entry({ type: "TRANSFER", explanation: MANUAL_TRANSFER_NOTE, categoryId: null }),
    );
    expect(manual).toEqual({
      category: false,
      rule: false,
      refunds: false,
      findRefund: false,
      refundHint: false,
      markTransfer: false,
      unmarkTransfer: true,
      bill: false,
    });
    for (const explanation of [undefined, "Cuota del préstamo", "Aportación al fondo", ""]) {
      expect(entrySheetOffers(entry({ type: "TRANSFER", explanation })).unmarkTransfer).toBe(false);
    }
  });

  it("cero céntimos no es ni ingreso ni gasto para recibo", () => {
    const o = entrySheetOffers(entry({ amountCents: 0 }));
    expect(o.findRefund).toBe(false);
    expect(o.bill).toBe(false);
  });
});

describe("textos de la hoja", () => {
  it("por qué tiene la categoría", () => {
    expect(entryReason(entry({ type: "TRANSFER" }))).toMatch(/traspaso/);
    expect(entryReason(entry({ categoryId: null }))).toBe("Aún no tiene categoría.");
    expect(entryReason(entry())).toBe("La puso una regla del comercio.");
    expect(entryReason(entry({ categorySource: "AI" }))).toBe("La propuso la IA y la aceptaste.");
    expect(entryReason(entry({ categorySource: "MANUAL" }))).toBe("La pusiste a mano.");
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
