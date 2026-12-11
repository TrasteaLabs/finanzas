/** Las pestañas de Recibos (encargo 014). Datos inventados. */
import { describe, expect, it } from "vitest";
import { type BillTabInput, billTabFromParam, billTabs, inBillTab } from "./billtabs";
import { formatEuros } from "./format";

const row = (over: Partial<BillTabInput>): BillTabInput => ({
  kind: "BILL",
  period: "MONTHLY",
  status: "PENDING",
  expectedCents: 1000,
  subscription: false,
  categoryId: null,
  ...over,
});
const topOf = (id: string) => ({ luz: "casa", casa: "casa", "prestamo-h": "prestamos" })[id] ?? id;

describe("las pestañas de Recibos", () => {
  it("reparte por suscripción, casa (con sus detalles) y préstamos; los traspasos solo en Todo", () => {
    const sub = row({ subscription: true, categoryId: "suscripciones" });
    const luz = row({ categoryId: "luz" });
    const cuota = row({ kind: "LOAN", categoryId: null });
    const otra = row({ categoryId: "prestamo-h" });
    const traspaso = row({ kind: "OWN_TRANSFER", categoryId: "casa" });
    const casaCuota = row({ kind: "LOAN", categoryId: "casa" });
    expect(inBillTab(sub, "SUBSCRIPTIONS", topOf)).toBe(true);
    expect(inBillTab(luz, "HOME", topOf)).toBe(true);
    expect(inBillTab(luz, "SUBSCRIPTIONS", topOf)).toBe(false);
    expect(inBillTab(cuota, "LOANS", topOf)).toBe(true);
    expect(inBillTab(otra, "LOANS", topOf)).toBe(true);
    expect(inBillTab(casaCuota, "HOME", topOf)).toBe(false);
    expect(inBillTab(traspaso, "HOME", topOf)).toBe(false);
    expect(inBillTab(traspaso, "ALL", topOf)).toBe(true);
    expect(inBillTab(row({}), "HOME", topOf)).toBe(false);
  });

  it("cada pestaña dice cuántos y lo que cuesta al mes, sin parados ni traspasos", () => {
    const tabs = billTabs(
      [
        row({ subscription: true, expectedCents: 1200, period: "ANNUAL" }),
        row({ subscription: true, expectedCents: 999 }),
        row({ subscription: true, status: "STOPPED", expectedCents: 5000 }),
        row({ kind: "OWN_TRANSFER", expectedCents: 30000 }),
        row({ kind: "LOAN", expectedCents: 50000 }),
      ],
      topOf,
    );
    expect(tabs.map((t) => [t.tab, t.label, t.count, t.monthlyCents])).toEqual([
      ["ALL", "Todo", 5, 100 + 999 + 50000],
      // El número de Suscripciones no cuenta el parado (2), como la ficha de Inicio.
      ["SUBSCRIPTIONS", "Suscripciones", 2, 1099],
      ["HOME", "Casa", 0, 0],
      ["LOANS", "Préstamos", 1, 50000],
    ]);
    expect(tabs[1]?.monthly).toBe(`${formatEuros(1099)} al mes`);
  });

  it("la pestaña de la URL, y «Todo» si no se reconoce", () => {
    expect(billTabFromParam("suscripciones")).toBe("SUBSCRIPTIONS");
    expect(billTabFromParam("prestamos")).toBe("LOANS");
    expect(billTabFromParam(null)).toBe("ALL");
    expect(billTabFromParam("x")).toBe("ALL");
  });
});
