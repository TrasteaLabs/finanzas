/**
 * `SentenceWriter` (encargo 002, P5, H2, H3), con el proveedor falso: ninguna llamada real. El libro
 * es inventado (extracto con formato MyInvestor).
 */
import {
  type AiProvider,
  AiUnavailableError,
  estimateCostMicroEur,
  type SentenceResult,
} from "@finanzas/ai";
import { FakeProvider, type FakeSentenceScript } from "@finanzas/ai/fake";
import { fallbackSentence, formatEuros, type MonthFacts } from "@finanzas/panel";
import { PanelResponse } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { monthlySpendMicroEur, recordAiCall } from "../ai/budget";
import { type Db, openDb } from "../db/db";
import { type Manifest, parseManifest } from "../import/manifest";
import { apiClient, myInvestorCsv } from "../server/test-support";
import { OTHER_GROUP } from "./ai-facts";
import { buildPanel, panelFacts } from "./panel";
import { kickSentence, registerSentenceWriter, SentenceWriter } from "./sentence-writer";

const NOW = "2026-11-07T06:02:00.000Z"; // 07:02 en Madrid

const manifest: Manifest = parseManifest(
  JSON.stringify({
    version: 1,
    accounts: [
      {
        id: "a",
        name: "Cuenta de Pruebas",
        openingDate: "2026-01-01",
        openingBalanceCents: 100000,
        openingSource: { kind: "independent", note: "prueba" },
        files: ["a.csv"],
      },
    ],
  }),
);

/** Un comercio con IBAN en el concepto, para ver que no sale de casa. */
const IBAN = "ES0021000418450200051332";
const MERCHANT = `TRANSFERENCIA ${IBAN} TALLERES INVENTADOS SL`;

let db: Db;
let now: string;
let logs: string[];
let api: ReturnType<typeof apiClient>;

beforeEach(() => {
  db = openDb(":memory:");
  now = NOW;
  logs = [];
  api = apiClient(db, manifest, () => now);
});
afterEach(() => db.close());

/** Libro de dos meses con el grupo «Boda de Marta» (que no es de los de por defecto). */
async function loadBook(): Promise<void> {
  const created = await api.post<{ category: { id: string } }>("/api/categories", {
    name: "Boda de Marta",
    kind: "EXPENSE",
    color: "#123abc",
  });
  expect(created.status).toBe(201);
  const rules: Array<[string, string]> = [
    ["NOMINA", "nomina"],
    ["MERCADONA", "supermercado"],
    ["TALLERES", created.body.category.id],
  ];
  for (const [value, categoryId] of rules) {
    const r = await api.post("/api/rules", {
      match: { field: "description", operator: "CONTAINS", value },
      action: { categoryId },
    });
    expect(r.status).toBe(201);
  }
  const res = await api.upload(
    "a.csv",
    myInvestorCsv([
      ["01/10/2026", "NOMINA EMPRESA", "2000,00"],
      ["10/10/2026", MERCHANT, "-100,00"],
      ["01/11/2026", "NOMINA EMPRESA", "2000,00"],
      ["03/11/2026", "MERCADONA", "-50,00"],
      ["05/11/2026", MERCHANT, "-300,00"],
    ]),
  );
  expect(res.status).toBe(200);
}

interface Options {
  budgetEur?: number;
  timeoutMs?: number;
  whenIdle?: () => Promise<void>;
  facts?: (now: string) => MonthFacts;
}

function writerWith(provider: AiProvider | null, options: Options = {}) {
  let n = 0;
  return new SentenceWriter({
    db,
    provider,
    budgetEur: options.budgetEur ?? 5,
    now: () => now,
    newId: () => `ps_${++n}`,
    log: (line) => logs.push(line),
    facts: options.facts ?? ((at) => panelFacts(db, at, manifest)),
    whenIdle: options.whenIdle ?? (async () => {}),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
}

const fakeWith = (sentence: FakeSentenceScript) => new FakeProvider(() => ({}), { sentence });
const saying = (text: string) => fakeWith(() => ({ text }));

type Row = {
  id: string;
  day: string;
  month: string;
  text: string;
  source: string;
  facts_json: string;
  created_at: string;
};
const rows = () => db.prepare("SELECT * FROM panel_sentences ORDER BY day").all() as Row[];

/** Una frase válida con una cifra de los hechos de ahora. */
const validSentence = () =>
  `Llevas ${formatEuros(panelFacts(db, now, manifest).expenseCents)} gastados.`;

describe("frase válida de la IA", () => {
  it("se guarda con origen AI y el panel la enseña", async () => {
    await loadBook();
    const text = validSentence();
    const fake = saying(text);
    const run = await writerWith(fake).runOnce();
    expect(run).toBe("AI");
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({
      id: "ps_1",
      day: "2026-11-07",
      month: "2026-11",
      text,
      source: "AI",
      created_at: NOW,
    });
    const panel = PanelResponse.parse((await api.get("/api/panel")).body);
    expect(panel.sentence).toEqual({ text, writtenAt: NOW, source: "AI" });
  });

  it("guarda los hechos con los que se escribió, sin nombres de cuentas ni conceptos", async () => {
    await loadBook();
    await writerWith(saying(validSentence())).runOnce();
    const stored = rows()[0]?.facts_json ?? "";
    expect(JSON.parse(stored)).toMatchObject({ month: "2026-11", day: 7 });
    expect(stored).not.toContain("Cuenta de Pruebas");
    expect(stored).not.toContain("TALLERES");
    expect(stored).not.toContain(IBAN);
    expect(stored).not.toContain("Boda");
  });

  it("apunta el coste en ai_usage, en el mes de la llamada, con el tope de la categorización", async () => {
    await loadBook();
    const inner = fakeWith(() => ({
      text: validSentence(),
      usage: { inputTokens: 1000, outputTokens: 100 },
    }));
    const priced: AiProvider = {
      id: "fake",
      canSearch: false,
      classify: (req, signal) => inner.classify(req, signal),
      writeSentence: async (req, signal): Promise<SentenceResult> => ({
        ...(await inner.writeSentence(req, signal)),
        model: "claude-haiku-5-5",
      }),
    };
    await writerWith(priced).runOnce();
    const cost = estimateCostMicroEur("claude-haiku-5-5", {
      inputTokens: 1000,
      outputTokens: 100,
      searchRequests: 0,
    });
    expect(cost).toBe(139);
    expect(monthlySpendMicroEur(db, "2026-11")).toBe(139);
    expect(db.prepare("SELECT calls, searches FROM ai_usage").get()).toEqual({
      calls: 1,
      searches: 0,
    });
  });

  it("el coste se apunta al mes UTC de la llamada, igual que el clasificador", async () => {
    await loadBook();
    now = "2026-10-31T23:30:00.000Z"; // ya es 1 nov en Madrid
    await writerWith(saying("Empieza el mes.")).runOnce();
    expect(rows()[0]).toMatchObject({ day: "2026-11-01", month: "2026-11" });
    expect(db.prepare("SELECT month FROM ai_usage").all()).toEqual([{ month: "2026-10" }]);
  });

  it("recorta, junta las líneas y quita las comillas de alrededor", async () => {
    await loadBook();
    await writerWith(saying("  «Va tranquilo.\n  Sin sobresaltos.»  ")).runOnce();
    expect(rows()[0]?.text).toBe("Va tranquilo. Sin sobresaltos.");
    db.exec("DELETE FROM panel_sentences");
    await writerWith(saying('"Va tranquilo."')).runOnce();
    expect(rows()[0]?.text).toBe("Va tranquilo.");
    db.exec("DELETE FROM panel_sentences");
    await writerWith(saying("“Va tranquilo.”")).runOnce();
    expect(rows()[0]?.text).toBe("Va tranquilo.");
    db.exec("DELETE FROM panel_sentences");
    // Comillas sueltas, o que no son de alrededor, se dejan.
    await writerWith(saying('Dice "hola" y se va.')).runOnce();
    expect(rows()[0]?.text).toBe('Dice "hola" y se va.');
  });

  it("puede nombrar el grupo de otro nombre sin que sus cifras cuenten", async () => {
    await loadBook();
    const facts = panelFacts(db, now, manifest);
    expect(facts.topRise?.group).toBe("Boda de Marta");
    // La IA solo conoce «otro grupo»; la frase con ese nombre pasa.
    const writer = writerWith(
      fakeWith(() => ({
        text: `${OTHER_GROUP} ya lleva ${formatEuros(facts.topRise?.deltaCents ?? 0)} más.`,
      })),
    );
    expect(await writer.runOnce()).toBe("AI");
  });

  it("un grupo personal con nombre de solo cifras no deja pasar cifras inventadas", async () => {
    await loadBook();
    // La IA lo ve como «otro grupo»: «20» del texto es una cifra suelta, no parte de un nombre.
    db.exec("UPDATE categories SET name = '20' WHERE name = 'Boda de Marta'");
    expect(panelFacts(db, now, manifest).topRise?.group).toBe("20");
    expect(await writerWith(saying("El grupo 20 va fuerte este mes.")).runOnce()).toBe("RULES");
    expect(logs).toContain("frase del mes: la IA no escribió una frase válida (unknown_number)");
  });
});

describe("la IA no escribe algo que valga → respaldo (H2)", () => {
  const cases: Array<[string, string, string]> = [
    ["una cifra inventada", "Llevas 99.999 € gastados.", "unknown_number"],
    ["demasiado larga", "a".repeat(181), "too_long"],
    ["vacía", "", "empty"],
    ["solo espacios", "  \n ", "empty"],
  ];

  it.each(cases)(
    "%s → se guarda la de respaldo, se paga la llamada y se avisa en el log",
    async (_, text, reason) => {
      await loadBook();
      const fake = fakeWith(() => ({ text, usage: { inputTokens: 5, outputTokens: 5 } }));
      expect(await writerWith(fake).runOnce()).toBe("RULES");
      expect(fake.sentenceCalls).toHaveLength(1);
      expect(rows()[0]).toMatchObject({
        source: "RULES",
        text: fallbackSentence(panelFacts(db, now, manifest)),
      });
      expect(logs).toContain(`frase del mes: la IA no escribió una frase válida (${reason})`);
      expect(db.prepare("SELECT calls FROM ai_usage").get()).toEqual({ calls: 1 });
      // El panel enseña la de respaldo, escrita ahora.
      const panel = buildPanel(db, now, manifest);
      expect(panel.sentence).toMatchObject({ source: "RULES", writtenAt: now });
      // Y no hay segundo intento el mismo día.
      await writerWith(fake).runOnce();
      expect(fake.sentenceCalls).toHaveLength(1);
      // Ni el texto malo ni nada del libro en el log.
      expect(logs.join("\n")).not.toContain("99.999");
    },
  );
});

describe("sin IA o sin poder llamar → respaldo, sin gastar", () => {
  it("sin proveedor: no llama a nada y el panel enseña la de respaldo", async () => {
    await loadBook();
    expect(await writerWith(null).runOnce()).toBeNull();
    expect(rows()).toEqual([]);
    expect(buildPanel(db, now, manifest).sentence.source).toBe("RULES");
    expect(db.prepare("SELECT COUNT(*) AS n FROM ai_usage").get()).toEqual({ n: 0 });
  });

  it("con el tope del mes alcanzado: no llama, lo dice en el log y no guarda nada", async () => {
    await loadBook();
    recordAiCall(db, "2026-11", { searches: 0, costMicroEur: 5_000_000 });
    const fake = saying(validSentence());
    expect(await writerWith(fake).runOnce()).toBeNull();
    expect(fake.sentenceCalls).toHaveLength(0);
    expect(rows()).toEqual([]);
    expect(logs).toContain("frase del mes: tope de gasto del mes alcanzado; va la de respaldo");
    expect(buildPanel(db, now, manifest).sentence.source).toBe("RULES");
  });

  it("el tope se mira con el mes de la llamada: el 1 de mes en Madrid aún cuenta el mes UTC anterior", async () => {
    await loadBook();
    recordAiCall(db, "2026-10", { searches: 0, costMicroEur: 5_000_000 });
    now = "2026-10-31T23:30:00.000Z";
    const fake = saying("Empieza el mes.");
    expect(await writerWith(fake).runOnce()).toBeNull();
    expect(fake.sentenceCalls).toHaveLength(0);
  });

  it("con el tope de otro valor: justo por debajo todavía llama", async () => {
    await loadBook();
    recordAiCall(db, "2026-11", { searches: 0, costMicroEur: 2_999_999 });
    const fake = saying("Va todo bien.");
    expect(await writerWith(fake, { budgetEur: 3 }).runOnce()).toBe("AI");
    recordAiCall(db, "2026-11", { searches: 0, costMicroEur: 1 });
    now = "2026-11-08T06:02:00.000Z";
    expect(await writerWith(fake, { budgetEur: 3 }).runOnce()).toBeNull();
  });

  it.each([["AUTH"], ["RATE_LIMIT"], ["SERVER"], ["NETWORK"], ["TIMEOUT"]] as const)(
    "error %s → no se guarda nada (se reintentará en el siguiente aviso) y el log lleva solo el código",
    async (code) => {
      await loadBook();
      const fake = fakeWith(() => ({ error: new AiUnavailableError(code) }));
      expect(await writerWith(fake).runOnce()).toBeNull();
      expect(rows()).toEqual([]);
      expect(logs).toEqual([`frase del mes: no se pudo llamar (${code})`]);
      expect(db.prepare("SELECT COUNT(*) AS n FROM ai_usage").get()).toEqual({ n: 0 });
      expect(buildPanel(db, now, manifest).sentence.source).toBe("RULES");
      // Al volver la IA, el siguiente aviso del mismo día sí la escribe.
      const back = saying("Va todo bien.");
      expect(await writerWith(back).runOnce()).toBe("AI");
      expect(rows()).toHaveLength(1);
    },
  );

  it("un error que no es de la IA tampoco guarda nada y no cuela datos en el log", async () => {
    await loadBook();
    const fake = fakeWith(() => ({ error: new RangeError(`rotura con ${IBAN}`) }));
    expect(await writerWith(fake).runOnce()).toBeNull();
    expect(rows()).toEqual([]);
    expect(logs).toEqual(["frase del mes: fallo inesperado (RangeError)"]);
  });

  it("si no se pueden calcular los hechos, tampoco: nada guardado, nada llamado", async () => {
    const fake = saying("Hola.");
    const writer = writerWith(fake, {
      facts: () => {
        throw new TypeError("sin libro");
      },
    });
    expect(await writer.runOnce()).toBeNull();
    expect(fake.sentenceCalls).toHaveLength(0);
    expect(logs).toEqual(["frase del mes: fallo inesperado (TypeError)"]);
  });

  it("tiempo agotado del propio escritor → TIMEOUT, sin guardar", async () => {
    await loadBook();
    const hanging: AiProvider = {
      id: "fake",
      canSearch: false,
      classify: () => Promise.reject(new Error("no se usa")),
      writeSentence: (_req, signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(new AiUnavailableError("TIMEOUT"))),
        ),
    };
    expect(await writerWith(hanging, { timeoutMs: 20 }).runOnce()).toBeNull();
    expect(logs).toEqual(["frase del mes: no se pudo llamar (TIMEOUT)"]);
    expect(rows()).toEqual([]);
  });
});

describe("una frase al día", () => {
  it("dos avisos el mismo día → una fila y una llamada", async () => {
    await loadBook();
    const fake = saying("Va todo bien.");
    const writer = writerWith(fake);
    expect(await writer.runOnce()).toBe("AI");
    expect(await writer.runOnce()).toBeNull();
    now = "2026-11-07T20:00:00.000Z";
    expect(await writer.runOnce()).toBeNull();
    expect(fake.sentenceCalls).toHaveLength(1);
    expect(rows()).toHaveLength(1);
  });

  it("al día siguiente, otra fila", async () => {
    await loadBook();
    const fake = saying("Va todo bien.");
    const writer = writerWith(fake);
    await writer.runOnce();
    now = "2026-11-08T06:02:00.000Z";
    expect(await writer.runOnce()).toBe("AI");
    expect(rows().map((r) => r.day)).toEqual(["2026-11-07", "2026-11-08"]);
    expect(fake.sentenceCalls).toHaveLength(2);
  });

  it("el día es el de Madrid: 23:30 UTC del 31 oct es ya 1 nov, y una hora después sigue siendo el 1", async () => {
    await loadBook();
    const fake = saying("Va todo bien.");
    const writer = writerWith(fake);
    now = "2026-10-31T21:30:00.000Z"; // 22:30 del 31 oct en Madrid
    expect(await writer.runOnce()).toBe("AI");
    now = "2026-10-31T23:30:00.000Z"; // 00:30 del 1 nov
    expect(await writer.runOnce()).toBe("AI");
    now = "2026-11-01T00:30:00.000Z"; // 01:30 del 1 nov: la misma
    expect(await writer.runOnce()).toBeNull();
    expect(rows().map((r) => [r.day, r.month])).toEqual([
      ["2026-10-31", "2026-10"],
      ["2026-11-01", "2026-11"],
    ]);
  });

  it("el cambio de hora de octubre no parte el día: 25 oct de 23:30 UTC a 00:30 UTC del 26", async () => {
    await loadBook();
    const writer = writerWith(saying("Va todo bien."));
    now = "2026-10-25T22:30:00.000Z"; // 23:30 del 25 oct (ya horario de invierno)
    expect(await writer.runOnce()).toBe("AI");
    now = "2026-10-25T23:30:00.000Z"; // 00:30 del 26
    expect(await writer.runOnce()).toBe("AI");
    expect(rows().map((r) => r.day)).toEqual(["2026-10-25", "2026-10-26"]);
  });

  it("si otro aviso se cuela mientras se espera a la IA, no hay dos filas", async () => {
    await loadBook();
    const fake = fakeWith(() => {
      // Mientras «responde» la IA, otra pasada ya escribió la de hoy.
      db.prepare(
        `INSERT INTO panel_sentences (id, day, month, text, source, facts_json, created_at)
         VALUES ('otra', '2026-11-07', '2026-11', 'La otra.', 'AI', '{}', ?)`,
      ).run(NOW);
      return { text: "Va todo bien." };
    });
    await writerWith(fake).runOnce();
    expect(rows().map((r) => r.text)).toEqual(["La otra."]);
  });
});

describe("las frases anteriores (previous)", () => {
  /** Siembra una frase a su día. */
  const seed = (day: string, source: "AI" | "RULES", text: string) =>
    db
      .prepare(
        `INSERT INTO panel_sentences (id, day, month, text, source, facts_json, created_at)
         VALUES (?, ?, ?, ?, ?, '{}', ?)`,
      )
      .run(`s_${day}`, day, day.slice(0, 7), text, source, `${day}T06:00:00.000Z`);

  it("lleva las 7 últimas con origen AI y ninguna de respaldo, de la más vieja a la más nueva", async () => {
    await loadBook();
    for (let d = 20; d <= 28; d++) seed(`2026-10-${d}`, "AI", `IA del ${d}`);
    seed("2026-10-29", "RULES", "RESPALDO 29 con Boda de Marta");
    seed("2026-10-30", "RULES", "RESPALDO 30");
    const fake = saying("Va todo bien.");
    await writerWith(fake).runOnce();
    expect(fake.sentenceCalls[0]?.previous).toEqual([
      "IA del 22",
      "IA del 23",
      "IA del 24",
      "IA del 25",
      "IA del 26",
      "IA del 27",
      "IA del 28",
    ]);
  });

  it("sin ninguna, va vacío", async () => {
    await loadBook();
    seed("2026-10-30", "RULES", "RESPALDO 30");
    const fake = saying("Va todo bien.");
    await writerWith(fake).runOnce();
    expect(fake.sentenceCalls[0]?.previous).toEqual([]);
  });

  it("la frase de hoy no se manda como anterior de sí misma en un reintento", async () => {
    await loadBook();
    const fake = fakeWith(() => ({ error: new AiUnavailableError("SERVER") }));
    await writerWith(fake).runOnce();
    await writerWith(fake).runOnce();
    expect(fake.sentenceCalls.map((c) => c.previous)).toEqual([[], []]);
  });
});

describe("espera al clasificador", () => {
  it("no llama a la IA hasta que whenIdle() se resuelve", async () => {
    await loadBook();
    let release: () => void = () => {};
    const idle = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fake = saying("Va todo bien.");
    const writer = writerWith(fake, { whenIdle: () => idle });
    writer.kick();
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.sentenceCalls).toHaveLength(0);
    expect(rows()).toEqual([]);
    release();
    await writer.idle();
    expect(fake.sentenceCalls).toHaveLength(1);
    expect(rows()).toHaveLength(1);
  });

  it("los hechos se calculan después de esperar, con lo que ya categorizó el clasificador", async () => {
    await loadBook();
    const seen: number[] = [];
    const writer = writerWith(saying("Va todo bien."), {
      whenIdle: async () => {
        seen.push(0);
      },
      facts: (at) => {
        seen.push(1);
        return panelFacts(db, at, manifest);
      },
    });
    await writer.runOnce();
    expect(seen).toEqual([0, 1]);
  });
});

describe("kick, idle y stop", () => {
  it("varios kick() seguidos hacen una sola llamada", async () => {
    await loadBook();
    const fake = saying("Va todo bien.");
    const writer = writerWith(fake);
    writer.kick();
    writer.kick();
    writer.kick();
    await writer.idle();
    expect(fake.sentenceCalls).toHaveLength(1);
    expect(rows()).toHaveLength(1);
  });

  it("un kick() mientras escribe pide una pasada más, que no hace nada ese día", async () => {
    await loadBook();
    const fake = saying("Va todo bien.");
    let passes = 0;
    const writer = writerWith(fake, {
      whenIdle: async () => {
        passes++;
        // A mitad de la primera pasada llega otro aviso (otra importación).
        if (passes === 1) writer.kick();
      },
    });
    writer.kick();
    await writer.idle();
    expect(passes).toBe(2);
    expect(fake.sentenceCalls).toHaveLength(1);
  });

  it("kick() sin proveedor no hace nada", async () => {
    await loadBook();
    const writer = writerWith(null);
    writer.kick();
    await writer.idle();
    expect(rows()).toEqual([]);
    expect(logs).toEqual([]);
  });

  it("stop() corta la llamada en curso: no guarda nada ni protesta", async () => {
    await loadBook();
    const hanging: AiProvider = {
      id: "fake",
      canSearch: false,
      classify: () => Promise.reject(new Error("no se usa")),
      writeSentence: (_req, signal) =>
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(new AiUnavailableError("TIMEOUT"))),
        ),
    };
    const writer = writerWith(hanging);
    writer.kick();
    await new Promise((r) => setTimeout(r, 20));
    writer.stop();
    await writer.idle();
    expect(rows()).toEqual([]);
    expect(logs).toEqual([]);
    // Parado, no vuelve a arrancar.
    writer.kick();
    await writer.idle();
    expect(await writer.runOnce()).toBeNull();
  });

  it("stop() mientras espera al clasificador: no llega a llamar", async () => {
    await loadBook();
    let release: () => void = () => {};
    const idle = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fake = saying("Va todo bien.");
    const writer = writerWith(fake, { whenIdle: () => idle });
    writer.kick();
    await new Promise((r) => setTimeout(r, 10));
    writer.stop();
    release();
    await writer.idle();
    expect(fake.sentenceCalls).toHaveLength(0);
    expect(rows()).toEqual([]);
  });

  it("stop() justo cuando llega la respuesta: no se guarda", async () => {
    await loadBook();
    let writer: SentenceWriter | undefined;
    const fake = fakeWith(() => {
      writer?.stop();
      return { text: "Va todo bien." };
    });
    writer = writerWith(fake);
    await writer.runOnce();
    expect(rows()).toEqual([]);
  });
});

describe("lo que sale de casa (H3)", () => {
  it("nada del libro llega al proveedor: ni concepto, ni cuenta, ni IBAN, ni el grupo «Boda de Marta»", async () => {
    await loadBook();
    const fake = saying("Va todo bien.");
    await writerWith(fake).runOnce();
    expect(fake.sentenceCalls).toHaveLength(1);
    const call = fake.sentenceCalls[0];
    expect(Object.keys(call ?? {}).sort()).toEqual(["facts", "previous"]);
    const sent = JSON.stringify(fake.sentenceCalls);
    for (const secret of [
      "TALLERES INVENTADOS SL",
      "TALLERES",
      "MERCADONA",
      "NOMINA",
      "Cuenta de Pruebas",
      IBAN,
      "ES00",
      "Boda de Marta",
      "Marta",
    ]) {
      expect(sent).not.toContain(secret);
    }
    // El grupo que más sube es ese, pero la IA solo sabe que es «otro grupo».
    expect(call?.facts.topRise?.group).toBe(OTHER_GROUP);
    expect(sent).not.toMatch(/[A-Z]{2}\d{2}\s?\d{4}/);
  });

  it("lleva los hechos agregados de verdad: gasto, ingreso y cifras permitidas", async () => {
    await loadBook();
    const fake = saying("Va todo bien.");
    await writerWith(fake).runOnce();
    const facts = fake.sentenceCalls[0]?.facts;
    const real = panelFacts(db, now, manifest);
    expect(facts).toMatchObject({
      month: "2026-11",
      day: 7,
      expenseCents: real.expenseCents,
      incomeCents: real.incomeCents,
      numbers: real.numbers,
    });
    expect(facts?.expenseCents).toBe(35000);
  });

  it("también los de las frases anteriores: solo texto de la IA, nunca de respaldo con nombres", async () => {
    await loadBook();
    db.prepare(
      `INSERT INTO panel_sentences (id, day, month, text, source, facts_json, created_at)
       VALUES ('r', '2026-11-06', '2026-11', 'Boda de Marta ya lleva 266 € más.', 'RULES', '{}', ?)`,
    ).run(NOW);
    const fake = saying("Va todo bien.");
    await writerWith(fake).runOnce();
    expect(JSON.stringify(fake.sentenceCalls)).not.toContain("Marta");
  });
});

describe("despertar desde la importación (kickSentence)", () => {
  it("sin escritor registrado no hace nada", () => {
    expect(() => kickSentence(db)).not.toThrow();
  });

  it("importar un extracto despierta al escritor registrado de esa base", async () => {
    const fake = saying("Va todo bien.");
    const writer = writerWith(fake);
    registerSentenceWriter(db, writer);
    await loadBook();
    await writer.idle();
    expect(fake.sentenceCalls).toHaveLength(1);
    expect(rows()).toHaveLength(1);
    // La escribió con los datos ya importados.
    expect(fake.sentenceCalls[0]?.facts.expenseCents).toBe(35000);
  });

  it("otra base no despierta a este escritor", async () => {
    const fake = saying("Va todo bien.");
    registerSentenceWriter(db, writerWith(fake));
    const other = openDb(":memory:");
    kickSentence(other);
    other.close();
    expect(fake.sentenceCalls).toHaveLength(0);
  });
});
