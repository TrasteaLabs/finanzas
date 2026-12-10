import { describe, expect, it } from "vitest";
import {
  AdjustmentPreview,
  AdjustmentRequest,
  ContributionRule,
  FundPosition,
  FundPrice,
  FundResponse,
  NavE4,
  NavSourceId,
  PauseContributionRule,
  PlannedBuy,
  PutContributionRule,
  ShareUnits,
} from "./fund";

describe("fund: tipos del fondo", () => {
  it("ShareUnits: entero no negativo", () => {
    expect(ShareUnits.parse(0)).toBe(0);
    expect(ShareUnits.parse(69_513_000)).toBe(69_513_000);
    expect(ShareUnits.safeParse(-1).success).toBe(false);
    expect(ShareUnits.safeParse(1.5).success).toBe(false);
  });

  it("NavE4: entero positivo", () => {
    expect(NavE4.parse(143_854)).toBe(143_854);
    expect(NavE4.safeParse(0).success).toBe(false);
    expect(NavE4.safeParse(14.3854).success).toBe(false);
  });

  it("NavSourceId: Yahoo, FT o manual", () => {
    expect(NavSourceId.options).toEqual(["YAHOO", "FT", "MANUAL"]);
    expect(NavSourceId.safeParse("BING").success).toBe(false);
  });

  it("FundPrice: fecha ISO, precio entero y fuente", () => {
    const ok = { date: "2026-11-10", navE4: 143_854, source: "YAHOO" };
    expect(FundPrice.parse(ok)).toEqual(ok);
    expect(FundPrice.safeParse({ ...ok, date: "10/11/2026" }).success).toBe(false);
    expect(FundPrice.safeParse({ ...ok, navE4: 14.38 }).success).toBe(false);
    expect(FundPrice.safeParse({ ...ok, source: "X" }).success).toBe(false);
  });
});

describe("fund: aportación programada y posición", () => {
  it("PutContributionRule: importe positivo y día 1-7, sin campos de más", () => {
    expect(PutContributionRule.parse({ amountCents: 5_000, weekday: 1 })).toEqual({
      amountCents: 5_000,
      weekday: 1,
    });
    expect(PutContributionRule.safeParse({ amountCents: 0, weekday: 1 }).success).toBe(false);
    expect(PutContributionRule.safeParse({ amountCents: 50.5, weekday: 1 }).success).toBe(false);
    expect(PutContributionRule.safeParse({ amountCents: 5_000, weekday: 8 }).success).toBe(false);
    expect(PutContributionRule.safeParse({ amountCents: 5_000, weekday: 0 }).success).toBe(false);
    expect(PutContributionRule.safeParse({ amountCents: 5_000, weekday: 1, x: 1 }).success).toBe(
      false,
    );
  });

  it("PauseContributionRule y AdjustmentRequest", () => {
    expect(PauseContributionRule.parse({ paused: true })).toEqual({ paused: true });
    expect(PauseContributionRule.safeParse({}).success).toBe(false);
    const ok = { asOf: "2026-11-10", unitsE6: 69_513_000 };
    expect(AdjustmentRequest.parse(ok)).toEqual({ ...ok, confirm: false });
    expect(AdjustmentRequest.parse({ ...ok, confirm: true }).confirm).toBe(true);
    expect(AdjustmentRequest.safeParse({ ...ok, unitsE6: -1 }).success).toBe(false);
    expect(AdjustmentRequest.safeParse({ ...ok, asOf: "ayer" }).success).toBe(false);
  });

  it("AdjustmentRequest admite lo invertido, opcional y nunca negativo (H4b)", () => {
    const ok = { asOf: "2026-11-10", unitsE6: 69_513_000 };
    expect(AdjustmentRequest.parse({ ...ok, investedCents: 123_456 }).investedCents).toBe(123_456);
    expect(AdjustmentRequest.parse({ ...ok, investedCents: 0 }).investedCents).toBe(0);
    expect(AdjustmentRequest.safeParse({ ...ok, investedCents: -1 }).success).toBe(false);
    expect(AdjustmentRequest.safeParse({ ...ok, investedCents: 1.5 }).success).toBe(false);
  });

  it("AdjustmentPreview con la diferencia de lo invertido", () => {
    const preview = {
      asOf: "2026-11-10",
      computedUnitsE6: 10,
      unitsE6: 4,
      diffUnitsE6: -6,
      computedContributedCents: 100_000,
      investedCents: 130_000,
      diffInvestedCents: 30_000,
    };
    expect(AdjustmentPreview.parse(preview)).toEqual(preview);
  });

  it("AdjustmentPreview admite diferencias negativas", () => {
    const preview = { asOf: "2026-11-10", computedUnitsE6: 10, unitsE6: 4, diffUnitsE6: -6 };
    expect(AdjustmentPreview.parse(preview)).toEqual(preview);
  });

  it("PlannedBuy, ContributionRule y FundResponse validan una respuesta completa", () => {
    const rule = {
      id: "r1",
      amountCents: 5_000,
      weekday: 1,
      validFrom: "2026-11-02",
      paused: false,
    };
    expect(ContributionRule.parse(rule)).toEqual(rule);
    const planned = {
      id: "p1",
      dueDate: "2026-11-09",
      amountCents: 5_000,
      status: "PLANNED",
      unitsE6: null,
    };
    expect(PlannedBuy.parse(planned)).toEqual(planned);
    expect(PlannedBuy.safeParse({ ...planned, status: "X" }).success).toBe(false);
    const position = {
      fundId: "f",
      isin: "IE00BYX5NX33",
      name: "Fondo",
      unitsE6: 0,
      plannedUnitsE6: 0,
      contributedCents: 0,
      plannedCents: 0,
      price: null,
      valueCents: null,
      gainCents: null,
      gainBasisPoints: null,
      pendingPriceCount: 0,
      lastStatementDate: null,
    };
    expect(FundPosition.parse(position)).toEqual(position);
    expect(FundPosition.safeParse({ ...position, pendingPriceCount: -1 }).success).toBe(false);
    expect(FundResponse.parse({ position, rule: null, planned: [] }).rule).toBeNull();
  });
});
