import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { BankConnectorError } from "./connector";
import { amountToCents, EnableBankingConnector, MAX_PAGES } from "./enable-banking";
import { FakeEnableBanking } from "./fake-enable-banking";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const APP_ID = "00000000-0000-4000-8000-0000000000aa";

function setup() {
  const api = new FakeEnableBanking();
  const connector = new EnableBankingConnector({
    appId: APP_ID,
    privateKey,
    fetch: api.fetch,
    nowMs: () => Date.parse("2026-11-05T09:00:00Z"),
  });
  return { api, connector };
}

const errorOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (e: unknown) => e,
  );

describe("EnableBankingConnector", () => {
  it("firma cada llamada con un JWT verificable con la pública", async () => {
    const { api, connector } = setup();
    await connector.listAspsps("ES");
    const token = (api.calls[0]?.headers.authorization ?? "").replace(/^Bearer /, "");
    const [header, payload, signature] = token.split(".") as [string, string, string];
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    expect(verifier.verify(publicKey, Buffer.from(signature, "base64url"))).toBe(true);
    expect(JSON.parse(Buffer.from(header, "base64url").toString()).kid).toBe(APP_ID);
  });

  it("listAspsps da la duración máxima en días y descarta entradas incompletas", async () => {
    const { connector } = setup();
    expect(await connector.listAspsps("ES")).toEqual([
      {
        name: "BBVA",
        country: "ES",
        maxConsentDays: 180,
        logo: "https://logos.example/bbva.png",
        beta: false,
      },
      { name: "Mock ASPSP", country: "ES", maxConsentDays: 90, logo: null, beta: true },
    ]);
  });

  it("startAuth manda access.valid_until, banco, state y redirect", async () => {
    const { api, connector } = setup();
    const { url } = await connector.startAuth({
      aspsp: { name: "BBVA", country: "ES" },
      state: "s".repeat(20),
      redirectUrl: "http://localhost:8787/enable-banking/callback",
      validUntil: "2027-05-04T09:00:00.000Z",
    });
    expect(url).toMatch(/^https:\/\/banco\.example\//);
    expect(api.callsTo("POST", "/auth")[0]?.body).toEqual({
      access: { valid_until: "2027-05-04T09:00:00.000Z" },
      aspsp: { name: "BBVA", country: "ES" },
      state: "s".repeat(20),
      redirect_url: "http://localhost:8787/enable-banking/callback",
      psu_type: "personal",
    });
  });

  it("completeAuth y getSession devuelven la sesión con las cuentas (IBAN sin espacios)", async () => {
    const { api, connector } = setup();
    const session = await connector.completeAuth("codigo");
    expect(session).toEqual({
      sessionId: "sesion-secreta-1",
      status: "AUTHORIZED",
      validUntil: "2027-05-04T07:00:00.000Z",
      accounts: [
        {
          uid: "uid-personal",
          iban: "ES0000000000000000001111",
          name: "Cuenta personal",
          currency: "EUR",
          identificationHash: "huella-uid-personal",
        },
        {
          uid: "uid-tarjeta",
          iban: null,
          name: "Tarjeta",
          currency: "EUR",
          identificationHash: "huella-uid-tarjeta",
        },
      ],
    });
    expect(await connector.getSession(session.sessionId)).toEqual(session);
    await connector.deleteSession(session.sessionId);
    const detailsBefore = api.callsTo("GET", /\/details$/).length;
    expect(await connector.getSession(session.sessionId)).toMatchObject({
      status: "REVOKED",
      accounts: [],
    });
    expect(api.callsTo("GET", /\/details$/)).toHaveLength(detailsBefore);
    const error = await errorOf(connector.getSession("no-existe"));
    expect(error).toMatchObject({ kind: "SESSION_REVOKED" });
  });

  it("une todas las páginas de movimientos con continuation_key", async () => {
    const { api, connector } = setup();
    const many = Array.from({ length: 250 }, (_, i) => ({ entry_reference: `r${i}` }));
    const personal = api.accounts[0];
    if (personal) personal.pages = [many.slice(0, 100), many.slice(100, 200), many.slice(200)];
    const result = (await connector.fetchTransactions("uid-personal", "2026-10-01")) as {
      transactions: unknown[];
    };
    expect(result.transactions).toEqual(many);
    const calls = api.callsTo("GET", "/accounts/uid-personal/transactions");
    expect(calls.map((c) => c.query)).toEqual([
      { date_from: "2026-10-01" },
      { date_from: "2026-10-01", continuation_key: "page-1" },
      { date_from: "2026-10-01", continuation_key: "page-2" },
    ]);
  });

  it("corta si el banco repite la página o no acaba nunca", async () => {
    const loop = new EnableBankingConnector({
      appId: APP_ID,
      privateKey,
      fetch: async () =>
        new Response(JSON.stringify({ transactions: [], continuation_key: "siempre" }), {
          status: 200,
        }),
    });
    expect(await errorOf(loop.fetchTransactions("u", "2026-01-01"))).toMatchObject({
      kind: "BANK",
    });
    let n = 0;
    const endless = new EnableBankingConnector({
      appId: APP_ID,
      privateKey,
      fetch: async () =>
        new Response(JSON.stringify({ transactions: [], continuation_key: `k${n++}` }), {
          status: 200,
        }),
    });
    const error = await errorOf(endless.fetchTransactions("u", "2026-01-01"));
    expect(error).toMatchObject({ kind: "BANK" });
    expect(n).toBe(MAX_PAGES);
  });

  it("manda las cabeceras de usuario presente si se dan", async () => {
    const { api, connector } = setup();
    await connector.fetchTransactions("uid-personal", "2026-10-01", {
      ipAddress: "100.64.0.2",
      userAgent: "finanzas-web",
    });
    expect(api.calls.at(-1)?.headers).toMatchObject({
      "psu-ip-address": "100.64.0.2",
      "psu-user-agent": "finanzas-web",
    });
  });

  it("fetchBalance elige el saldo contable y pasa a céntimos sin float", async () => {
    const { api, connector } = setup();
    const personal = api.accounts[0];
    if (personal) {
      personal.balances = [
        {
          name: "a",
          balance_amount: { currency: "EUR", amount: "99.99" },
          balance_type: "ITAV",
          reference_date: "2026-11-05",
        },
        {
          name: "b",
          balance_amount: { currency: "EUR", amount: "1234.5" },
          balance_type: "CLBD",
          last_change_date_time: "2026-11-04T23:00:00Z",
        },
        {
          name: "c",
          balance_amount: { currency: "USD", amount: "1.00" },
          balance_type: "CLBD",
          reference_date: "2026-11-05",
        },
      ];
    }
    expect(await connector.fetchBalance("uid-personal")).toEqual({
      amountCents: 123450,
      date: "2026-11-04",
      type: "CLBD",
    });
    // Sin fecha (como en la sandbox): el de hoy.
    if (personal) {
      personal.balances = [
        { name: "d", balance_amount: { currency: "EUR", amount: "82.12" }, balance_type: "CLBD" },
      ];
    }
    expect(await connector.fetchBalance("uid-personal")).toEqual({
      amountCents: 8212,
      date: "2026-11-05",
      type: "CLBD",
    });
    if (personal) personal.balances = [];
    expect(await connector.fetchBalance("uid-personal")).toBeNull();
  });

  it("traduce los errores de la API a lenguaje llano", async () => {
    const { api, connector } = setup();
    const cases: Array<[number, string | undefined, string]> = [
      [401, "EXPIRED_SESSION", "SESSION_EXPIRED"],
      [401, "REVOKED_SESSION", "SESSION_REVOKED"],
      [429, "ASPSP_RATE_LIMIT_EXCEEDED", "RATE_LIMITED"],
      [429, undefined, "RATE_LIMITED"],
      [400, "EXPIRED_AUTHORIZATION_CODE", "BANK"],
      [400, "REDIRECT_URI_NOT_ALLOWED", "BANK"],
      [502, "ASPSP_ERROR", "BANK"],
      [401, undefined, "BANK"],
      [500, undefined, "BANK"],
    ];
    for (const [status, code, kind] of cases) {
      api.failNext.set("GET /aspsps", { status, ...(code ? { error: code } : {}) });
      const error = await errorOf(connector.listAspsps("ES"));
      expect(error).toBeInstanceOf(BankConnectorError);
      expect(error).toMatchObject({ kind });
      expect((error as Error).message).not.toContain("fallo inventado");
    }
    const offline = new EnableBankingConnector({
      appId: APP_ID,
      privateKey,
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    expect(await errorOf(offline.listAspsps("ES"))).toMatchObject({ kind: "NETWORK" });
    const garbage = new EnableBankingConnector({
      appId: APP_ID,
      privateKey,
      fetch: async () => new Response("<html>", { status: 200 }),
    });
    expect(await errorOf(garbage.listAspsps("ES"))).toMatchObject({ kind: "BANK" });
  });
});

describe("amountToCents", () => {
  it("convierte texto a céntimos", () => {
    expect(amountToCents("12.30")).toBe(1230);
    expect(amountToCents("-0.01")).toBe(-1);
    expect(amountToCents("7")).toBe(700);
    expect(amountToCents("0.5")).toBe(50);
    expect(amountToCents("-0")).toBe(0);
    expect(amountToCents("1.234")).toBeNull();
    expect(amountToCents("abc")).toBeNull();
  });
});
