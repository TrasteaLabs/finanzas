/** `pnpm run sentence:smoke` con el proveedor falso: ninguna llamada real (encargo 002, P5). */
import { AiUnavailableError } from "@finanzas/ai";
import { FakeProvider, type FakeSentenceStep } from "@finanzas/ai/fake";
import { formatEuros, monthFacts } from "@finanzas/panel";
import { describe, expect, it } from "vitest";
import { OTHER_GROUP } from "../panel/ai-facts";
import { main, SMOKE_INPUT, SMOKE_PREVIOUS } from "./sentence-smoke";

function run(args: string[], step: FakeSentenceStep | null = null) {
  const out: string[] = [];
  const err: string[] = [];
  const provider = step === null ? null : new FakeProvider(() => ({}), { sentence: () => step });
  const code = main(args, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => "2026-11-10T10:00:00.000Z",
    env: {},
    provider,
  });
  return { code, out, err, provider };
}

const expense = formatEuros(monthFacts(SMOKE_INPUT).expenseCents);
const ok: FakeSentenceStep = {
  text: `Llevas ${expense} gastados este mes.`,
  usage: { inputTokens: 700, outputTokens: 30 },
};

describe("sentence:smoke", () => {
  it("una llamada con los hechos inventados y las frases anteriores; enseña frase, validación y coste", async () => {
    const r = run([], ok);
    expect(await r.code).toBe(0);
    expect(r.provider?.sentenceCalls).toHaveLength(1);
    const sent = r.provider?.sentenceCalls[0];
    expect(sent?.previous).toEqual(SMOKE_PREVIOUS);
    expect(sent?.facts).toMatchObject({ month: "2026-11", day: 20, expenseCents: 101800 });
    expect(r.out).toEqual(
      expect.arrayContaining([
        "Modelo: fake",
        "Consumo: 700 tokens de entrada, 30 de salida",
        "Coste estimado: 0,0000 €",
        `Frase: Llevas ${expense} gastados este mes.`,
        "Validación: PASA (cifras de los hechos y 180 caracteres como máximo)",
      ]),
    );
    expect(r.err).toEqual([]);
  });

  it("lo que se manda lleva «otro grupo» en vez del grupo personal, y nada de datos reales", async () => {
    const r = run([], ok);
    await r.code;
    const shown = r.out[0] ?? "";
    expect(shown).toMatch(/^Proveedor: fake\. Se manda: \{/);
    expect(shown).not.toContain("Viaje");
    expect(shown).toContain(OTHER_GROUP);
    expect(shown).not.toMatch(/[A-Z]{2}\d{2}\s?\d{4}/);
  });

  it("una cifra que no está en los hechos → no pasa, código 1", async () => {
    const r = run([], { text: "Llevas 999 € gastados." });
    expect(await r.code).toBe(1);
    expect(r.err[0]).toBe(
      "Validación: NO PASA (unknown_number). El servidor guardaría la frase de respaldo.",
    );
  });

  it("frase vacía → no pasa", async () => {
    const r = run([], { text: "" });
    expect(await r.code).toBe(1);
    expect(r.err[0]).toContain("NO PASA (empty)");
  });

  it("la IA no responde → código 1 con el código, sin más", async () => {
    const r = run([], { error: new AiUnavailableError("RATE_LIMIT") });
    expect(await r.code).toBe(1);
    expect(r.err).toEqual(["La IA no respondió: RATE_LIMIT"]);
  });

  it("un fallo inesperado → solo el tipo", async () => {
    const r = run([], { error: new RangeError("detalle") });
    expect(await r.code).toBe(1);
    expect(r.err).toEqual(["Error inesperado: RangeError"]);
  });

  it("sin IA configurada → lo dice, sin llamar a nada", async () => {
    const r = run([], null);
    expect(await r.code).toBe(1);
    expect(r.err[0]).toContain("falta ANTHROPIC_API_KEY");
  });

  it("sin proveedor inyectado y sin clave en el entorno, usa createProvider y no hay IA", async () => {
    const err: string[] = [];
    const code = await main([], {
      out: () => {},
      err: (l) => err.push(l),
      now: () => "2026-11-10T10:00:00.000Z",
      env: {},
    });
    expect(code).toBe(1);
    expect(err[0]).toContain("falta ANTHROPIC_API_KEY");
  });

  it("con argumentos → uso incorrecto, sin llamar", async () => {
    const r = run(["algo"], ok);
    expect(await r.code).toBe(2);
    expect(r.err).toEqual(["Uso: pnpm run sentence:smoke (no lleva argumentos)"]);
    expect(r.provider?.sentenceCalls).toHaveLength(0);
  });
});
