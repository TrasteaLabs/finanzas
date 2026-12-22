import { describe, expect, it } from "vitest";
import { createReviewClient } from "./client";
import { categories, correction, entry, review, transfer } from "./fixtures";

type Call = { url: string; init: RequestInit };

function fakeFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    const call = { url, init };
    calls.push(call);
    return respond(call);
  }) as unknown as typeof fetch;
  return { calls, impl };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const client = (f: typeof fetch, over: { baseUrl?: string; token?: string } = {}) =>
  createReviewClient({
    baseUrl: over.baseUrl ?? "https://mi-pc.example.ts.net/",
    token: over.token ?? "secreto",
    fetch: f,
  });

describe("cliente de revisión", () => {
  it("pide la cola con token y mes, y valida la respuesta", async () => {
    const f = fakeFetch(() => json(review));
    const r = await client(f.impl).loadReview("2026-10");
    expect(r.ok && r.data.months).toHaveLength(2);
    expect(f.calls[0]?.url).toBe("https://mi-pc.example.ts.net/api/review?month=2026-10");
    const headers = (f.calls[0]?.init ?? {}).headers as Record<string, string>;
    expect(headers.authorization).toBe("Bearer secreto");
  });

  it("sin mes no manda parámetro; matches y notifications ausentes valen []", async () => {
    const { matches: _m, notifications: _n, ...old } = review;
    const f = fakeFetch(() => json(old));
    const r = await client(f.impl).loadReview();
    expect(f.calls[0]?.url).toBe("https://mi-pc.example.ts.net/api/review");
    expect(r.ok && r.data.matches).toEqual([]);
  });

  it("carga las categorías", async () => {
    const r = await client(fakeFetch(() => json(categories)).impl).loadCategories();
    expect(r.ok && r.data.categories).toHaveLength(3);
  });

  it("corrige un grupo: ruta, cuerpo y respuesta", async () => {
    const f = fakeFetch(() => json(correction));
    const r = await client(f.impl).correct("e 1", "super");
    expect(r.ok && r.data.ruleCreated).toBe(true);
    expect(f.calls[0]?.url).toContain("/api/review/e%201/correct");
    expect(f.calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(f.calls[0]?.init.body))).toEqual({
      categoryId: "super",
      applyToGroup: true,
    });
  });

  it("cada acción llama a su ruta", async () => {
    const f = fakeFetch(({ url }) => {
      if (url.includes("/transfers/")) return json(transfer);
      if (url.endsWith("/ignore") && url.includes("/notifications/")) return json({ ok: true });
      if (url.includes("/api/undo/")) return json({ ok: true });
      if (url.endsWith("/ignore")) return json({ entry: null });
      return json({ entry: entry("e1", "x", -1) });
    });
    const c = client(f.impl);
    const results = [
      await c.confirmEntry("e1"),
      await c.ignoreEntry("e1"),
      await c.confirmTransfer("t1"),
      await c.rejectTransfer("t1"),
      await c.confirmMatch("m1"),
      await c.rejectMatch("m1"),
      await c.ignoreNotification("n1"),
      await c.undo("u1"),
    ];
    expect(results.every((r) => r.ok)).toBe(true);
    expect(f.calls.map((c) => new URL(c.url).pathname)).toEqual([
      "/api/review/e1/confirm",
      "/api/review/e1/ignore",
      "/api/review/transfers/t1/confirm",
      "/api/review/transfers/t1/reject",
      "/api/review/matches/m1/confirm",
      "/api/review/matches/m1/reject",
      "/api/review/notifications/n1/ignore",
      "/api/undo/u1",
    ]);
    expect(f.calls.every((c) => c.init.method === "POST" && c.init.body === undefined)).toBe(true);
  });

  it("401 → UNAUTHORIZED", async () => {
    const r = await client(fakeFetch(() => json({ error: "x" }, 401)).impl).loadReview();
    expect(!r.ok && r.error.kind).toBe("UNAUTHORIZED");
  });

  it("409 → REJECTED con la frase del servidor", async () => {
    const f = fakeFetch(() => json({ error: "Ese movimiento ya está revisado." }, 409));
    const r = await client(f.impl).confirmEntry("e1");
    expect(!r.ok && r.error).toMatchObject({
      kind: "REJECTED",
      status: 409,
      message: "Ese movimiento ya está revisado.",
    });
  });

  it("un error sin cuerpo entendible da una frase genérica", async () => {
    const r = await client(
      fakeFetch(() => new Response("boom", { status: 500 })).impl,
    ).loadReview();
    expect(!r.ok && r.error.message).toBe("Error 500 del servidor.");
  });

  it("sin red → OFFLINE", async () => {
    const f = fakeFetch(() => {
      throw new TypeError("Network request failed");
    });
    const r = await client(f.impl).loadReview();
    expect(!r.ok && r.error.kind).toBe("OFFLINE");
  });

  it("una respuesta que no cumple el esquema → INVALID", async () => {
    const r = await client(fakeFetch(() => json({ uncategorized: 3 })).impl).loadReview();
    expect(!r.ok && r.error.kind).toBe("INVALID");
  });

  it("sin dirección o sin token no llama a nada", async () => {
    const f = fakeFetch(() => json(review));
    const a = await client(f.impl, { token: "" }).loadReview();
    const b = await client(f.impl, { baseUrl: "" }).loadReview();
    expect(!a.ok && a.error.kind).toBe("NOT_CONFIGURED");
    expect(!b.ok && b.error.kind).toBe("NOT_CONFIGURED");
    expect(f.calls).toHaveLength(0);
  });
});
