import { readFileSync } from "node:fs";
import { parseStatement } from "@finanzas/parsers";
import type { Rule } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import { categorize, normalizeMerchant, ruleFromCorrection } from "./index";

describe("normalizeMerchant", () => {
  it("quita ruido típico de los conceptos bancarios", () => {
    expect(normalizeMerchant("COMPRA TARJ. 4B 1234 MERCADONA S.A. CUENCA 12/01")).toBe("MERCADONA");
    expect(normalizeMerchant("Pago con tarjeta Repsol E.S. 0098")).toBe("REPSOL");
  });

  it("quita acentos", () => {
    expect(normalizeMerchant("Cafetería Lúa")).toBe("CAFETERIA LUA");
  });

  it("014: terminal, forma jurídica, ciudad y país del final; dos variantes quedan iguales", () => {
    const same = [
      "COMPRA TARJ. MERCADONA MALAGA",
      "MERCADONA S.A. SEVILLA 12/01",
      "Mercadona, S.A.",
      "MERCADONA TPV 12",
    ];
    expect(new Set(same.map(normalizeMerchant))).toEqual(new Set(["MERCADONA"]));
    expect(normalizeMerchant("BAR LOS AMIGOS SL PALMA DE MALLORCA")).toBe("BAR LOS AMIGOS");
    expect(normalizeMerchant("AMAZON MKTPLACE LUXEMBOURG LU")).toBe("AMAZON MKTPLACE");
    expect(normalizeMerchant("TIENDA ZARA *123")).toBe("TIENDA ZARA");
    expect(normalizeMerchant("CAFE PEPE Nº12")).toBe("CAFE PEPE");
  });

  it("014: nunca quita la primera palabra ni lo que va en medio", () => {
    expect(normalizeMerchant("MALAGA")).toBe("MALAGA");
    expect(normalizeMerchant("SL")).toBe("SL");
    expect(normalizeMerchant("TIENDA ES")).toBe("TIENDA ES");
    expect(normalizeMerchant("BANCO SANTANDER")).toBe("BANCO SANTANDER");
    expect(normalizeMerchant("HOTEL MADRID CENTRO")).toBe("HOTEL MADRID CENTRO");
    expect(normalizeMerchant("SEVILLA")).toBe("SEVILLA");
    expect(normalizeMerchant("12 34")).toBe("12");
  });
});

let seq = 0;
function rule(match: Partial<Rule["match"]> = {}, extra: Partial<Omit<Rule, "match">> = {}): Rule {
  seq += 1;
  return {
    id: `r${seq}`,
    priority: 0,
    match: { field: "description", operator: "EQUALS", value: "MERCADONA", ...match },
    action: { categoryId: `cat${seq}` },
    origin: "MANUAL",
    createdAt: "2026-01-01T00:00:00Z",
    enabled: true,
    ...extra,
  };
}

const input = {
  accountId: "a1",
  amountCents: -1500,
  description: "Compra tarjeta Mercadona",
  rawText: "Compra con tarjeta en Mercadona Cuenca",
};

describe("categorize", () => {
  it("devuelve null sin reglas o sin coincidencias", () => {
    expect(categorize(input, [])).toBeNull();
    expect(categorize(input, [rule({ value: "LIDL" })])).toBeNull();
  });

  it("aplica los cuatro operadores y cita la regla", () => {
    const eq = rule();
    const m = categorize(input, [eq]);
    expect(m?.explanation).toBe('Regla: el comercio es "MERCADONA"');
    expect(m?.categoryId).toBe(eq.action.categoryId);
    expect(categorize(input, [rule({ operator: "CONTAINS", value: "ercado" })])?.explanation).toBe(
      'Regla: el comercio contiene "ERCADO"',
    );
    expect(categorize(input, [rule({ operator: "STARTS_WITH", value: "merc" })])?.explanation).toBe(
      'Regla: el comercio empieza por "MERC"',
    );
    expect(
      categorize(input, [rule({ operator: "REGEX", value: "^MERCA(DONA)?$" })])?.explanation,
    ).toBe('Regla: el comercio coincide con la expresión "^MERCA(DONA)?$"');
  });

  it("la regex no se pasa a mayúsculas (\\d sigue siendo \\d) y no distingue mayúsculas", () => {
    const r = rule({ operator: "REGEX", value: "tienda \\d+" });
    expect(categorize({ ...input, description: "Tienda 77" }, [r])).not.toBeNull();
    expect(categorize({ ...input, description: "Tienda x" }, [r])).toBeNull();
  });

  it("014: la regex ve la cola de siempre (ciudad incluida); en el texto original, tal cual", () => {
    const city = rule({ operator: "REGEX", value: "MERCADONA SEVILLA$" });
    expect(categorize({ ...input, description: "MERCADONA SEVILLA" }, [city])).not.toBeNull();
    const raw = rule({ field: "rawText", operator: "REGEX", value: "ref \\d+$" });
    expect(categorize({ ...input, rawText: "pago ref 12" }, [raw])).not.toBeNull();
  });

  it("ignora acentos y mayúsculas en texto y en regla", () => {
    expect(
      categorize({ ...input, rawText: "PAGO EN MÁLAGA" }, [
        rule({ field: "rawText", operator: "CONTAINS", value: "málaga" }),
      ])?.explanation,
    ).toBe('Regla: el texto original contiene "MALAGA"');
  });

  it("una regla cuyo valor se normaliza a vacío no casa con nada", () => {
    for (const operator of ["EQUALS", "CONTAINS", "STARTS_WITH"] as const) {
      expect(categorize(input, [rule({ operator, value: "COMPRA" })])).toBeNull();
    }
  });

  it("ignora reglas desactivadas y reglas sin categoría", () => {
    expect(categorize(input, [rule({}, { enabled: false })])).toBeNull();
    expect(categorize(input, [rule({}, { action: { payeeId: "p1" } })])).toBeNull();
  });

  it("respeta cuenta e importe con signo", () => {
    expect(categorize(input, [rule({ accountId: "otra" })])).toBeNull();
    expect(categorize(input, [rule({ accountId: "a1" })])).not.toBeNull();
    const gastos = rule({ amountCents: { minCents: -100000, maxCents: -1 } });
    expect(categorize(input, [gastos])).not.toBeNull();
    expect(categorize({ ...input, amountCents: 1500 }, [gastos])).toBeNull();
    const soloMax = rule({ amountCents: { maxCents: -1500 } });
    expect(categorize(input, [soloMax])).not.toBeNull();
    expect(categorize({ ...input, amountCents: -1499 }, [soloMax])).toBeNull();
    const soloMin = rule({ amountCents: { minCents: -1500 } });
    expect(categorize(input, [soloMin])).not.toBeNull();
    expect(categorize({ ...input, amountCents: -1501 }, [soloMin])).toBeNull();
  });

  it("gana la mayor prioridad", () => {
    const low = rule({}, { priority: 1 });
    const high = rule({ operator: "CONTAINS" }, { priority: 5 });
    expect(categorize(input, [low, high])?.rule.id).toBe(high.id);
    expect(categorize(input, [high, low])?.rule.id).toBe(high.id);
  });

  it("con igual prioridad gana la más específica", () => {
    const plain = rule();
    const withAccount = rule({ accountId: "a1" });
    const both = rule({ accountId: "a1", amountCents: { maxCents: 0 } });
    expect(categorize(input, [plain, withAccount])?.rule.id).toBe(withAccount.id);
    expect(categorize(input, [both, withAccount, plain])?.rule.id).toBe(both.id);
    expect(categorize(input, [plain, both])?.rule.id).toBe(both.id);
  });

  it("después gana la más reciente y por último el id menor", () => {
    const old = rule({}, { createdAt: "2026-01-01T00:00:00Z" });
    const recent = rule({}, { createdAt: "2026-02-01T00:00:00Z" });
    expect(categorize(input, [old, recent])?.rule.id).toBe(recent.id);
    expect(categorize(input, [recent, old])?.rule.id).toBe(recent.id);
    const a = rule({}, { id: "a" });
    const b = rule({}, { id: "b" });
    expect(categorize(input, [b, a])?.rule.id).toBe("a");
    expect(categorize(input, [a, b])?.rule.id).toBe("a");
  });
});

describe("ruleFromCorrection", () => {
  const ctx = { id: "nueva", now: "2026-11-02T10:00:00Z" };

  it("crea una regla CORRECTION por comercio normalizado", () => {
    const res = ruleFromCorrection(input, "super", [], ctx);
    expect(res?.created).toBe(true);
    expect(res?.rule).toEqual({
      id: "nueva",
      priority: 0,
      match: { field: "description", operator: "EQUALS", value: "MERCADONA" },
      action: { categoryId: "super" },
      origin: "CORRECTION",
      createdAt: "2026-11-02T10:00:00Z",
      enabled: true,
    });
  });

  it("actualiza la regla existente con el mismo match en lugar de duplicar", () => {
    const existing = rule({}, { enabled: false, action: { categoryId: "vieja", payeeId: "p1" } });
    const other = rule({ value: "LIDL" });
    const res = ruleFromCorrection(input, "super", [other, existing], ctx);
    expect(res?.created).toBe(false);
    expect(res?.rule).toEqual({
      ...existing,
      enabled: true,
      action: { categoryId: "super", payeeId: "p1" },
    });
  });

  it("no reutiliza reglas con otro campo, operador, valor, cuenta o importe", () => {
    const distintas = [
      rule({ field: "rawText" }),
      rule({ operator: "CONTAINS" }),
      rule({ value: "LIDL" }),
      rule({ accountId: "a1" }),
      rule({ amountCents: { maxCents: 0 } }),
    ];
    expect(ruleFromCorrection(input, "super", distintas, ctx)?.created).toBe(true);
  });

  it("detecta como existente una regla cuyo valor se normaliza igual", () => {
    const existing = rule({ value: "mercadona" });
    const res = ruleFromCorrection(input, "super", [existing], ctx);
    expect(res?.created).toBe(false);
    expect(res?.rule.id).toBe(existing.id);
  });

  it("devuelve null si el comercio queda vacío", () => {
    expect(
      ruleFromCorrection({ ...input, description: "COMPRA TARJ. 1234" }, "x", [], ctx),
    ).toBeNull();
  });

  it("la regla creada categoriza el mismo movimiento", () => {
    const res = ruleFromCorrection(input, "super", [], ctx);
    expect(res && categorize(input, [res.rule])?.categoryId).toBe("super");
  });
});

describe("correcciones sobre el fixture de BBVA personal", () => {
  const file = new URL(
    "../../../fixtures/inventados/Movimientos cuenta personal ES0099990001000000000001.xlsx",
    import.meta.url,
  );
  const movements = parseStatement(new Uint8Array(readFileSync(file)), "bbva-cuenta");
  const asInput = (m: (typeof movements)[number]) => ({
    accountId: "bbva",
    amountCents: m.amountCents,
    description: m.description,
    rawText: m.description,
  });

  it("una corrección categoriza todos los movimientos de ese comercio y ningún otro", () => {
    const groups = new Map<string, typeof movements>();
    for (const m of movements) {
      const key = normalizeMerchant(m.description);
      if (key === "") continue;
      groups.set(key, [...(groups.get(key) ?? []), m]);
    }
    const [key, same] = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
    expect(same?.length).toBeGreaterThan(1);
    const first = same?.[0];
    if (!first || !key) throw new Error("fixture sin comercios repetidos");

    const res = ruleFromCorrection(asInput(first), "cat-corregida", [], {
      id: "r-fixture",
      now: "2026-11-02T10:00:00Z",
    });
    expect(res?.created).toBe(true);
    const created = res?.rule;
    if (!created) throw new Error("sin regla");

    const matched = movements.filter((m) => categorize(asInput(m), [created]) !== null);
    expect(matched.length).toBe(same?.length);
    expect(matched.every((m) => normalizeMerchant(m.description) === key)).toBe(true);
    expect(movements.length).toBeGreaterThan(matched.length);
  });
});
