import { describe, expect, it } from "vitest";
import { formatEuros } from "./format";
import {
  compareClose,
  compareNet,
  type FundData,
  fundView,
  homeShareText,
  myDebt,
  NO_PREVIOUS,
  valueChange,
} from "./patrimonio";
import { subTengo } from "./vivienda";

const e = formatEuros;

describe("la comparación con el cierre", () => {
  it("más, menos, igual, sin dato y sin historia", () => {
    expect(compareClose(30_000, 10_000, "2026-10-31")).toBe(`${e(20_000)} más que el 31 oct`);
    expect(compareClose(10_000, 30_000, "2026-10-31")).toBe(`${e(20_000)} menos que el 31 oct`);
    expect(compareClose(10_000, 10_049, "2026-10-31")).toBe("igual que el 31 oct");
    expect(compareClose(10_000, null, "2026-10-31")).toBe(NO_PREVIOUS);
    expect(compareClose(10_000, null, null)).toBeNull();
  });

  it("un valor a mano se compara con el anterior de su historial, que es el segundo", () => {
    const history = [
      { valueCents: 30_000, asOf: "2026-10-01" },
      { valueCents: 10_000, asOf: "2025-03-14" },
      { valueCents: 90_000, asOf: "2024-01-01" },
    ];
    expect(valueChange({ valueCents: 30_000, history })).toBe(
      `${e(20_000)} más que el 14 mar 2025`,
    );
    expect(valueChange({ valueCents: 30_000, history: history.slice(0, 1) })).toBeNull();
    expect(valueChange({ valueCents: null, history })).toBeNull();
  });

  it("el neto usa su fecha; un servidor de antes no la manda y vale la de siempre", () => {
    const net = (over: object) => ({ netCents: 200, previousNetCents: 200, ...over });
    expect(compareNet(net({ previousNetDate: "2026-09-30" }), "2026-10-31")).toBe(
      "igual que el 30 sep",
    );
    expect(compareNet(net({}), "2026-10-31")).toBe("igual que el 31 oct");
    expect(compareNet(net({ previousNetCents: null }), "2026-10-31")).toBeNull();
  });
});

describe("lo tuyo", () => {
  it("de un préstamo a medias, tu parte y de cuánto en total", () => {
    const loan = { pendingCents: 10_000, myPendingCents: 5_000, sharePct: 50 };
    expect(myDebt(loan)).toEqual({ cents: 5_000, of: `de ${e(10_000)} en total` });
    expect(myDebt({ ...loan, myPendingCents: 10_000, sharePct: 100 })).toEqual({
      cents: 10_000,
      of: null,
    });
    expect(myDebt({ ...loan, myPendingCents: null })?.cents).toBe(10_000);
    expect(myDebt({ ...loan, pendingCents: null })).toBeNull();
  });

  it("la vivienda a medias lo dice en su fila; entera o de un servidor de antes, no", () => {
    expect(homeShareText({ sharePct: 100, fullValueCents: 100 })).toBeNull();
    expect(homeShareText({})).toBeNull();
    expect(homeShareText({ sharePct: 50, fullValueCents: null })).toBeNull();
    const home = { kind: "HOME", asOf: "2026-03-14", stale: false, note: null, valueCents: 5_000 };
    expect(subTengo({ ...home, sharePct: 50, fullValueCents: 10_000 })).toBe(
      `tu 50\u202f% de ${e(10_000)} · valor del 14 mar`,
    );
  });
});

describe("el fondo", () => {
  const fund = (over: Partial<FundData> = {}): FundData => ({
    contributedCents: 90_000,
    plannedCents: 10_000,
    gainCents: 8_100,
    gainBasisPoints: 810,
    price: { date: "2026-11-05" },
    ...over,
  });

  it("vale = has puesto + ganas", () => {
    expect(fundView(fund())).toEqual({
      worthCents: 108_100,
      put: `has puesto ${e(100_000)}`,
      gain: `ganas ${e(8_100)} (+8,1\u202f%)`,
      price: "precio del 5 nov",
    });
  });

  it("pierde, se queda igual y sin precio", () => {
    expect(fundView(fund({ gainCents: -8_100, gainBasisPoints: null })).gain).toBe(
      `pierdes ${e(8_100)}`,
    );
    expect(fundView(fund({ gainCents: 0, gainBasisPoints: 0 })).gain).toMatch(
      /^ni ganas ni pierdes/,
    );
    expect(fundView(fund({ gainCents: null, gainBasisPoints: null, price: null }))).toEqual({
      worthCents: 100_000,
      put: `has puesto ${e(100_000)}`,
      gain: null,
      price: "aún no hay precio del fondo",
    });
  });

  it("su fila de Patrimonio dice lo mismo", () => {
    expect(
      subTengo({
        kind: "FUND",
        valueCents: 108_100,
        asOf: "2026-11-05",
        stale: false,
        note: null,
        fund: fund(),
      }),
    ).toBe(`has puesto ${e(100_000)} · ganas ${e(8_100)} (+8,1\u202f%) · precio del 5 nov`);
  });
});
