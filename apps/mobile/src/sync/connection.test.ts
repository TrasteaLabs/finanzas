import { describe, expect, it } from "vitest";
import { maskToken, normalizeBaseUrl, testConnection } from "./connection";

describe("normalizeBaseUrl y maskToken", () => {
  it("normaliza la dirección", () => {
    expect(normalizeBaseUrl(" https://pc.example.ts.net/ ")).toBe("https://pc.example.ts.net");
    expect(normalizeBaseUrl("pc.example.ts.net")).toBe("https://pc.example.ts.net");
    expect(normalizeBaseUrl("http://192.168.1.5:8787")).toBe("http://192.168.1.5:8787");
  });

  it("rechaza lo que no es una dirección", () => {
    expect(normalizeBaseUrl("")).toBeNull();
    expect(normalizeBaseUrl("ftp://host")).toBeNull();
    expect(normalizeBaseUrl("https://")).toBeNull();
    expect(normalizeBaseUrl("no es una url")).toBeNull();
  });

  it("enmascara el token", () => {
    expect(maskToken("abcdefghijklmnop")).toBe("abcd••••mnop");
    expect(maskToken("corto")).toBe("•••••");
  });
});

describe("testConnection", () => {
  const route =
    (handlers: Record<string, () => Response | Promise<Response>>): typeof fetch =>
    async (input) => {
      const path = new URL(String(input)).pathname;
      const handler = handlers[path];
      if (!handler) throw new TypeError("Network request failed");
      return handler();
    };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const deps = { baseUrl: "https://mi-pc.example.ts.net", token: "t".repeat(40) };

  it("health y estado bien → ok con el aviso de contenido oculto", async () => {
    const result = await testConnection({
      ...deps,
      fetch: route({
        "/health": () => json({ status: "ok" }),
        "/api/ingest/status": () => json({ devices: [], hiddenContentLast30Days: 3 }),
      }),
    });
    expect(result).toEqual({ ok: true, hiddenContentLast30Days: 3, devices: 0 });
  });

  it("dirección inválida", async () => {
    const result = await testConnection({ ...deps, baseUrl: "", fetch: route({}) });
    expect(result).toMatchObject({ ok: false, reason: "NO_ADDRESS" });
  });

  it("sin llegar al servidor", async () => {
    expect(await testConnection({ ...deps, fetch: route({}) })).toMatchObject({
      ok: false,
      reason: "UNREACHABLE",
    });
  });

  it("el servidor responde pero el token no vale", async () => {
    const result = await testConnection({
      ...deps,
      fetch: route({ "/health": () => json({}), "/api/ingest/status": () => json({}, 401) }),
    });
    expect(result).toMatchObject({ ok: false, reason: "UNAUTHORIZED" });
  });

  it("respuesta que no cumple el contrato, o health caído", async () => {
    const bad = await testConnection({
      ...deps,
      fetch: route({ "/health": () => json({}), "/api/ingest/status": () => json({ nada: 1 }) }),
    });
    expect(bad).toMatchObject({ ok: false, reason: "UNEXPECTED" });
    const down = await testConnection({
      ...deps,
      fetch: route({ "/health": () => json({}, 503) }),
    });
    expect(down).toMatchObject({ ok: false, reason: "UNEXPECTED" });
  });
});
