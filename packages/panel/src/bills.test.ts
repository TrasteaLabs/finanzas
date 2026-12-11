import { afterEach, describe, expect, it } from "vitest";
import {
  amountText,
  BILL_TEXTS,
  type BillRowText,
  billLabel,
  billsOfflineText,
  billsSummary,
  changeText,
  chargesSummary,
  freeBreakdown,
  freeSummary,
  noBillsMonthText,
  statusLine,
} from "./bills";
import { MINUS, NNBSP } from "./format";
import { MASKED_AMOUNT, setAmountsHidden } from "./privacy";

const row = (over: Partial<BillRowText> = {}): BillRowText => ({
  name: "Luz",
  status: "PENDING",
  dueOn: "2026-11-26",
  paidOn: null,
  paidCents: null,
  expectedCents: 6100,
  variable: false,
  daysLate: 0,
  ...over,
});

describe("estados con palabra y fecha", () => {
  it("cada estado dice su palabra", () => {
    expect(Object.values(BILL_TEXTS.status)).toEqual([
      "Pagado",
      "Pendiente",
      "Retrasado",
      "Parado",
      "No toca este mes",
    ]);
  });

  it("pagado, retrasado, pendiente y los que no llevan fecha", () => {
    expect(statusLine(row({ status: "PAID", paidOn: "2026-11-12", paidCents: 5900 }))).toBe(
      "Pagado el 12 nov",
    );
    expect(statusLine(row({ status: "LATE", dueOn: "2026-11-08" }))).toBe(
      "Retrasado desde el 8 nov",
    );
    expect(statusLine(row())).toBe("Pendiente, vence el 26 nov");
    expect(statusLine(row({ status: "STOPPED" }))).toBe("Parado");
    expect(statusLine(row({ status: "PAID", paidOn: null }))).toBe("Pagado");
  });

  it("lo variable es «unos 61 €»; lo fijo, con céntimos", () => {
    expect(amountText(row({ variable: true }))).toBe(`unos 61${NNBSP}€`);
    expect(amountText(row())).toBe(`61,00${NNBSP}€`);
  });

  it("el aria-label lleva nombre, estado e importe (pagado: lo cobrado)", () => {
    expect(billLabel(row())).toBe(`Luz: Pendiente, vence el 26 nov, 61,00${NNBSP}€`);
    expect(billLabel(row({ status: "PAID", paidOn: "2026-11-12", paidCents: 5900 }))).toBe(
      `Luz: Pagado el 12 nov, 59,00${NNBSP}€`,
    );
  });
});

describe("resúmenes en texto (H11)", () => {
  it("la barra de pagado, con su porcentaje; sin nada, 0 %", () => {
    expect(billsSummary(6419, 16879)).toEqual({
      pct: 28,
      label: `Pagado 28 %: 64,19${NNBSP}€ de 232,98${NNBSP}€`,
    });
    expect(billsSummary(0, 0).pct).toBe(0);
  });

  it("la gráfica de cargos: rango y último; fijo; uno solo; ninguno", () => {
    expect(chargesSummary("Luz", [4800, 7900, 6300])).toBe(
      `Últimos 3 cargos de Luz: entre 48,00${NNBSP}€ y 79,00${NNBSP}€; el último, 63,00${NNBSP}€.`,
    );
    expect(chargesSummary("Gimnasio", [3500, 3500])).toBe(
      `Últimos 2 cargos de Gimnasio: 35,00${NNBSP}€ siempre.`,
    );
    expect(chargesSummary("Seguro", [12000])).toContain("El único cargo de Seguro");
    expect(chargesSummary("Nada", [])).toBe("Todavía no hay cargos de Nada.");
  });

  const free = {
    freeCents: 120000,
    billsCents: 7790,
    loansCents: 50000,
    ownCents: 20000,
    balanceCents: 197790,
    count: 3,
    until: "2026-12-04",
  };
  it("libre hasta la nómina, y «te faltan» cuando es negativo (con palabra, no solo rojo)", () => {
    expect(freeSummary(free)).toBe(`Libre hasta la nómina del 4 dic: 1.200,00${NNBSP}€`);
    expect(freeSummary({ ...free, freeCents: -21430 })).toBe(
      `Te faltan 214,30${NNBSP}€ hasta la nómina del 4 dic`,
    );
  });

  it("el desglose omite lo que vale cero", () => {
    expect(freeBreakdown(free)).toBe(
      `saldo de hoy 1.977,90${NNBSP}€ ${MINUS} recibos 77,90${NNBSP}€ ${MINUS} cuotas 500,00${NNBSP}€ ${MINUS} a tus cuentas 200,00${NNBSP}€ = 1.200,00${NNBSP}€`,
    );
    expect(freeBreakdown({ ...free, loansCents: 0, ownCents: 0, billsCents: 0 })).toBe(
      `saldo de hoy 1.977,90${NNBSP}€ = 1.200,00${NNBSP}€`,
    );
  });
});

describe("cambios de importe", () => {
  it("sube y baja con su porcentaje", () => {
    expect(changeText({ on: "2026-10-26", fromCents: 3990, toCents: 4290, direction: "UP" })).toBe(
      `Sube: de 39,90${NNBSP}€ a 42,90${NNBSP}€ desde el 26 oct (+7,5${NNBSP}%)`,
    );
    expect(
      changeText({ on: "2026-10-26", fromCents: 4290, toCents: 3990, direction: "DOWN" }),
    ).toContain("Baja: de 42,90");
  });
});

describe("modo privado (010)", () => {
  afterEach(() => setAmountsHidden(false));

  it("las etiquetas dicen «importe oculto» y nunca llevan la máscara", () => {
    setAmountsHidden(true);
    expect(billLabel(row())).toBe("Luz: Pendiente, vence el 26 nov, importe oculto");
    expect(billsSummary(6419, 16879).label).toBe("Pagado 28 %: importe oculto de importe oculto");
    expect(amountText(row({ variable: true }))).toBe(`unos ${MASKED_AMOUNT}`);
  });
});

describe("sin conexión (011, H10)", () => {
  it("sin datos previos: la frase de la web, sin hora", () => {
    expect(billsOfflineText(null)).toBe(
      "El servidor de casa no contesta. Reintenta cuando vuelva; no he cambiado nada.",
    );
  });

  it("con datos previos: dice de qué hora son", () => {
    expect(billsOfflineText("09:41")).toBe(
      "El servidor de casa no contesta. Te enseño los recibos de las 09:41.",
    );
    expect(BILL_TEXTS.offline).toBe("El servidor de casa no contesta.");
  });
});

describe("el mes sin recibos", () => {
  it("con cuotas de préstamo no dice que no hay recibos", () => {
    expect(noBillsMonthText(0)).toBe(BILL_TEXTS.noBillsMonth);
    expect(noBillsMonthText(2)).toBe(BILL_TEXTS.onlyLoansMonth);
    expect(noBillsMonthText(2)).not.toMatch(/Todavía no tienes recibos/);
  });
});
