import { describe, expect, it } from "vitest";
import { exactTransferCount, REVIEW_TEXTS } from "./revision";

const t = (days: number, from = "a", to = "b") => ({
  businessDaysApart: days,
  outgoing: { accountId: from },
  incoming: { accountId: to },
});

describe("traspasos exactos en Revisión (020)", () => {
  it("cuenta los de como mucho un día hábil entre cuentas distintas", () => {
    expect(exactTransferCount([t(0), t(1), t(2), t(0, "a", "a")])).toBe(2);
    expect(exactTransferCount([])).toBe(0);
  });

  it("dice uno o varios", () => {
    expect(REVIEW_TEXTS.confirmExact(1)).toBe("Confirmar la exacta");
    expect(REVIEW_TEXTS.confirmExact(3)).toBe("Confirmar las 3 exactas");
    expect(REVIEW_TEXTS.confirmedExact(1)).toMatch(/^Confirmada la/);
    expect(REVIEW_TEXTS.confirmedExact(2)).toMatch(/^Confirmadas las 2/);
  });
});
