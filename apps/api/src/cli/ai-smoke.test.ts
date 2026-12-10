/** `pnpm run ai:smoke` con el proveedor falso: ninguna llamada real (encargo 001, P1). */
import { AiUnavailableError } from "@finanzas/ai";
import { FakeProvider, type FakeStep } from "@finanzas/ai/fake";
import { describe, expect, it } from "vitest";
import { defaultCategoryOptions, main } from "./ai-smoke";

function run(args: string[], step: FakeStep | null = null) {
  const out: string[] = [];
  const err: string[] = [];
  const provider = step === null ? null : new FakeProvider(() => step);
  const code = main(args, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => "2026-11-07T10:00:00.000Z",
    env: {},
    provider,
  });
  return { code, out, err, provider };
}

const ok: FakeStep = {
  answer: { categoryId: "transporte", confidence: 0.93, explanation: "Un taller → Transporte" },
  searches: ["TALLERES INVENTADOS SL"],
  usage: { inputTokens: 1000, outputTokens: 100, searchRequests: 1 },
};

describe("ai:smoke", () => {
  it("una llamada: enseña categoría, confianza, decisión, búsquedas y coste", async () => {
    const r = run(["TALLERES INVENTADOS SL"], ok);
    expect(await r.code).toBe(0);
    expect(r.provider?.calls).toHaveLength(1);
    expect(r.provider?.calls[0]?.movement).toEqual({
      description: "TALLERES INVENTADOS",
      amountCents: 2500,
      direction: "EXPENSE",
    });
    expect(r.out).toEqual(
      expect.arrayContaining([
        "Búsquedas: TALLERES INVENTADOS SL",
        "Categoría: transporte",
        "Confianza: 0.93",
        "Decisión: se categorizaría sola (≥ 0,90)",
        "Explicación: Un taller → Transporte",
        "Coste estimado: 0,0000 €",
      ]),
    );
  });

  it("dudosa → iría a la cola; importe positivo → ingreso", async () => {
    const r = run(["DEVOLUCION INVENTADA", "1500"], {
      answer: { categoryId: null, confidence: 0.4, explanation: "No sé." },
    });
    expect(await r.code).toBe(0);
    expect(r.provider?.calls[0]?.movement.direction).toBe("INCOME");
    expect(r.out).toEqual(
      expect.arrayContaining([
        "Categoría: ninguna",
        "Decisión: iría a la cola de revisión",
        "Búsquedas: ninguna",
      ]),
    );
  });

  it("respuesta no válida o IA caída → 1", async () => {
    const invalid = run(["TALLERES INVENTADOS SL"], {});
    expect(await invalid.code).toBe(1);
    expect(invalid.err[0]).toMatch(/^Respuesta no válida \(MALFORMED\)/);
    const down = run(["TALLERES INVENTADOS SL"], { error: new AiUnavailableError("AUTH") });
    expect(await down.code).toBe(1);
    expect(down.err).toEqual(["La IA no respondió: AUTH"]);
    const other = run(["TALLERES INVENTADOS SL"], { error: new RangeError("x") });
    expect(await other.code).toBe(1);
    expect(other.err).toEqual(["Error inesperado: RangeError"]);
  });

  it("sin IA configurada → 1", async () => {
    const r = run(["TALLERES INVENTADOS SL"]);
    expect(await r.code).toBe(1);
    expect(r.err[0]).toMatch(/ANTHROPIC_API_KEY/);
  });

  it("sin clave en el entorno, el proveedor por defecto tampoco existe", async () => {
    const err: string[] = [];
    const code = await main(["TALLERES INVENTADOS SL"], {
      out: () => {},
      err: (l) => err.push(l),
      now: () => "",
      env: {},
    });
    expect(code).toBe(1);
  });

  it.each([[[]], [["a", "b", "c"]], [["TALLERES", "12,50"]], [["BIZUM A JUAN"]], [["1234 5678"]]])(
    "uso incorrecto o concepto que no se mandaría (%j) → 2",
    async (args) => {
      const r = run(args, ok);
      expect(await r.code).toBe(2);
      expect(r.provider?.calls).toEqual([]);
    },
  );

  it("ofrece las categorías por defecto con su grupo y su línea de qué entra", () => {
    const options = defaultCategoryOptions();
    expect(options.find((c) => c.id === "supermercado")).toMatchObject({
      name: "Supermercado",
      parent: "Comida",
      kind: "EXPENSE",
    });
    expect(options.find((c) => c.id === "nomina")).toMatchObject({
      name: "Nómina",
      kind: "INCOME",
    });
    expect(options.every((c) => (c.description ?? "").length > 0)).toBe(true);
  });
});
