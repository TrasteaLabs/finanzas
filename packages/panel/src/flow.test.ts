import { afterEach, describe, expect, it } from "vitest";
import { type FlowData, type FlowNodeData, flowNodeLabel, flowSummary } from "./flow";
import { NNBSP } from "./format";
import { MASKED_AMOUNT, setAmountsHidden } from "./privacy";

const n = (s: string) => s.replaceAll(NNBSP, " ");
afterEach(() => setAmountsHidden(false));

const node = (kind: string, label: string, cents: number, pct: number): FlowNodeData => ({
  kind,
  label,
  cents,
  pct,
});
const period = {
  month: "2026-11",
  from: "2026-10-30",
  to: "2026-11-29",
  kind: "PAYDAY",
  late: false,
  expectedOn: null,
  note: null,
} as const;
const flow = (over: Partial<FlowData> = {}): FlowData => ({
  period,
  sources: [node("PAYROLL", "Nómina", 200_000, 100)],
  uses: [
    node("GROUP", "Vivienda", 80_000, 40),
    node("GROUP", "Comida", 40_000, 20),
    node("GROUP", "Ocio", 20_000, 10),
    node("GROUP", "Ropa", 10_000, 5),
    node("LEFT", "Te quedan", 50_000, 25),
  ],
  incomeCents: 200_000,
  empty: false,
  ...over,
});

describe("flowSummary", () => {
  it("con ingresos: lo que entró, lo que más pesa (3) y lo que queda", () => {
    expect(n(flowSummary(flow()))).toBe(
      "En noviembre (30 oct – 29 nov) entraron 2.000,00 €. Lo que más: Vivienda (40 %), Comida (20 %), Ocio (10 %). Quedaron 500,00 €.",
    );
  });

  it("los préstamos, que van al final del diagrama, salen los primeros si son lo que más pesa", () => {
    const f = flow({
      uses: [node("GROUP", "Comida", 10_000, 5), node("LOANS", "Préstamos", 60_000, 30)],
    });
    expect(n(flowSummary(f))).toContain("Lo que más: Préstamos (30 %), Comida (5 %).");
  });

  it("sin «Te quedan» no dice lo que queda", () => {
    const f = flow({ uses: [node("GROUP", "Vivienda", 200_000, 100)] });
    expect(n(flowSummary(f))).toBe(
      "En noviembre (30 oct – 29 nov) entraron 2.000,00 €. Lo que más: Vivienda (100 %).",
    );
  });

  it("sin ingresos y con gasto: no entró nada y salió de los ahorros", () => {
    const f = flow({
      sources: [node("SAVINGS_DRAW", "De tus ahorros", 10_000, 100)],
      uses: [node("GROUP", "Comida", 10_000, 100)],
      incomeCents: 0,
    });
    expect(n(flowSummary(f))).toBe(
      "En noviembre (30 oct – 29 nov) no entró nada. Salieron 100,00 € de tus ahorros. Lo que más: Comida (100 %).",
    );
  });

  it("mes vacío", () => {
    const f = flow({ sources: [], uses: [], incomeCents: 0, empty: true });
    expect(flowSummary(f)).toBe("En noviembre (30 oct – 29 nov) no hay movimientos.");
  });

  it("solo lo que queda (sin grupos): no hay «Lo que más»", () => {
    const f = flow({ uses: [node("LEFT", "Te quedan", 200_000, 100)] });
    expect(n(flowSummary(f))).toBe(
      "En noviembre (30 oct – 29 nov) entraron 2.000,00 €. Quedaron 2.000,00 €.",
    );
  });

  it("modo privado: los importes salen tapados y los porcentajes no", () => {
    setAmountsHidden(true);
    const text = flowSummary(flow());
    expect(text).toContain(MASKED_AMOUNT);
    expect(text).not.toMatch(/\d\.?\d{3},\d\d/);
    expect(text).toContain("(40 %)");
  });
});

describe("flowNodeLabel", () => {
  it("nombre, importe y parte del total", () => {
    expect(n(flowNodeLabel(node("GROUP", "Comida", 12_345, 20)))).toBe(
      "Comida: 123,45 €, 20 % del total",
    );
  });
});
