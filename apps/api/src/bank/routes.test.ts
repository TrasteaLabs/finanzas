import { generateKeyPairSync } from "node:crypto";
import { BankStatusResponse } from "@finanzas/schema/api";
import { describe, expect, it } from "vitest";
import { openDb } from "../db/db";
import { createApp } from "../server/app";
import { rowCounts, TOKEN, testManifest } from "../server/test-support";
import { BankConnectorError } from "./connector";
import { EnableBankingConnector } from "./enable-banking";
import { FakeEnableBanking } from "./fake-enable-banking";
import { AUTH_TTL_MS, accountRef, BankService } from "./service";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const REDIRECT = "http://localhost:8787/enable-banking/callback";
const START = Date.parse("2026-11-05T09:00:00.000Z");

const deferred = () => {
  let resolve = () => {};
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

/** Manifiesto de prueba con IBAN en la cuenta `a` (coincide con `uid-personal` de la API falsa). */
function manifest() {
  const m = testManifest({ a: [], b: [] });
  const a = m.accounts[0];
  if (a) a.iban = "ES0000000000000000001111";
  return m;
}

function setup(options: { configured?: boolean } = {}) {
  const db = openDb(":memory:");
  const api = new FakeEnableBanking();
  let clock = START;
  const now = () => new Date(clock).toISOString();
  const logs: string[] = [];
  const log = (line: string) => logs.push(line);
  let n = 0;
  const bank = new BankService({
    db,
    connector:
      options.configured === false
        ? undefined
        : new EnableBankingConnector({
            appId: "app-id",
            privateKey,
            fetch: api.fetch,
            nowMs: () => clock,
          }),
    redirectUrl: REDIRECT,
    manifest: manifest(),
    now,
    newState: () => `estado-secreto-${String(++n).padStart(4, "0")}`,
    log,
  });
  const app = createApp({ db, token: TOKEN, manifest: manifest(), now, log, bank });
  const auth = { authorization: `Bearer ${TOKEN}` };
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { ...auth, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const callback = async (query: Record<string, string>): Promise<Response> =>
    app.request(`/enable-banking/callback?${new URLSearchParams(query)}`);
  const status = async () => BankStatusResponse.parse((await call("GET", "/api/bank/status")).body);
  const authorize = (client: "MOBILE" | "WEB" = "MOBILE") =>
    call("POST", "/api/bank/bbva/authorize", { client });
  /** `state` que el servidor mandó en la última llamada a `/auth`. */
  const lastState = () =>
    (api.callsTo("POST", "/auth").at(-1)?.body as { state?: string } | undefined)?.state ?? "";
  return {
    db,
    api,
    bank,
    app,
    logs,
    call,
    callback,
    status,
    authorize,
    lastState,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

/** Autoriza y vuelve del banco con un `code`. */
async function connect(t: ReturnType<typeof setup>, client: "MOBILE" | "WEB" = "MOBILE") {
  expect((await t.authorize(client)).status).toBe(200);
  return t.callback({ state: t.lastState(), code: `codigo-secreto-${t.api.calls.length}` });
}

describe("POST /api/bank/:aspsp/authorize", () => {
  it("devuelve la URL del banco y pide el permiso por el máximo del banco (180 días menos 1 h)", async () => {
    const t = setup();
    const res = await t.authorize();
    expect(res.status).toBe(200);
    expect(res.body.url).toMatch(/^https:\/\/banco\.example\//);
    const body = t.api.callsTo("POST", "/auth")[0]?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      access: { valid_until: new Date(START + 180 * 86_400_000 - 3_600_000).toISOString() },
      aspsp: { name: "BBVA", country: "ES" },
      redirect_url: REDIRECT,
    });
    // Aún sin conexión: sale aparte, en `authorizing`.
    expect((await t.status()).authorizing).toEqual([
      { name: "BBVA", country: "ES", since: new Date(START).toISOString() },
    ]);
  });

  it("dos authorize simultáneos al mismo banco: una sola llamada a /auth y el otro 409", async () => {
    const t = setup();
    const gate = deferred();
    t.api.authGate = gate.promise;
    const first = t.authorize("MOBILE");
    const second = t.authorize("WEB");
    const loser = await second;
    gate.resolve();
    const winner = await first;
    expect(winner.status).toBe(200);
    expect(loser.status).toBe(409);
    expect(loser.body.error).toMatch(/Ya hay una autorización en marcha con BBVA desde las 10:00/);
    expect(t.api.callsTo("POST", "/auth")).toHaveLength(1);
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM bank_auth_requests").get()).toEqual({ n: 1 });
  });

  it("pasados 15 min o tras volver del banco se puede autorizar otra vez", async () => {
    const t = setup();
    await t.authorize();
    t.advance(14 * 60_000);
    expect((await t.authorize()).status).toBe(409);
    t.advance(60_000);
    expect((await t.authorize()).status).toBe(200);
    await t.callback({ state: t.lastState(), error: "access_denied" });
    expect((await t.authorize()).status).toBe(200);
  });

  it("si Enable Banking falla, 502 en lenguaje llano y no queda autorización en marcha", async () => {
    const t = setup();
    t.api.failNext.set("POST /auth", { status: 400, error: "REDIRECT_URI_NOT_ALLOWED" });
    const res = await t.authorize();
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/dirección de vuelta/);
    expect((await t.status()).authorizing).toEqual([]);
    expect((await t.authorize()).status).toBe(200);
  });

  it("banco desconocido 404, banco mal escrito o cuerpo malo 400", async () => {
    const t = setup();
    expect((await t.call("POST", "/api/bank/ing/authorize", { client: "WEB" })).status).toBe(404);
    expect((await t.call("POST", "/api/bank/BBVA/authorize", { client: "WEB" })).status).toBe(400);
    expect((await t.call("POST", "/api/bank/bbva/authorize", { client: "PC" })).status).toBe(400);
    const res = await t.app.request("/api/bank/bbva/authorize", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}` },
      body: "{",
    });
    expect(res.status).toBe(400);
    expect(t.api.calls).toHaveLength(0);
  });

  it("exige el token", async () => {
    const t = setup();
    const res = await t.app.request("/api/bank/bbva/authorize", { method: "POST" });
    expect(res.status).toBe(401);
  });
});

describe("GET /enable-banking/callback", () => {
  it("desde el móvil: completa la sesión, asocia por IBAN y vuelve a finanzas://banco?ok=1", async () => {
    const t = setup();
    const res = await connect(t, "MOBILE");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("finanzas://banco?ok=1");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { connections } = await t.status();
    expect(connections).toEqual([
      {
        aspsp: "bbva",
        name: "BBVA",
        country: "ES",
        label: null,
        status: "ACTIVE",
        validUntil: "2027-05-04T07:00:00.000Z",
        daysLeft: 179,
        lastSyncAt: null,
        lastSyncOk: null,
        lastError: null,
        authorizingSince: null,
        accounts: [
          { ref: accountRef("uid-personal"), accountId: "a", name: "Cuenta A", ibanLast4: "1111" },
        ],
        unlinkedAccounts: [{ ref: accountRef("uid-tarjeta"), name: "Tarjeta", ibanLast4: null }],
      },
    ]);
  });

  it("desde la web: pinta «Listo»", async () => {
    const t = setup();
    const res = await connect(t, "WEB");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Puedes cerrar esta pestaña");
  });

  it("state desconocido, usado o caducado → página de error y nada en la base", async () => {
    const t = setup();
    const unknown = await t.callback({ state: "x".repeat(20), code: "c" });
    expect(unknown.status).toBe(400);
    expect(await unknown.text()).toContain("no es válido");

    await connect(t, "WEB");
    const usedState = t.lastState();
    t.advance(15 * 60_000);
    await t.authorize("WEB");
    const expiredState = t.lastState();
    t.advance(AUTH_TTL_MS);
    const before = rowCounts(t.db);
    const sessionsBefore = t.api.callsTo("POST", "/sessions").length;
    const before2 = t.db.prepare("SELECT * FROM bank_auth_requests ORDER BY state").all();

    const used = await t.callback({ state: usedState, code: "otro" });
    expect(used.status).toBe(400);
    expect(await used.text()).toContain("ya se usó");
    const expired = await t.callback({ state: expiredState, code: "otro" });
    expect(expired.status).toBe(400);
    expect(await expired.text()).toContain("más de 15 minutos");
    const broken = await t.callback({ state: expiredState });
    expect(broken.status).toBe(400);

    expect(rowCounts(t.db)).toEqual(before);
    expect(t.db.prepare("SELECT * FROM bank_auth_requests ORDER BY state").all()).toEqual(before2);
    expect(t.api.callsTo("POST", "/sessions")).toHaveLength(sessionsBefore);
  });

  it("una vuelta mal formada con un state vivo lo gasta", async () => {
    const t = setup();
    await t.authorize("MOBILE");
    const state = t.lastState();
    const broken = await t.callback({ state, code: "c", error: "x" });
    expect(broken.headers.get("location")).toBe("finanzas://banco?ok=0&motivo=STATE_INVALID");
    const retry = await t.callback({ state, code: "c" });
    expect(retry.headers.get("location")).toBe("finanzas://banco?ok=0&motivo=STATE_INVALID");
    expect(t.api.callsTo("POST", "/sessions")).toHaveLength(0);
  });

  it("caducado desde el móvil vuelve a la app con el motivo", async () => {
    const t = setup();
    await t.authorize("MOBILE");
    t.advance(AUTH_TTL_MS);
    const res = await t.callback({ state: t.lastState(), code: "c" });
    expect(res.headers.get("location")).toBe("finanzas://banco?ok=0&motivo=STATE_EXPIRED");
  });

  it("cancelado en el banco → ok=0&motivo=CANCELLED, sin sesión", async () => {
    const t = setup();
    await t.authorize("MOBILE");
    const res = await t.callback({ state: t.lastState(), error: "access_denied" });
    expect(res.headers.get("location")).toBe("finanzas://banco?ok=0&motivo=CANCELLED");
    expect(t.api.callsTo("POST", "/sessions")).toHaveLength(0);
    expect((await t.status()).connections).toEqual([]);
  });

  it("error del banco que no es cancelar (server_error) → BANK_ERROR, no CANCELLED", async () => {
    const t = setup();
    await t.authorize("WEB");
    const res = await t.callback({ state: t.lastState(), error: "server_error" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("dieron un error");
    expect(t.logs).toContain("el banco no autorizó con bbva: server_error");
    await t.authorize("MOBILE");
    const mobile = await t.callback({ state: t.lastState(), error: "server_error" });
    expect(mobile.headers.get("location")).toBe("finanzas://banco?ok=0&motivo=BANK_ERROR");
  });

  it("si Enable Banking falla al crear la sesión → BANK_ERROR y nada guardado", async () => {
    const t = setup();
    await t.authorize("MOBILE");
    t.api.failNext.set("POST /sessions", { status: 400, error: "EXPIRED_AUTHORIZATION_CODE" });
    const res = await t.callback({ state: t.lastState(), code: "c" });
    expect(res.headers.get("location")).toBe("finanzas://banco?ok=0&motivo=BANK_ERROR");
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM bank_connections").get()).toEqual({ n: 0 });
  });

  it("una sincronización lanzada durante completeAuth espera a que acabe", async () => {
    const t = setup();
    await t.authorize("MOBILE");
    const gate = deferred();
    t.api.sessionGate = gate.promise;
    const order: string[] = [];
    const callback = t
      .callback({ state: t.lastState(), code: "c" })
      .then(() => order.push("callback"));
    // Deja que el callback llegue a `POST /sessions` antes de lanzar la sincronización.
    while (t.api.callsTo("POST", "/sessions").length === 0)
      await new Promise((r) => setTimeout(r, 1));
    const sync = t.bank.withBankLock("bbva", async () => {
      order.push(t.bank.sessionFor("bbva") ? "sync con sesión" : "sync sin sesión");
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(order).toEqual([]);
    gate.resolve();
    await Promise.all([callback, sync]);
    // La sincronización entra después de completar: ya ve la sesión nueva.
    expect(order).toContain("sync con sesión");
    expect(order).toHaveLength(2);
  });
});

describe("renovar y desconectar", () => {
  it("renovar deja una sola conexión con la sesión nueva y borra la vieja en Enable Banking", async () => {
    const t = setup();
    await connect(t);
    const old = t.bank.sessionFor("bbva")?.sessionId;
    t.api.validUntil = "2027-06-01T07:00:00.000000+00:00";
    t.advance(20 * 60_000);
    await connect(t);
    const renewed = t.bank.sessionFor("bbva")?.sessionId;
    expect(renewed).not.toBe(old);
    expect(t.db.prepare("SELECT COUNT(*) AS n FROM bank_connections").get()).toEqual({ n: 1 });
    expect(t.api.callsTo("DELETE", `/sessions/${old}`)).toHaveLength(1);
    expect(t.api.sessions.has(old ?? "")).toBe(false);
    expect(t.api.sessions.has(renewed ?? "")).toBe(true);
    expect((await t.status()).connections[0]?.validUntil).toBe("2027-06-01T07:00:00.000Z");
  });

  it("si no se puede borrar la vieja, la nueva queda igual y se anota sin secretos", async () => {
    const t = setup();
    await connect(t);
    t.advance(20 * 60_000);
    t.api.failNext.set("DELETE *", { status: 500 });
    const res = await connect(t);
    expect(res.headers.get("location")).toBe("finanzas://banco?ok=1");
    expect(t.logs.some((l) => l.includes("no se pudo borrar la sesión anterior con BBVA"))).toBe(
      true,
    );
  });

  it("DELETE borra la sesión en Enable Banking y en la base; sin conexión 404", async () => {
    const t = setup();
    await connect(t);
    const sessionId = t.bank.sessionFor("bbva")?.sessionId ?? "";
    expect((await t.call("DELETE", "/api/bank/bbva")).body).toEqual({ ok: true });
    expect(t.api.sessions.has(sessionId)).toBe(false);
    expect(t.bank.sessionFor("bbva")).toBeNull();
    expect((await t.call("DELETE", "/api/bank/bbva")).status).toBe(404);
  });

  it("DELETE con la sesión ya revocada en el banco borra igual aquí", async () => {
    const t = setup();
    await connect(t);
    t.api.sessions.clear();
    expect((await t.call("DELETE", "/api/bank/bbva")).status).toBe(200);
    expect(t.bank.sessionFor("bbva")).toBeNull();
    expect(t.logs.some((l) => l.includes("no se pudo borrar"))).toBe(false);
  });

  it("DELETE sin red con Enable Banking → 502 y la conexión se queda", async () => {
    const t = setup();
    await connect(t);
    t.api.failNext.set("DELETE *", { status: 503, error: "ASPSP_TIMEOUT" });
    const res = await t.call("DELETE", "/api/bank/bbva");
    expect(res.status).toBe(502);
    expect(t.bank.sessionFor("bbva")).not.toBeNull();
  });

  it("DELETE deja sin efecto una autorización en vuelo", async () => {
    const t = setup();
    await connect(t);
    t.advance(20 * 60_000);
    await t.authorize("MOBILE");
    const state = t.lastState();
    await t.call("DELETE", "/api/bank/bbva");
    const res = await t.callback({ state, code: "c" });
    expect(res.headers.get("location")).toBe("finanzas://banco?ok=0&motivo=STATE_INVALID");
    expect(t.bank.sessionFor("bbva")).toBeNull();
  });
});

describe("sesión que no se puede guardar", () => {
  it("se borra en Enable Banking y el callback da BANK_ERROR", async () => {
    const db = openDb(":memory:");
    const deleted: string[] = [];
    const bank = new BankService({
      db,
      connector: {
        listAspsps: async () => [{ name: "BBVA", country: "ES", maxConsentDays: 180 }],
        startAuth: async () => ({ url: "https://banco.example/a" }),
        completeAuth: async () => ({
          sessionId: "nueva",
          status: "AUTHORIZED",
          validUntil: "no es una fecha",
          accounts: [],
        }),
        getSession: async () => {
          throw new Error("no se usa");
        },
        deleteSession: async (id) => {
          deleted.push(id);
        },
        fetchTransactions: async () => ({ transactions: [] }),
        fetchBalance: async () => null,
      },
      redirectUrl: REDIRECT,
      now: () => new Date(START).toISOString(),
      newState: () => "estado-de-prueba-0001",
    });
    await bank.authorize("bbva", "WEB");
    const outcome = await bank.handleCallback({ state: "estado-de-prueba-0001", code: "c" });
    expect(outcome).toEqual({ ok: false, client: "WEB", reason: "BANK_ERROR" });
    expect(deleted).toEqual(["nueva"]);
    expect(bank.sessionFor("bbva")).toBeNull();
  });
});

describe("GET /api/bank/status", () => {
  it("sin clave → configured false, NOT_CONFIGURED, y autorizar da 400", async () => {
    const t = setup({ configured: false });
    const status = await t.status();
    expect(status.configured).toBe(false);
    expect(status.connections).toEqual([]);
    const res = await t.authorize();
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/no tiene configurado Enable Banking/);
  });

  it("createApp sin banco responde NOT_CONFIGURED", async () => {
    const db = openDb(":memory:");
    const app = createApp({ db, token: TOKEN });
    const res = await app.request("/api/bank/status", {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(BankStatusResponse.parse(await res.json()).configured).toBe(false);
  });

  it("EXPIRING a 15 días, EXPIRED pasada la fecha; REVOKED y ERROR por la sincronización", async () => {
    const t = setup();
    await connect(t);
    t.bank.recordConnectorError("bbva", new BankConnectorError("Sin red.", "NETWORK"));
    expect((await t.status()).connections[0]).toMatchObject({
      status: "ERROR",
      lastError: "Sin red.",
    });
    t.bank.markSyncOk("bbva");
    expect((await t.status()).connections[0]).toMatchObject({ status: "ACTIVE", lastError: null });
    const validUntil = Date.parse("2027-05-04T07:00:00.000Z");
    // Reloj a 16 días y a 15 días de la caducidad.
    t.advance(validUntil - 16 * 86_400_000 - START);
    expect((await t.status()).connections[0]).toMatchObject({ status: "ACTIVE", daysLeft: 16 });
    t.advance(86_400_000);
    expect((await t.status()).connections[0]).toMatchObject({ status: "EXPIRING", daysLeft: 15 });
    t.advance(15 * 86_400_000 + 1);
    expect((await t.status()).connections[0]).toMatchObject({ status: "EXPIRED", daysLeft: -1 });

    t.bank.recordConnectorError(
      "bbva",
      new BankConnectorError("El banco ya no reconoce el permiso.", "SESSION_REVOKED"),
    );
    expect((await t.status()).connections[0]).toMatchObject({
      status: "REVOKED",
      lastError: "El banco ya no reconoce el permiso.",
    });
    t.bank.markSyncOk("bbva");
    // Con error y caducada, manda la caducidad (la banda de renovar tiene que salir).
    t.bank.recordConnectorError("bbva", new BankConnectorError("Sin red.", "NETWORK"));
    expect((await t.status()).connections[0]).toMatchObject({
      status: "EXPIRED",
      lastError: "Sin red.",
    });
  });

  it("permiso caducado según el banco → EXPIRED aunque valid_until fuera más tarde", async () => {
    const t = setup();
    await connect(t);
    t.bank.recordConnectorError("bbva", new BankConnectorError("Caducado.", "SESSION_EXPIRED"));
    t.advance(1);
    expect((await t.status()).connections[0]).toMatchObject({
      status: "EXPIRED",
      lastError: "Caducado.",
    });
  });

  it("última sincronización, últimas 14 ejecuciones y descuadres del último cuadre de cada cuenta", async () => {
    const t = setup();
    await connect(t);
    const insert = t.db.prepare(
      `INSERT INTO bank_sync_runs (id, triggered_by, started_at, finished_at, result, accounts_json, error)
       VALUES (?, 'SCHEDULED', ?, ?, ?, ?, ?)`,
    );
    const report = (bank: number, ledger: number | null) =>
      JSON.stringify([
        {
          accountId: "a",
          newCount: 1,
          matchedCount: 0,
          ignoredCount: 0,
          error: ledger === null ? "Sin red." : null,
          balanceCheck:
            ledger === null
              ? null
              : { date: "2026-11-04", bankBalanceCents: bank, ledgerBalanceCents: ledger },
        },
      ]);
    for (let day = 1; day <= 15; day++) {
      const d = `2026-10-${String(day).padStart(2, "0")}`;
      insert.run(
        `run-${day}`,
        `${d}T07:00:00.000Z`,
        `${d}T07:01:00.000Z`,
        "OK",
        report(100, 100),
        null,
      );
    }
    insert.run(
      "run-16",
      "2026-10-16T07:00:00.000Z",
      "2026-10-16T07:01:00.000Z",
      "OK",
      report(500, 400),
      null,
    );
    insert.run(
      "run-17",
      "2026-10-17T07:00:00.000Z",
      "2026-10-17T07:01:00.000Z",
      "ERROR",
      report(0, null),
      null,
    );
    insert.run("run-18", "2026-10-18T07:00:00.000Z", null, "RUNNING", "[]", null);
    const status = await t.status();
    expect(status.recentRuns).toHaveLength(14);
    expect(status.recentRuns[0]?.id).toBe("run-18");
    expect(status.connections[0]).toMatchObject({
      lastSyncAt: "2026-10-17T07:01:00.000Z",
      lastSyncOk: false,
    });
    expect(status.mismatches).toEqual([
      {
        accountId: "a",
        accountName: "Cuenta A",
        date: "2026-11-04",
        bankBalanceCents: 500,
        ledgerBalanceCents: 400,
        checkedAt: "2026-10-16T07:01:00.000Z",
      },
    ]);
  });
});

describe("R22: nada secreto en los logs", () => {
  it("ningún log contiene el JWT, la sesión, el code, el state ni la URL del callback", async () => {
    const t = setup();
    await connect(t, "MOBILE");
    t.advance(20 * 60_000);
    await connect(t, "WEB");
    t.advance(20 * 60_000);
    t.api.failNext.set("DELETE *", { status: 500 });
    await connect(t, "WEB");
    await t.callback({ state: "x".repeat(20), code: "codigo-secreto-suelto" });
    await t.authorize();
    t.api.failNext.set("POST /sessions", { status: 500 });
    await t.callback({ state: t.lastState(), code: "codigo-secreto-fallido" });
    await t.call("DELETE", "/api/bank/bbva");

    const secrets = [
      ...t.api.calls.map((c) => (c.headers.authorization ?? "").replace("Bearer ", "")),
      ...[...t.api.calls].flatMap((c) => c.path.match(/sesion-secreta-\d+/g) ?? []),
      "sesion-secreta",
      "codigo-secreto",
      "estado-secreto",
      "/enable-banking/callback?",
      "code=",
    ].filter((s) => s !== "");
    expect(t.logs.length).toBeGreaterThan(5);
    for (const line of t.logs) {
      for (const secret of secrets) expect(line).not.toContain(secret);
    }
    expect(t.logs.some((l) => l.startsWith("GET /enable-banking/callback 302 "))).toBe(true);
  });
});
