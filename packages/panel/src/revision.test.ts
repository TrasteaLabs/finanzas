import { describe, expect, it } from "vitest";
import {
  decideCount,
  decideText,
  entriesLabel,
  exactTransferCount,
  REVIEW_TEXTS,
} from "./revision";

const t = (days: number, from = "a", to = "b") => ({
  businessDaysApart: days,
  outgoing: { accountId: from },
  incoming: { accountId: to },
});

describe("«Por decidir» (023)", () => {
  it("dice cuántas cosas son, en singular y en plural", () => {
    expect(decideText(1)).toBe("Tienes 1 cosa por decidir.");
    expect(decideText(4)).toBe("Tienes 4 cosas por decidir.");
    expect(entriesLabel("Movimientos", 4)).toBe("Movimientos, 4 por decidir");
    expect(entriesLabel("Movimientos", 0)).toBe("Movimientos");
  });

  it("el número es el de toda la cola; sin él (respuesta de antes), el de la respuesta", () => {
    expect(decideCount({ total: 5, decisions: 2 })).toBe(5);
    expect(decideCount({ decisions: 2 })).toBe(2);
  });
});

describe("traspasos exactos en «Por decidir» (020)", () => {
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
