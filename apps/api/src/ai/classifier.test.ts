/**
 * Clasificador con IA (encargo 001, H1–H6), con el proveedor falso: ninguna llamada real. Los
 * extractos son inventados (formato MyInvestor de la cuenta `a`).
 */
import {
  type AiProvider,
  AiUnavailableError,
  type ClassifyRequest,
  type ClassifyResult,
} from "@finanzas/ai";
import { FakeProvider, type FakeScript } from "@finanzas/ai/fake";
import { ReviewResponse } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { apiClient, myInvestorCsv, testManifest } from "../server/test-support";
import { monthlySpendMicroEur, recordAiCall } from "./budget";
import { AiClassifier, MAX_ERROR_ATTEMPTS, registerClassifier } from "./classifier";

const manifest = testManifest({ a: ["a.csv", "a2.csv", "a3.csv"], b: [] });
const LEAKS = [/[A-Z]{2}\d{2}\s?\d{4}/, /\d{8,}/];

const answer = (categoryId: string | null, confidence: number, explanation = "Lo conozco.") => ({
  answer: { categoryId, confidence, explanation },
});

let db: Db;
let now: string;
let logs: string[];
let api: ReturnType<typeof apiClient>;

beforeEach(() => {
  db = openDb(":memory:");
  now = "2026-11-02T09:00:00.000Z";
  logs = [];
  api = apiClient(db, manifest, () => now);
});
afterEach(() => db.close());

function classifierWith(
  provider: AiProvider | null,
  budgetEur: number | null = 5,
  timeoutMs?: number,
) {
  let n = 0;
  const classifier = new AiClassifier({
    db,
    provider,
    budgetEur,
    now: () => now,
    newId: () => `cp_${++n}`,
    log: (line) => logs.push(line),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  registerClassifier(db, classifier);
  return classifier;
}

/** Importa un extracto inventado y espera a que el clasificador termine. */
async function importRows(
  classifier: AiClassifier,
  rows: Array<[string, string, string]>,
  file = "a.csv",
) {
  const res = await api.upload(file, myInvestorCsv(rows));
  expect(res.status).toBe(200);
  await classifier.idle();
}

const queue = async () => ReviewResponse.parse((await api.get("/api/review")).body);
const entries = () =>
  db
    .prepare(
      "SELECT description, category_id, category_source, explanation FROM journal_entries ORDER BY description, id",
    )
    .all() as Array<{
    description: string;
    category_id: string | null;
    category_source: string | null;
    explanation: string | null;
  }>;
const proposals = () =>
  db
    .prepare(
      "SELECT entry_id, merchant_key, status, category_id, confidence, explanation, searches_json, provider, model FROM category_proposals ORDER BY id",
    )
    .all() as Array<Record<string, unknown>>;

describe("H1: decide con la confianza", () => {
  it("≥ 0,90 → categorizado con origen AI y la explicación, en todo el grupo", async () => {
    const fake = new FakeProvider(() =>
      answer("supermercado", 0.9, "Mercadona es un supermercado."),
    );
    const c = classifierWith(fake);
    await importRows(c, [
      ["02/03/2026", "MERCADONA 1234", "-10,00"],
      ["03/03/2026", "Compra Mercadona", "-20,00"],
    ]);
    expect(entries()).toEqual([
      {
        description: "Compra Mercadona",
        category_id: "supermercado",
        category_source: "AI",
        explanation: "Mercadona es un supermercado.",
      },
      {
        description: "MERCADONA 1234",
        category_id: "supermercado",
        category_source: "AI",
        explanation: "Mercadona es un supermercado.",
      },
    ]);
    expect(proposals().map((p) => p.status)).toEqual(["AUTO", "AUTO"]);
    expect((await queue()).uncategorized).toEqual([]);
  });

  it("< 0,90 → sigue en la cola con la propuesta y su explicación (y la explicación se guarda)", async () => {
    const fake = new FakeProvider(() => answer("restaurantes", 0.6, "Parece un bar."));
    const c = classifierWith(fake);
    await importRows(c, [["02/03/2026", "CASA PACO", "-12,00"]]);
    const [entry] = entries();
    expect(entry).toMatchObject({ category_id: null, category_source: null });
    const [group] = (await queue()).uncategorized;
    expect(group?.proposal).toMatchObject({
      categoryId: "restaurantes",
      confidence: 0.6,
      explanation: "Parece un bar.",
      source: "AI",
      searches: [],
    });
    expect(proposals()).toEqual([
      expect.objectContaining({ status: "PENDING", provider: "fake", model: "fake" }),
    ]);
  });

  it("«no cuadra ninguna» (null) → a la cola sin categoría propuesta", async () => {
    const c = classifierWith(new FakeProvider(() => answer(null, 0.95, "No sé qué es.")));
    await importRows(c, [["02/03/2026", "XYZZY", "-1,00"]]);
    expect((await queue()).uncategorized[0]?.proposal).toMatchObject({
      categoryId: null,
      explanation: "No sé qué es.",
    });
  });
});

describe("H2: busca lo que no conoce", () => {
  it("las consultas hechas se guardan y se ven en la cola", async () => {
    const fake = new FakeProvider(() => ({
      ...answer("transporte", 0.7, '"TALLERES INVENTADOS SL" es un taller mecánico → Transporte'),
      searches: ["TALLERES INVENTADOS SL"],
    }));
    const c = classifierWith(fake);
    await importRows(c, [["02/03/2026", "TALLERES INVENTADOS SL", "-123,45"]]);
    expect(fake.calls[0]?.allowSearch).toBe(true);
    expect((await queue()).uncategorized[0]?.proposal).toMatchObject({
      searches: ["TALLERES INVENTADOS SL"],
      explanation: '"TALLERES INVENTADOS SL" es un taller mecánico → Transporte',
    });
  });

  it("un proveedor que no sabe buscar recibe allowSearch = false", async () => {
    const fake = new FakeProvider(() => answer("transporte", 0.7), { canSearch: false });
    const c = classifierWith(fake);
    await importRows(c, [["02/03/2026", "TALLERES INVENTADOS SL", "-123,45"]]);
    expect(fake.calls[0]?.allowSearch).toBe(false);
  });
});

describe("H3: qué sale de casa", () => {
  it("Bizum, transferencias y traspasos no se mandan; se quedan en la cola sin propuesta", async () => {
    const fake = new FakeProvider(() => answer("compras", 0.95));
    const c = classifierWith(fake);
    await importRows(c, [
      ["02/03/2026", "BIZUM ENVIADO A JUAN", "-15,00"],
      ["03/03/2026", "TRANSFERENCIA A MARIA", "-50,00"],
      ["04/03/2026", "TRASPASO A AHORRO", "-100,00"],
      ["05/03/2026", "1234 5678", "-3,00"],
    ]);
    expect(fake.calls).toEqual([]);
    expect(proposals()).toEqual([]);
    const q = await queue();
    expect(q.uncategorized).toHaveLength(4);
    for (const g of q.uncategorized) expect(g.proposal).toBeUndefined();
  });

  it("la petición lleva el concepto saneado, el importe y la dirección: ni IBAN ni 8 dígitos", async () => {
    const fake = new FakeProvider(() => answer("transporte", 0.95));
    const c = classifierWith(fake);
    await importRows(c, [
      [
        "02/03/2026",
        "PAGO ES00 2100 0418 4502 0005 1332 TALLERES INVENTADOS REF123456789",
        "-9,99",
      ],
    ]);
    expect(fake.calls).toHaveLength(1);
    const call = fake.calls[0] as ClassifyRequest;
    expect(call.movement).toEqual({
      description: "TALLERES INVENTADOS",
      amountCents: 999,
      direction: "EXPENSE",
    });
    const sent = JSON.stringify(call);
    for (const re of LEAKS) expect(sent).not.toMatch(re);
  });

  it("con contexto: cuenta, día, repeticiones y ejemplos de lo ya clasificado (014)", async () => {
    const fake = new FakeProvider(() => answer("suscripciones", 0.5));
    const c = classifierWith(fake);
    await importRows(c, [["10/02/2026", "SUPER INVENTADO", "-30,00"]], "a2.csv");
    const first = (
      db.prepare("SELECT id FROM journal_entries WHERE description LIKE 'SUPER%'").get() as {
        id: string;
      }
    ).id;
    const corrected = await api.post(`/api/review/${first}/correct`, {
      categoryId: "supermercado",
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    await importRows(c, [
      ["05/01/2026", "STREAMING INVENTADO", "-9,99"],
      ["05/02/2026", "STREAMING INVENTADO", "-9,99"],
      ["05/03/2026", "STREAMING INVENTADO", "-9,99"],
    ]);
    const call = fake.calls.find((r) => r.movement.description === "STREAMING INVENTADO");
    expect(call?.context).toMatchObject({
      date: "2026-03-05",
      weekday: "jueves",
      occurrences: 3,
      everyDays: 30, // huecos de 31 y 28 días: mediana 29,5 → 30
    });
    expect(call?.context?.account).toBeTruthy();
    expect(call?.context?.examples).toContainEqual({
      merchant: "SUPER INVENTADO",
      category: "Comida › Supermercado",
    });
  });
});

describe("una llamada por comercio", () => {
  it("tres movimientos del mismo comercio → una sola llamada; gasto e ingreso, por separado", async () => {
    const fake = new FakeProvider(() => answer("restaurantes", 0.95));
    const c = classifierWith(fake);
    await importRows(c, [
      ["02/03/2026", "Bar Pepe", "-10,00"],
      ["03/03/2026", "BAR PEPE 12/03", "-20,00"],
      ["04/03/2026", "bar pepe", "-30,00"],
      ["05/03/2026", "TIENDA INVENTADA", "-5,00"],
      ["06/03/2026", "TIENDA INVENTADA", "5,00"],
    ]);
    expect(fake.calls.map((r) => [r.movement.description, r.movement.direction]).sort()).toEqual([
      ["BAR PEPE", "EXPENSE"],
      ["TIENDA INVENTADA", "EXPENSE"],
      ["TIENDA INVENTADA", "INCOME"],
    ]);
  });

  it("una propuesta de Claude (MCP) no impide que la IA lo clasifique", async () => {
    await importRows(classifierWith(null), [["02/03/2026", "BAR PEPE", "-10,00"]]);
    const [entry] = (await queue()).uncategorized[0]?.entries ?? [];
    const flag = await api.post("/api/proposals/flag", { entryId: entry?.id, reason: "Revísalo." });
    expect(flag.status).toBe(201);
    const fake = new FakeProvider(() => answer("restaurantes", 0.95));
    const c = classifierWith(fake);
    c.kick();
    await c.idle();
    expect(fake.calls.map((r) => r.movement.description)).toEqual(["BAR PEPE"]);
    expect(entries()[0]).toMatchObject({ category_id: "restaurantes", category_source: "AI" });
  });

  it("lo ya propuesto no se vuelve a mandar en la siguiente importación", async () => {
    const fake = new FakeProvider(() => answer("restaurantes", 0.5));
    const c = classifierWith(fake);
    await importRows(c, [["02/03/2026", "BAR PEPE", "-10,00"]]);
    await importRows(c, [["03/03/2026", "OTRO BAR", "-10,00"]], "a2.csv");
    expect(fake.calls.map((r) => r.movement.description)).toEqual(["BAR PEPE", "OTRO BAR"]);
  });
});

describe("un comercio que ya espera en la cola no se vuelve a pagar", () => {
  it("otro movimiento del mismo comercio copia la propuesta pendiente, sin llamar", async () => {
    const fake = new FakeProvider(() => ({
      ...answer("restaurantes", 0.6, "Parece un bar."),
      searches: ["BAR PEPE"],
    }));
    const c = classifierWith(fake);
    await importRows(c, [["02/03/2026", "BAR PEPE", "-10,00"]]);
    await importRows(c, [["03/03/2026", "Bar Pepe 03/03", "-12,00"]], "a2.csv");
    expect(fake.calls).toHaveLength(1);
    expect(proposals()).toEqual([
      expect.objectContaining({ status: "PENDING", category_id: "restaurantes", model: "fake" }),
      expect.objectContaining({
        status: "PENDING",
        category_id: "restaurantes",
        confidence: 0.6,
        explanation: "Parece un bar.",
        searches_json: '["BAR PEPE"]',
        model: "fake",
      }),
    ]);
    const [group] = (await queue()).uncategorized;
    expect(group?.count).toBe(2);
    expect(group?.proposal?.categoryId).toBe("restaurantes");
  });

  it("si la categoría propuesta se archivó, o es de la otra dirección, se pregunta otra vez", async () => {
    const fake = new FakeProvider((_req, n) =>
      n === 1
        ? answer("restaurantes", 0.6)
        : n === 2
          ? answer("otros-ingresos", 0.6)
          : answer("compras", 0.6),
    );
    const c = classifierWith(fake);
    await importRows(c, [["02/03/2026", "BAR PEPE", "-10,00"]]);
    await importRows(c, [["03/03/2026", "BAR PEPE", "10,00"]], "a2.csv");
    expect(fake.calls).toHaveLength(2);
    await api.patch("/api/categories/restaurantes", { archived: true });
    await importRows(c, [["04/03/2026", "BAR PEPE", "-11,00"]], "a3.csv");
    expect(fake.calls).toHaveLength(3);
  });
});

describe("categorías que se ofrecen", () => {
  it("activas, con su grupo; una nueva entra en la llamada siguiente; las archivadas no", async () => {
    const fake = new FakeProvider(() => answer("restaurantes", 0.5));
    const c = classifierWith(fake);
    await importRows(c, [["02/03/2026", "BAR PEPE", "-10,00"]]);
    const first = fake.calls[0]?.categories ?? [];
    expect(first).toContainEqual(
      expect.objectContaining({
        id: "supermercado",
        name: "Supermercado",
        parent: "Comida",
        kind: "EXPENSE",
      }),
    );
    // Cada categoría de la lista corta lleva su línea de qué entra (014).
    expect(first.find((cat) => cat.id === "transporte")).toMatchObject({
      name: "Transporte",
      kind: "EXPENSE",
      description: expect.stringContaining("gasolina"),
    });
    expect(first.some((cat) => cat.id === "mascotas")).toBe(false);

    const created = await api.post<{ category: { id: string } }>("/api/categories", {
      name: "Mascotas",
      kind: "EXPENSE",
      color: "#123456",
    });
    expect(created.status).toBe(201);
    await api.patch("/api/categories/salud", { archived: true });
    await importRows(c, [["03/03/2026", "TIENDA DE ANIMALES", "-10,00"]], "a2.csv");
    const second = fake.calls[1]?.categories ?? [];
    expect(second.map((cat) => cat.name)).toContain("Mascotas");
    expect(second.some((cat) => cat.id === "salud")).toBe(false);
  });
});

describe("H5: tope de gasto", () => {
  /** El falso con el modelo de Claude: cada llamada con una búsqueda cuesta ~0,0093 €. */
  function priced(fake: FakeProvider): AiProvider {
    return {
      id: "fake",
      canSearch: true,
      classify: async (req, signal): Promise<ClassifyResult> => ({
        ...(await fake.classify(req, signal)),
        model: "claude-haiku-5-5",
      }),
    };
  }

  it("se comprueba antes de cada llamada y suma el coste al mes de la llamada", async () => {
    const fake = new FakeProvider(() => ({
      ...answer("compras", 0.5),
      usage: { inputTokens: 1000, outputTokens: 100, searchRequests: 1 },
    }));
    const c = classifierWith(priced(fake), 0.015);
    await importRows(c, [
      ["02/03/2026", "TIENDA UNO", "-1,00"],
      ["03/03/2026", "TIENDA DOS", "-1,00"],
      ["04/03/2026", "TIENDA TRES", "-1,00"],
    ]);
    // 2 × ~9.400 millonésimas: la tercera ya no se hace.
    expect(fake.calls).toHaveLength(2);
    expect(monthlySpendMicroEur(db, "2026-11")).toBeGreaterThanOrEqual(15_000);
    const q = await queue();
    expect(q.aiBudgetReached).toBe(true);
    expect(q.uncategorized.filter((g) => g.proposal === undefined)).toHaveLength(1);
    expect(logs).toContain(
      "clasificador IA: tope de gasto del mes alcanzado; lo nuevo se queda en la cola",
    );
  });

  it("con el tope alcanzado no se llama; al mes siguiente, sí", async () => {
    const fake = new FakeProvider(() => answer("compras", 0.5));
    const c = classifierWith(fake, 5);
    recordAiCall(db, "2026-11", { searches: 0, costMicroEur: 5_000_000 });
    await importRows(c, [["02/03/2026", "TIENDA UNO", "-1,00"]]);
    expect(fake.calls).toEqual([]);
    expect((await queue()).aiBudgetReached).toBe(true);

    now = "2026-12-01T00:00:01.000Z";
    expect((await queue()).aiBudgetReached).toBe(false);
    c.kick();
    await c.idle();
    expect(fake.calls).toHaveLength(1);
    expect(db.prepare("SELECT month, calls FROM ai_usage ORDER BY month").all()).toEqual([
      { month: "2026-11", calls: 1 },
      { month: "2026-12", calls: 1 },
    ]);
  });

  it("sin tope (null) se sigue llamando por mucho que se haya gastado, y la cola no avisa", async () => {
    const fake = new FakeProvider(() => answer("compras", 0.5));
    const c = classifierWith(fake, null);
    recordAiCall(db, "2026-11", { searches: 0, costMicroEur: 500_000_000 });
    await importRows(c, [["02/03/2026", "TIENDA UNO", "-1,00"]]);
    expect(fake.calls).toHaveLength(1);
    expect((await queue()).aiBudgetReached).toBe(false);
  });

  it("sin clasificador (CLI) o sin proveedor, la cola no avisa de tope", async () => {
    expect((await queue()).aiBudgetReached).toBe(false);
    classifierWith(null, 0);
    expect((await queue()).aiBudgetReached).toBe(false);
  });
});

describe("H6: sin IA o con fallos, la ingesta sigue como hoy", () => {
  const CONCEPT = "TALLERES INVENTADOS";
  const noConceptInLogs = () => {
    for (const line of logs) expect(line).not.toContain("TALLERES");
  };

  it("sin proveedor: no se llama a nada y el movimiento queda sin categoría", async () => {
    const c = classifierWith(null);
    await importRows(c, [["02/03/2026", CONCEPT, "-1,00"]]);
    expect(entries()[0]).toMatchObject({ category_id: null });
    expect(proposals()).toEqual([]);
    expect((await c.runOnce()).calls).toBe(0);
  });

  it("API caída: la importación responde bien, el log no lleva el concepto y no gasta intentos", async () => {
    const fake = new FakeProvider(() => ({ error: new AiUnavailableError("SERVER") }));
    const c = classifierWith(fake);
    await importRows(c, [
      ["02/03/2026", CONCEPT, "-1,00"],
      ["03/03/2026", "OTRO COMERCIO", "-1,00"],
    ]);
    expect(entries().every((e) => e.category_id === null)).toBe(true);
    // Con el proveedor caído no se sigue con el resto de comercios.
    expect(fake.calls).toHaveLength(1);
    expect(proposals()).toEqual([]);
    expect(logs).toContain("clasificador IA: no se pudo llamar (SERVER)");
    noConceptInLogs();
  });

  it("tiempo agotado → se registra TIMEOUT y se reintenta en la pasada siguiente", async () => {
    const hanging: AiProvider = {
      id: "fake",
      canSearch: false,
      classify: (_req, signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(new AiUnavailableError("TIMEOUT"))),
        ),
    };
    const c = classifierWith(hanging, 5, 20);
    await importRows(c, [["02/03/2026", CONCEPT, "-1,00"]]);
    expect(logs).toContain("clasificador IA: no se pudo llamar (TIMEOUT)");
    expect(proposals()).toEqual([]);
  });

  it("tras varias caídas, cuando vuelve la IA el movimiento se clasifica (no se agotan sus intentos)", async () => {
    let down = true;
    const fake = new FakeProvider(() =>
      down ? { error: new AiUnavailableError("AUTH") } : answer("transporte", 0.95),
    );
    const c = classifierWith(fake);
    await importRows(c, [["02/03/2026", CONCEPT, "-1,00"]]);
    for (let i = 0; i < MAX_ERROR_ATTEMPTS + 2; i++) {
      c.kick();
      await c.idle();
    }
    down = false;
    c.kick();
    await c.idle();
    expect(entries()[0]).toMatchObject({ category_id: "transporte", category_source: "AI" });
  });

  it("un fallo que no es del proveedor se registra sin datos y sigue con el siguiente", async () => {
    const fake = new FakeProvider((req) =>
      req.movement.description === CONCEPT
        ? { error: new Error(`algo con ${CONCEPT}`) }
        : answer("compras", 0.95),
    );
    const c = classifierWith(fake);
    await importRows(c, [
      ["02/03/2026", CONCEPT, "-1,00"],
      ["03/03/2026", "OTRO COMERCIO", "-1,00"],
    ]);
    expect(fake.calls).toHaveLength(2);
    expect(logs).toContain("clasificador IA: no se pudo llamar (UNEXPECTED)");
    noConceptInLogs();
  });

  it.each([
    ["sin respuesta", {}],
    ["malformada", { answer: { categoryId: "compras" } }],
    ["categoría inexistente", answer("no-existe", 0.99)],
    ["categoría de ingreso para un gasto", answer("nomina", 0.99)],
  ])("respuesta no válida (%s) → ERROR, sin categoría", async (_, step) => {
    const c = classifierWith(new FakeProvider(() => step));
    await importRows(c, [["02/03/2026", CONCEPT, "-1,00"]]);
    expect(entries()[0]).toMatchObject({ category_id: null, category_source: null });
    expect(proposals()).toEqual([expect.objectContaining({ status: "ERROR" })]);
    expect(logs.some((l) => l.startsWith("clasificador IA: respuesta no válida ("))).toBe(true);
    noConceptInLogs();
  });

  it(`como mucho ${MAX_ERROR_ATTEMPTS} intentos tras un ERROR`, async () => {
    const fake = new FakeProvider(() => ({ answer: "basura" }));
    const c = classifierWith(fake);
    await importRows(c, [["02/03/2026", CONCEPT, "-1,00"]]);
    for (let i = 0; i < 5; i++) {
      c.kick();
      await c.idle();
    }
    expect(fake.calls).toHaveLength(MAX_ERROR_ATTEMPTS);
  });

  it("un fallo inesperado de la pasada se registra sin datos y no rompe nada", async () => {
    const c = classifierWith(new FakeProvider(() => answer("compras", 0.95)));
    db.exec("DROP TABLE category_proposals");
    await importRows(c, [["02/03/2026", CONCEPT, "-1,00"]]);
    expect(logs).toEqual(["clasificador IA: fallo inesperado (Error)"]);
  });
});

describe("concurrencia y cierre", () => {
  it("si alguien lo corrige mientras se llama, la respuesta no lo pisa", async () => {
    const script: FakeScript = () => {
      db.prepare(
        "UPDATE journal_entries SET category_id = 'salud', category_source = 'MANUAL'",
      ).run();
      return answer("compras", 0.99);
    };
    const c = classifierWith(new FakeProvider(script));
    await importRows(c, [["02/03/2026", "FARMACIA INVENTADA", "-1,00"]]);
    expect(entries()[0]).toMatchObject({ category_id: "salud", category_source: "MANUAL" });
    expect(proposals()).toEqual([]);
  });

  it("despertarlo mientras trabaja hace otra pasada al acabar", async () => {
    const fake = new FakeProvider(() => answer("compras", 0.5));
    const c = classifierWith(fake);
    await api.upload("a.csv", myInvestorCsv([["02/03/2026", "TIENDA UNO", "-1,00"]]));
    await api.upload("a2.csv", myInvestorCsv([["03/03/2026", "TIENDA DOS", "-1,00"]]));
    await c.idle();
    expect(fake.calls.map((r) => r.movement.description).sort()).toEqual([
      "TIENDA DOS",
      "TIENDA UNO",
    ]);
  });

  it("parado, no llama más ni aplica lo que llegue", async () => {
    let c: AiClassifier | undefined;
    const fake = new FakeProvider(() => {
      c?.stop();
      return answer("compras", 0.99);
    });
    c = classifierWith(fake);
    await importRows(c, [
      ["02/03/2026", "TIENDA UNO", "-1,00"],
      ["03/03/2026", "TIENDA DOS", "-1,00"],
    ]);
    expect(fake.calls).toHaveLength(1);
    expect(proposals()).toEqual([]);
    c.kick();
    await c.idle();
    expect(fake.calls).toHaveLength(1);
  });

  it("parado durante una llamada que falla: no apunta el error", async () => {
    let c: AiClassifier | undefined;
    const fake = new FakeProvider(() => {
      c?.stop();
      return { error: new AiUnavailableError("NETWORK") };
    });
    c = classifierWith(fake);
    await importRows(c, [["02/03/2026", "TIENDA UNO", "-1,00"]]);
    expect(proposals()).toEqual([]);
  });
});

describe("whenIdle (encargo 002, P5)", () => {
  it("se resuelve ya si no hay pasada en marcha, y espera a la que haya", async () => {
    const fake = new FakeProvider(() => answer("supermercado", 0.95));
    const c = classifierWith(fake);
    await c.whenIdle();
    const res = await api.upload("a.csv", myInvestorCsv([["02/03/2026", "MERCADONA", "-5,00"]]));
    expect(res.status).toBe(200);
    // La importación despertó al clasificador: whenIdle() espera a que termine su llamada.
    await c.whenIdle();
    expect(fake.calls).toHaveLength(1);
    expect(proposals()).toHaveLength(1);
  });

  it("sin proveedor no hay nada que esperar", async () => {
    await classifierWith(null).whenIdle();
  });
});
