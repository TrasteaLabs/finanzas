/**
 * Encargo 021: cualquier banco de la lista de Enable Banking, dos conexiones del mismo banco y
 * cuentas sin pareja asociadas a mano o dadas de alta. Todo con la API falsa (datos inventados).
 */
import { generateKeyPairSync } from "node:crypto";
import { BankAspspsResponse, BankStatusResponse } from "@finanzas/schema/api";
import { describe, expect, it, vi } from "vitest";
import { openDb } from "../db/db";
import { createApp } from "../server/app";
import { TOKEN, testManifest } from "../server/test-support";
import { EnableBankingConnector } from "./enable-banking";
import { FakeEnableBanking } from "./fake-enable-banking";
import { ASPSP_CACHE_MS, accountRef, BankService, linkBankAccountByIban } from "./service";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const REDIRECT = "http://localhost:8787/enable-banking/callback";
const START = Date.parse("2026-11-05T09:00:00.000Z");

function manifest() {
  const m = testManifest({ a: [], b: [] });
  const a = m.accounts[0];
  if (a) a.iban = "ES0000000000000000001111";
  return m;
}

function setup() {
  const db = openDb(":memory:");
  const api = new FakeEnableBanking();
  let clock = START;
  const now = () => new Date(clock).toISOString();
  let n = 0;
  const logs: string[] = [];
  const bank = new BankService({
    db,
    connector: new EnableBankingConnector({
      appId: "app-id",
      privateKey,
      fetch: api.fetch,
      nowMs: () => clock,
    }),
    redirectUrl: REDIRECT,
    manifest: manifest(),
    now,
    newState: () => `estado-secreto-${String(++n).padStart(4, "0")}`,
    log: (line) => logs.push(line),
  });
  const app = createApp({ db, token: TOKEN, manifest: manifest(), now, bank });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const status = async () => BankStatusResponse.parse((await call("GET", "/api/bank/status")).body);
  const lastState = () =>
    (api.callsTo("POST", "/auth").at(-1)?.body as { state?: string } | undefined)?.state ?? "";
  /** Vuelve del banco con el último `state`. */
  const callback = () =>
    app.request(
      `/enable-banking/callback?${new URLSearchParams({ state: lastState(), code: `c-${n}` })}`,
    );
  /** Conecta un banco de la lista y vuelve con un `code`. */
  const connect = async (name: string, label?: string) => {
    const res = await call("POST", "/api/bank/connect", {
      client: "WEB",
      name,
      country: "ES",
      ...(label ? { label } : {}),
    });
    expect(res.status).toBe(200);
    return callback();
  };
  return {
    db,
    api,
    bank,
    call,
    status,
    connect,
    callback,
    lastState,
    logs,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("GET /api/bank/aspsps", () => {
  it("da la lista del país ordenada, con logo y beta, y la guarda un día", async () => {
    const t = setup();
    const res = await t.call("GET", "/api/bank/aspsps?country=ES");
    expect(res.status).toBe(200);
    const list = BankAspspsResponse.parse(res.body);
    expect(list).toEqual({
      country: "ES",
      aspsps: [
        {
          name: "BBVA",
          country: "ES",
          logo: "https://logos.example/bbva.png",
          maxConsentDays: 180,
          beta: false,
        },
        { name: "Mock ASPSP", country: "ES", logo: null, maxConsentDays: 90, beta: true },
      ],
      fetchedAt: new Date(START).toISOString(),
      stale: false,
    });
    // Sin país, España.
    expect((await t.call("GET", "/api/bank/aspsps")).status).toBe(200);
    t.advance(ASPSP_CACHE_MS - 1);
    expect((await t.call("GET", "/api/bank/aspsps?country=ES")).status).toBe(200);
    expect(t.api.callsTo("GET", "/aspsps")).toHaveLength(1);
    t.advance(1);
    await t.call("GET", "/api/bank/aspsps?country=ES");
    expect(t.api.callsTo("GET", "/aspsps")).toHaveLength(2);
  });

  it("si Enable Banking no contesta: la guardada, marcada como vieja; sin ninguna, error", async () => {
    const t = setup();
    t.api.failNext.set("GET /aspsps", { status: 500 });
    const first = await t.call("GET", "/api/bank/aspsps?country=ES");
    expect(first.status).toBe(502);
    expect(first.body.error).toMatch(/Enable Banking/);
    expect((await t.call("GET", "/api/bank/aspsps?country=ES")).body.stale).toBe(false);
    t.advance(ASPSP_CACHE_MS);
    t.api.failNext.set("GET /aspsps", { status: 500 });
    const stale = BankAspspsResponse.parse((await t.call("GET", "/api/bank/aspsps")).body);
    expect(stale.stale).toBe(true);
    expect(stale.aspsps).toHaveLength(2);
    expect(stale.fetchedAt).toBe(new Date(START).toISOString());
  });

  it("otro país pide su lista; un país que no existe da 400", async () => {
    const t = setup();
    await t.call("GET", "/api/bank/aspsps?country=PT");
    expect(t.api.callsTo("GET", "/aspsps")[0]?.query).toEqual({ country: "PT" });
    expect((await t.call("GET", "/api/bank/aspsps?country=XX")).status).toBe(400);
    expect((await t.call("GET", "/api/bank/aspsps?country=es")).status).toBe(400);
  });
});

describe("POST /api/bank/connect", () => {
  it("conecta cualquier banco de la lista; uno que no está da 404", async () => {
    const t = setup();
    expect((await t.connect("Mock ASPSP")).status).toBe(200);
    expect(t.api.callsTo("POST", "/auth")[0]?.body).toMatchObject({
      aspsp: { name: "Mock ASPSP", country: "ES" },
    });
    const { connections } = await t.status();
    expect(connections).toMatchObject([{ aspsp: "mock-aspsp", name: "Mock ASPSP", label: null }]);
    const res = await t.call("POST", "/api/bank/connect", {
      client: "WEB",
      name: "Banco Inventado",
      country: "ES",
    });
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/no está en la lista/);
    expect(t.api.callsTo("POST", "/auth")).toHaveLength(1);
  });

  it("cuerpo mal formado 400; sin clave 400", async () => {
    const t = setup();
    expect((await t.call("POST", "/api/bank/connect", { client: "WEB" })).status).toBe(400);
    const db = openDb(":memory:");
    const app = createApp({
      db,
      token: TOKEN,
      bank: new BankService({ db, connector: undefined, redirectUrl: REDIRECT, now: () => "" }),
    });
    const res = await app.request("/api/bank/connect", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ client: "WEB", name: "BBVA", country: "ES" }),
    });
    expect(res.status).toBe(400);
  });

  it("dos conexiones del mismo banco: la segunda no pisa la sesión ni las cuentas de la primera", async () => {
    const t = setup();
    await t.connect("BBVA");
    const first = t.bank.sessionFor("bbva");
    expect(first?.accounts.find((a) => a.uid === "uid-personal")?.accountId).toBe("a");

    // La otra persona: su banco devuelve su cuenta y la compartida (mismo IBAN que `a`).
    t.api.accounts = [
      { uid: "uid-otra", iban: "ES0000000000000000002222", name: "Cuenta de Noa" },
      { uid: "uid-compartida", iban: "ES0000000000000000001111", name: "Compartida" },
    ];
    await t.connect("BBVA", "de Noa");
    // La sesión de la primera sigue viva y con sus cuentas.
    expect(t.bank.sessionFor("bbva")).toEqual(first);
    expect(t.api.callsTo("DELETE", /^\/sessions\//)).toHaveLength(0);
    const second = t.bank.sessionFor("bbva-2");
    expect(second?.sessionId).not.toBe(first?.sessionId);
    // La compartida ya está asociada en la primera: aquí queda sin pareja (no entra dos veces).
    expect(second?.accounts.map((a) => a.accountId)).toEqual([null, null]);
    const { connections } = await t.status();
    expect(connections.map((c) => [c.aspsp, c.name, c.label])).toEqual([
      ["bbva", "BBVA", null],
      ["bbva-2", "BBVA", "de Noa"],
    ]);

    // Desconectar la segunda no toca la primera.
    expect((await t.call("DELETE", "/api/bank/bbva-2")).status).toBe(200);
    expect(t.bank.sessionFor("bbva")).toEqual(first);
    expect((await t.status()).connections.map((c) => c.aspsp)).toEqual(["bbva"]);
  });

  it("una autorización en marcha con un banco bloquea otra del mismo banco (409), no la de otro", async () => {
    const t = setup();
    const body = { client: "WEB", name: "BBVA", country: "ES" };
    expect((await t.call("POST", "/api/bank/connect", body)).status).toBe(200);
    const again = await t.call("POST", "/api/bank/connect", body);
    expect(again.status).toBe(409);
    expect(
      (await t.call("POST", "/api/bank/connect", { ...body, name: "Mock ASPSP" })).status,
    ).toBe(200);
    expect((await t.status()).authorizing.map((a) => a.name)).toEqual(["BBVA", "Mock ASPSP"]);
    // Pasados los 15 minutos, se puede empezar otra; la nueva lleva su propio identificador.
    t.advance(15 * 60 * 1000);
    expect((await t.call("POST", "/api/bank/connect", body)).status).toBe(200);
  });

  it("otra alta del mismo banco mientras se espera a Enable Banking no pisa la que está volviendo", async () => {
    const t = setup();
    await t.connect("BBVA");
    const body = { client: "WEB", name: "BBVA", country: "ES" };
    expect((await t.call("POST", "/api/bank/connect", { ...body, label: "de Noa" })).status).toBe(
      200,
    );
    let release = () => {};
    t.api.sessionGate = new Promise<void>((r) => {
      release = r;
    });
    const volviendo = t.callback();
    await vi.waitFor(() => expect(t.api.callsTo("POST", "/sessions")).toHaveLength(2));
    // La vuelta ya está usada y Enable Banking aún no ha contestado: la nueva lleva otro nombre.
    expect((await t.call("POST", "/api/bank/connect", body)).status).toBe(200);
    t.api.sessionGate = null;
    release();
    expect((await volviendo).status).toBe(200);
    expect((await t.callback()).status).toBe(200);
    const { connections } = await t.status();
    expect(connections.map((c) => [c.aspsp, c.label])).toEqual([
      ["bbva", null],
      ["bbva-2", "de Noa"],
      ["bbva-3", null],
    ]);
    expect(t.api.callsTo("DELETE", /^\/sessions\//)).toHaveLength(0);
  });

  it("renovar la segunda conexión conserva su nombre y no toca la primera", async () => {
    const t = setup();
    await t.connect("BBVA");
    await t.connect("BBVA", "de Noa");
    const first = t.bank.sessionFor("bbva");
    const res = await t.call("POST", "/api/bank/bbva-2/authorize", { client: "WEB" });
    expect(res.status).toBe(200);
    expect((await t.callback()).status).toBe(200);
    expect(t.bank.sessionFor("bbva")).toEqual(first);
    expect((await t.status()).connections.find((c) => c.aspsp === "bbva-2")?.label).toBe("de Noa");
  });
});

describe("POST /api/bank/:aspsp/accounts/:ref/link", () => {
  it("asocia una cuenta sin pareja (sin IBAN), la conserva al renovar y se puede desasociar", async () => {
    const t = setup();
    await t.connect("BBVA");
    const tarjeta = accountRef("uid-tarjeta");
    const link = (accountId: string | null, ref = tarjeta) =>
      t.call("POST", `/api/bank/bbva/accounts/${ref}/link`, { accountId });
    expect((await link("b")).status).toBe(200);
    let [c] = (await t.status()).connections;
    expect(c?.accounts).toEqual([
      { ref: accountRef("uid-personal"), accountId: "a", name: "Cuenta A", ibanLast4: "1111" },
      { ref: tarjeta, accountId: "b", name: "Cuenta B", ibanLast4: null },
    ]);
    expect(c?.unlinkedAccounts).toEqual([]);
    expect(
      t.bank.sessionFor("bbva")?.accounts.find((a) => a.uid === "uid-tarjeta")?.accountId,
    ).toBe("b");

    // Al renovar, el banco da otro uid a la misma tarjeta (misma huella): sigue asociada.
    t.api.accounts = [
      { uid: "uid-personal", iban: "ES00 0000 0000 0000 0000 1111", name: "Cuenta personal" },
      { uid: "uid-tarjeta-nuevo", hash: "uid-tarjeta", iban: null, name: "Tarjeta" },
    ];
    expect((await t.call("POST", "/api/bank/bbva/authorize", { client: "WEB" })).status).toBe(200);
    expect((await t.callback()).status).toBe(200);
    [c] = (await t.status()).connections;
    expect(c?.accounts.map((a) => a.accountId)).toEqual(["a", "b"]);

    // Desasociar.
    const newRef = accountRef("uid-tarjeta-nuevo");
    expect((await link(null, newRef)).status).toBe(200);
    [c] = (await t.status()).connections;
    expect(c?.unlinkedAccounts).toEqual([{ ref: newRef, name: "Tarjeta", ibanLast4: null }]);
  });

  it("una cuenta desasociada a mano no se vuelve a asociar sola por IBAN, ni al renovar", async () => {
    const t = setup();
    await t.connect("BBVA");
    const personal = accountRef("uid-personal");
    const link = (accountId: string | null) =>
      t.call("POST", `/api/bank/bbva/accounts/${personal}/link`, { accountId });
    expect((await link(null)).status).toBe(200);
    expect((await t.call("POST", "/api/bank/bbva/authorize", { client: "WEB" })).status).toBe(200);
    expect((await t.callback()).status).toBe(200);
    let [c] = (await t.status()).connections;
    expect(c?.accounts.find((a) => a.ref === personal)).toBeUndefined();
    expect(linkBankAccountByIban(t.db, "b", "ES0000000000000000001111")).toBe(false);
    // Asociada otra vez a mano, vuelve a ser como cualquiera.
    expect((await link("a")).status).toBe(200);
    [c] = (await t.status()).connections;
    expect(c?.accounts.find((a) => a.ref === personal)?.accountId).toBe("a");
  });

  it("una cuenta del libro solo con una del banco; cuenta o referencia desconocidas, 404", async () => {
    const t = setup();
    await t.connect("BBVA");
    const tarjeta = accountRef("uid-tarjeta");
    const taken = await t.call("POST", `/api/bank/bbva/accounts/${tarjeta}/link`, {
      accountId: "a",
    });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatch(/ya está asociada/);
    expect(
      (await t.call("POST", `/api/bank/bbva/accounts/${tarjeta}/link`, { accountId: "zzz" }))
        .status,
    ).toBe(404);
    expect(
      (await t.call("POST", "/api/bank/bbva/accounts/nada/link", { accountId: "b" })).status,
    ).toBe(404);
    expect(
      (await t.call("POST", `/api/bank/otro/accounts/${tarjeta}/link`, { accountId: "b" })).status,
    ).toBe(404);
    expect(
      (await t.call("POST", `/api/bank/bbva/accounts/${tarjeta}/link`, { accountId: "" })).status,
    ).toBe(400);
    // Volver a asociar la misma a la que ya tiene no es un conflicto.
    const personal = accountRef("uid-personal");
    expect(
      (await t.call("POST", `/api/bank/bbva/accounts/${personal}/link`, { accountId: "a" })).status,
    ).toBe(200);
  });

  it("dar de alta una cuenta con el IBAN de una sin pareja la asocia sola", async () => {
    const t = setup();
    t.api.accounts = [{ uid: "uid-nueva", iban: "ES0000000000000000009999", name: "Cuenta nueva" }];
    await t.connect("BBVA");
    expect((await t.status()).connections[0]?.unlinkedAccounts).toHaveLength(1);
    const created = await t.call("POST", "/api/accounts", {
      template: "other",
      name: "Ahorro inventado",
      iban: "ES0000000000000000009999",
      opening: { kind: "CUTOFF", balanceAsOf: "2026-11-01", balanceCents: 0 },
    });
    expect(created.status).toBe(201);
    const [c] = (await t.status()).connections;
    expect(c?.unlinkedAccounts).toEqual([]);
    expect(c?.accounts.map((a) => a.name)).toEqual(["Ahorro inventado"]);
  });
});
