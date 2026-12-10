/**
 * Tests de contrato de los proveedores (encargo 001, H2, H3, H4, H6): el mismo juego pasa con el
 * adaptador de Claude, con la red simulada (ninguna llamada real), y con el falso.
 */
import { toAiMovement } from "@finanzas/categorizer/ai-input";
import { describe, expect, it } from "vitest";
import { createProvider } from "./create";
import { type AiProvider, AiUnavailableError, type ClassifyRequest } from "./provider";
import { ClaudeProvider, DEFAULT_CLAUDE_MODEL } from "./providers/claude";
import { FakeProvider } from "./providers/fake";

const LEAKS = [/[A-Z]{2}\d{2}\s?\d{4}/, /\d{8,}/];

const movement = toAiMovement({
  description: "PAGO ES00 2100 0418 4502 0005 1332 TALLERES INVENTADOS SL REF123456789",
  amountCents: -12345,
});
if (!movement) throw new Error("concepto de prueba vacío");

const request: ClassifyRequest = {
  movement,
  categories: [
    { id: "transporte", name: "Transporte", kind: "EXPENSE" },
    { id: "casa", name: "Casa", kind: "EXPENSE" },
    { id: "suministros", name: "Suministros", parent: "Casa", kind: "EXPENSE" },
    { id: "nomina", name: "Nómina", kind: "INCOME" },
  ],
  allowSearch: true,
};

const ANSWER = {
  categoryId: "transporte",
  confidence: 0.95,
  explanation: '"TALLERES INVENTADOS SL" es un taller mecánico → Transporte',
};

/** Lo que el «mundo» devuelve en cada caso; cada adaptador lo simula a su manera. */
interface Scenario {
  answer?: unknown;
  searches?: string[];
  usage?: { inputTokens: number; outputTokens: number; searchRequests: number };
  /** Claude acaba sin llamar a `record_category`. */
  noRecord?: boolean;
  error?: 401 | 429 | 500 | 503 | 400 | "network";
}

interface Harness {
  provider: AiProvider;
  /** Lo que salió de casa en cada llamada. */
  sent: () => unknown[];
  /** Solo Claude: los cuerpos HTTP enteros. */
  bodies?: () => unknown[];
}

// --- Claude con la red simulada ---------------------------------------------------------------

type Block = Record<string, unknown>;

function message(content: Block[], stop: string, usage: Scenario["usage"]) {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: DEFAULT_CLAUDE_MODEL,
    stop_reason: stop,
    stop_sequence: null,
    content,
    usage: {
      input_tokens: usage?.inputTokens ?? 0,
      output_tokens: usage?.outputTokens ?? 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
      server_tool_use: { web_search_requests: usage?.searchRequests ?? 0, web_fetch_requests: 0 },
    },
  };
}

function searchBlocks(searches: readonly string[]): Block[] {
  return searches.flatMap((query, i) => [
    { type: "server_tool_use", id: `srvtoolu_${i}`, name: "web_search", input: { query } },
    { type: "web_search_tool_result", tool_use_id: `srvtoolu_${i}`, content: [] },
  ]);
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const apiError = (status: number) =>
  json({ type: "error", error: { type: "api_error", message: "simulado" } }, status);

/** `fetch` simulado: devuelve las respuestas en orden y guarda los cuerpos enviados. */
function fakeFetch(responses: Array<() => Response | Promise<Response>>) {
  const bodies: unknown[] = [];
  let i = 0;
  const fn = async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    const next = responses[Math.min(i++, responses.length - 1)];
    if (!next) throw new Error("sin respuesta simulada");
    return next();
  };
  return { fetch: fn as unknown as typeof fetch, bodies };
}

function claudeFor(s: Scenario): Harness {
  const respond = (): Response => {
    if (s.error === "network") throw new TypeError("fetch failed");
    if (s.error !== undefined) return apiError(s.error);
    const record = s.noRecord
      ? [{ type: "text", text: "No sé qué es." }]
      : [{ type: "tool_use", id: "toolu_1", name: "record_category", input: s.answer }];
    return json(
      message(
        [...searchBlocks(s.searches ?? []), ...record],
        s.noRecord ? "end_turn" : "tool_use",
        s.usage,
      ),
    );
  };
  const net = fakeFetch([respond]);
  const provider = new ClaudeProvider({ apiKey: "sk-test", fetch: net.fetch, maxRetries: 0 });
  // Lo que lleva datos: las instrucciones y los mensajes. El resto del cuerpo es configuración
  // fija (el tipo de la herramienta de búsqueda, `web_search_20260209`, ya tiene 8 dígitos).
  const data = (b: unknown) => {
    const { system, messages } = b as { system: unknown; messages: unknown };
    return { system, messages };
  };
  return { provider, sent: () => net.bodies.map(data), bodies: () => net.bodies };
}

function fakeFor(s: Scenario): Harness {
  const errors = { 401: "AUTH", 429: "RATE_LIMIT", 500: "SERVER", 503: "SERVER" } as const;
  const provider = new FakeProvider(() => {
    if (s.error === "network") return { error: new AiUnavailableError("NETWORK") };
    if (s.error === 400) return { error: new AiUnavailableError("HTTP_400") };
    if (s.error !== undefined) return { error: new AiUnavailableError(errors[s.error]) };
    return {
      ...(s.noRecord ? {} : { answer: s.answer }),
      ...(s.searches ? { searches: s.searches } : {}),
      ...(s.usage ? { usage: s.usage } : {}),
    };
  });
  return { provider, sent: () => provider.calls };
}

const adapters: Array<[string, (s: Scenario) => Harness]> = [
  ["claude (red simulada)", claudeFor],
  ["fake", fakeFor],
];

const signal = () => new AbortController().signal;

describe.each(adapters)("contrato de AiProvider: %s", (_, make) => {
  it("devuelve la respuesta sin validar, las búsquedas y el consumo", async () => {
    const usage = { inputTokens: 1200, outputTokens: 150, searchRequests: 1 };
    const h = make({ answer: ANSWER, searches: ["TALLERES INVENTADOS SL"], usage });
    const result = await h.provider.classify(request, signal());
    expect(result.answer).toEqual(ANSWER);
    expect(result.searches).toEqual(["TALLERES INVENTADOS SL"]);
    expect(result.usage).toEqual(usage);
    expect(typeof result.model).toBe("string");
  });

  it("H3: lo que sale de casa es el concepto saneado y las categorías, nada más", async () => {
    const h = make({ answer: ANSWER });
    await h.provider.classify(request, signal());
    const sent = JSON.stringify(h.sent());
    expect(sent).toContain("TALLERES INVENTADOS");
    for (const re of LEAKS) expect(sent).not.toMatch(re);
    expect(sent).not.toContain("ES00");
  });

  it("acabar sin registrar la categoría → respuesta vacía (se tratará como no válida)", async () => {
    const h = make({ noRecord: true });
    const result = await h.provider.classify(request, signal());
    expect(result.answer).toBeUndefined();
  });

  it.each([
    [401, "AUTH"],
    [429, "RATE_LIMIT"],
    [500, "SERVER"],
    [503, "SERVER"],
    [400, "HTTP_400"],
    ["network", "NETWORK"],
  ] as const)("error %s → AiUnavailableError %s", async (error, code) => {
    const h = make({ error });
    const failure = await h.provider.classify(request, signal()).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(AiUnavailableError);
    expect((failure as AiUnavailableError).code).toBe(code);
  });

  it("tiempo agotado (señal abortada) → AiUnavailableError TIMEOUT", async () => {
    const h = make({ answer: ANSWER });
    const failure = await h.provider
      .classify(request, AbortSignal.abort())
      .catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(AiUnavailableError);
    expect((failure as AiUnavailableError).code).toBe("TIMEOUT");
  });
});

describe("adaptador de Claude: la petición", () => {
  it("modelo, esfuerzo, herramientas y tool_choice del plan", async () => {
    const h = claudeFor({ answer: ANSWER });
    await h.provider.classify(request, signal());
    const body = h.bodies?.()[0] as Record<string, unknown>;
    expect(body.model).toBe("claude-sonnet-5-5");
    expect(body.max_tokens).toBe(8000);
    expect(body.output_config).toEqual({ effort: "medium" });
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.tool_choice).toEqual({ type: "auto" });
    const tools = body.tools as Array<Record<string, unknown>>;
    expect(tools[0]).toMatchObject({
      type: "web_search_20260209",
      name: "web_search",
      max_uses: 2,
    });
    expect(tools[1]).toMatchObject({ name: "record_category", strict: true });
    const system = body.system as Array<Record<string, unknown>>;
    // Instrucciones y catálogo, cacheados juntos (el corte va en el último bloque).
    expect(system).toHaveLength(2);
    expect(system[1]?.cache_control).toEqual({ type: "ephemeral" });
    // Son estables: ni fechas ni datos del movimiento.
    for (const block of system) {
      expect(String(block.text)).not.toContain("TALLERES INVENTADOS SL");
      expect(String(block.text)).not.toMatch(/20\d\d-\d\d/);
    }
  });

  it("un corte por max_tokens o una negativa se devuelven como `stop`", async () => {
    for (const stop of ["max_tokens", "refusal"] as const) {
      const net = fakeFetch([() => json(message([], stop, undefined))]);
      const provider = new ClaudeProvider({ apiKey: "k", fetch: net.fetch, maxRetries: 0 });
      const result = await provider.classify(request, signal());
      expect(result.stop).toBe(stop);
      expect(result.answer).toBeUndefined();
    }
    const ok = await claudeFor({ answer: ANSWER }).provider.classify(request, signal());
    expect(ok.stop).toBeUndefined();
  });

  it("un ingreso solo ve categorías de ingreso", async () => {
    const h = claudeFor({ answer: ANSWER });
    const income = { ...request, movement: { ...movement, direction: "INCOME" as const } };
    await h.provider.classify(income, signal());
    const sent = JSON.stringify(h.sent());
    expect(sent).toContain("nomina");
    expect(sent).not.toContain("transporte:");
  });

  it("sin permiso de búsqueda no manda la herramienta de búsqueda", async () => {
    const h = claudeFor({ answer: ANSWER });
    await h.provider.classify({ ...request, allowSearch: false }, signal());
    const body = h.bodies?.()[0] as { tools: Array<{ name: string }> };
    expect(body.tools.map((t) => t.name)).toEqual(["record_category"]);
  });

  it("con otro AI_MODEL usa ese modelo", async () => {
    const net = fakeFetch([() => json(message([], "end_turn", undefined))]);
    const p = new ClaudeProvider({ apiKey: "k", model: "claude-otro", fetch: net.fetch });
    await p.classify(request, signal());
    expect((net.bodies[0] as { model: string }).model).toBe("claude-otro");
  });
});

describe("adaptador de Claude: la respuesta", () => {
  it("pause_turn → reanuda una vez con la respuesta parcial y suma consumo y búsquedas", async () => {
    const usage = { inputTokens: 100, outputTokens: 10, searchRequests: 1 };
    const net = fakeFetch([
      () => json(message(searchBlocks(["TALLERES INVENTADOS SL"]), "pause_turn", usage)),
      () =>
        json(
          message(
            [
              ...searchBlocks(["TALLERES INVENTADOS GETAFE"]),
              { type: "tool_use", id: "t", name: "record_category", input: ANSWER },
            ],
            "tool_use",
            usage,
          ),
        ),
    ]);
    const p = new ClaudeProvider({ apiKey: "k", fetch: net.fetch, maxRetries: 0 });
    const result = await p.classify(request, signal());
    expect(net.bodies).toHaveLength(2);
    const second = net.bodies[1] as { messages: Array<{ role: string }> };
    expect(second.messages.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(result.answer).toEqual(ANSWER);
    expect(result.searches).toEqual(["TALLERES INVENTADOS SL", "TALLERES INVENTADOS GETAFE"]);
    expect(result.usage).toEqual({ inputTokens: 200, outputTokens: 20, searchRequests: 2 });
  });

  it("dos pause_turn seguidos → respuesta vacía (no válida), sin una tercera llamada", async () => {
    const net = fakeFetch([() => json(message([], "pause_turn", undefined))]);
    const p = new ClaudeProvider({ apiKey: "k", fetch: net.fetch, maxRetries: 0 });
    const result = await p.classify(request, signal());
    expect(net.bodies).toHaveLength(2);
    expect(result.answer).toBeUndefined();
  });

  it("cuenta como entrada los tokens leídos y escritos en caché", async () => {
    const m = message(
      [{ type: "tool_use", id: "t", name: "record_category", input: ANSWER }],
      "tool_use",
      { inputTokens: 10, outputTokens: 5, searchRequests: 0 },
    );
    m.usage.cache_creation_input_tokens = 100;
    m.usage.cache_read_input_tokens = 1000;
    const net = fakeFetch([() => json(m)]);
    const p = new ClaudeProvider({ apiKey: "k", fetch: net.fetch });
    const result = await p.classify(request, signal());
    expect(result.usage.inputTokens).toBe(1110);
  });

  it("una búsqueda sin texto de consulta no se apunta; otra herramienta no es la respuesta", async () => {
    const net = fakeFetch([
      () =>
        json(
          message(
            [
              { type: "server_tool_use", id: "s", name: "web_search", input: {} },
              { type: "tool_use", id: "t", name: "otra", input: ANSWER },
            ],
            "tool_use",
            undefined,
          ),
        ),
    ]);
    const p = new ClaudeProvider({ apiKey: "k", fetch: net.fetch });
    const result = await p.classify(request, signal());
    expect(result.searches).toEqual([]);
    expect(result.answer).toBeUndefined();
  });

  it("tiempo agotado del propio adaptador → TIMEOUT", async () => {
    const hang = (async (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      })) as unknown as typeof fetch;
    const p = new ClaudeProvider({ apiKey: "k", fetch: hang, maxRetries: 0, timeoutMs: 20 });
    const failure = await p.classify(request, signal()).catch((e: unknown) => e);
    expect((failure as AiUnavailableError).code).toBe("TIMEOUT");
  });

  it("un error que no es del SDK no se disfraza", async () => {
    const boom = (async () => {
      throw new RangeError("otro fallo");
    }) as unknown as typeof fetch;
    const p = new ClaudeProvider({ apiKey: "k", fetch: boom, maxRetries: 0 });
    const failure = await p.classify(request, signal()).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(AiUnavailableError);
  });
});

describe("FakeProvider", () => {
  it("sin búsqueda permitida no devuelve búsquedas", async () => {
    const p = new FakeProvider(() => ({ answer: ANSWER, searches: ["x"] }), { canSearch: false });
    expect(p.canSearch).toBe(false);
    const result = await p.classify(request, signal());
    expect(result.searches).toEqual([]);
    expect(result.usage.searchRequests).toBe(0);
  });
});

describe("createProvider (AI_PROVIDER)", () => {
  it("por defecto, Claude con Sonnet 5.5 si hay clave", () => {
    const p = createProvider({ ANTHROPIC_API_KEY: "sk-test" });
    expect(p).toBeInstanceOf(ClaudeProvider);
    expect((p as ClaudeProvider).model).toBe("claude-sonnet-5-5");
  });

  it("AI_MODEL cambia el modelo", () => {
    const p = createProvider({ AI_PROVIDER: "claude", ANTHROPIC_API_KEY: "k", AI_MODEL: "m2" });
    expect((p as ClaudeProvider).model).toBe("m2");
  });

  it("sin clave, o con none, no hay IA", () => {
    expect(createProvider({})).toBeNull();
    expect(createProvider({ ANTHROPIC_API_KEY: "  " })).toBeNull();
    expect(createProvider({ AI_PROVIDER: "none", ANTHROPIC_API_KEY: "k" })).toBeNull();
  });
});
