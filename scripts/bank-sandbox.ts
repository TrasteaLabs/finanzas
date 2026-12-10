/**
 * Prueba del conector contra la sandbox de Enable Banking (4c): `pnpm run bank:sandbox`.
 * Fuera de `pnpm check` y de la CI porque necesita la clave (R22) y a una persona que autorice en
 * el navegador.
 *
 * Pasos: banco de pruebas en `/aspsps` → autorizar (abre la URL en el navegador) → callback en
 * este mismo proceso → sesión y cuentas → movimientos y saldo de cada cuenta → renovar (otra
 * autorización: una sola conexión y la vieja borrada) → desconectar. Código 0 si todo va bien.
 *
 * Configuración (del `.env` o del entorno):
 * - `ENABLE_BANKING_APP_ID` y `ENABLE_BANKING_PRIVATE_KEY_PATH`. Si faltan, se usa el único
 *   `<app-id>.pem` de `~/.finanzas/enable-banking/`.
 * - `ENABLE_BANKING_REDIRECT_URL` (por defecto `http://localhost:8787/enable-banking/callback`,
 *   que tiene que estar en el panel). Si es `http://localhost…`, el script escucha ahí. Si no (p. ej.
 *   una `https` que no lleva a este PC), pega en la terminal la dirección a la que vuelve el
 *   navegador, o escríbela en el fichero de `BANK_SANDBOX_RETURN_FILE`.
 * - `BANK_SANDBOX_ASPSP` (por defecto `Mock ASPSP`) y `BANK_SANDBOX_COUNTRY` (por defecto `ES`).
 *
 * R22: no imprime el JWT, la sesión, el `code` ni la URL del callback. Solo cuentas, recuentos y
 * los tipos de saldo. La base es temporal y se borra al acabar.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { serve } from "@hono/node-server";
import { loadBankConfig } from "../apps/api/src/bank/config";
import { BankConnectorError } from "../apps/api/src/bank/connector";
import { EnableBankingConnector } from "../apps/api/src/bank/enable-banking";
import { BankService } from "../apps/api/src/bank/service";
import { openDb } from "../apps/api/src/db/db";
import { createApp } from "../apps/api/src/server/app";

const ASPSP_ID = "sandbox";
const WAIT_MS = 10 * 60 * 1000;

const say = (line: string) => console.log(`[bank:sandbox] ${line}`);

class Failure extends Error {}
const check = (ok: boolean, message: string) => {
  if (!ok) throw new Failure(message);
};

/** `ENABLE_BANKING_*` del entorno o, si faltan, el único `.pem` de `~/.finanzas/enable-banking`. */
function envWithDefaults(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env };
  if (env.ENABLE_BANKING_APP_ID && env.ENABLE_BANKING_PRIVATE_KEY_PATH) return env;
  const dir = join(homedir(), ".finanzas", "enable-banking");
  const pems = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".pem")) : [];
  if (pems.length === 1 && pems[0]) {
    env.ENABLE_BANKING_APP_ID ||= pems[0].slice(0, -4);
    env.ENABLE_BANKING_PRIVATE_KEY_PATH ||= join(dir, pems[0]);
  }
  return env;
}

/**
 * Diagnóstico sin secretos: método, ruta con los identificadores tapados, código HTTP y la forma
 * de la respuesta (claves, nº de elementos, tipos de saldo, código de error). Se imprime al final.
 */
const trace: string[] = [];
async function tracedFetch(url: string, init: RequestInit): Promise<Response> {
  const response = await fetch(url, init);
  const path = new URL(url).pathname.replace(/\/[0-9a-f-]{20,}/gi, "/…");
  let shape = "";
  try {
    const body = (await response.clone().json()) as Record<string, unknown>;
    shape = Object.entries(body)
      .map(([key, value]) => {
        if (Array.isArray(value)) {
          const types = value
            .map(
              (v) =>
                (v as Record<string, unknown>)?.balance_type ??
                (v as Record<string, unknown>)?.status,
            )
            .filter((t) => typeof t === "string");
          return `${key}[${value.length}]${types.length ? `(${[...new Set(types)].join(",")})` : ""}`;
        }
        return key === "error" || key === "status" ? `${key}=${String(value)}` : key;
      })
      .join(" ");
  } catch {
    shape = "(sin JSON)";
  }
  trace.push(`${init.method ?? "GET"} ${path} → ${response.status} ${shape}`);
  return response;
}

const isLocal = (url: URL) =>
  url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);

async function main(): Promise<void> {
  const env = envWithDefaults();
  const loaded = loadBankConfig(env);
  if (!loaded.ok) throw new Failure(`Enable Banking sin configurar: ${loaded.reason}`);
  const { config } = loaded;
  const bankName = env.BANK_SANDBOX_ASPSP || "Mock ASPSP";
  const country = env.BANK_SANDBOX_COUNTRY || "ES";
  const redirect = new URL(config.redirectUrl);

  const connector = new EnableBankingConnector({
    appId: config.appId,
    privateKey: config.privateKey,
    fetch: tracedFetch,
  });

  say(`1/6 bancos de ${country} en la sandbox`);
  const aspsps = await connector.listAspsps(country);
  const aspsp = aspsps.find((a) => a.name === bankName);
  check(
    aspsp !== undefined,
    `«${bankName}» no está en /aspsps (${aspsps.map((a) => a.name).join(", ")})`,
  );
  say(`   ${bankName}: permiso de hasta ${aspsp?.maxConsentDays ?? "?"} días`);

  const workDir = mkdtempSync(join(tmpdir(), "finanzas-bank-sandbox-"));
  const db = openDb(join(workDir, "sandbox.sqlite"));
  const logs: string[] = [];
  const log = (line: string) => logs.push(line);
  const bank = new BankService({
    db,
    connector,
    redirectUrl: config.redirectUrl,
    now: () => new Date().toISOString(),
    aspsps: { [ASPSP_ID]: { name: bankName, country } },
    log,
  });
  const token = randomBytes(24).toString("hex");
  const app = createApp({ db, token, log, bank });
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  const server = isLocal(redirect)
    ? serve({ fetch: app.fetch, hostname: "127.0.0.1", port: Number(redirect.port || 80) })
    : null;
  const stdin = server ? null : createInterface({ input: process.stdin });
  let leftover: string | null = null;

  /** Espera a que el callback deje una sesión distinta de `previous`. */
  async function waitForSession(previous: string | null): Promise<string> {
    const returnFile = env.BANK_SANDBOX_RETURN_FILE;
    if (!server) {
      say(
        returnFile
          ? `   cuando vuelvas del banco, escribe la dirección completa en ${returnFile}`
          : "   cuando vuelvas del banco, pega aquí la dirección completa y pulsa Intro",
      );
      const returned = await new Promise<string>((resolve) => {
        if (returnFile) {
          const timer = setInterval(() => {
            if (existsSync(returnFile)) {
              const text = readFileSync(returnFile, "utf8").trim();
              if (text !== "") {
                clearInterval(timer);
                writeFileSync(returnFile, "");
                resolve(text);
              }
            }
          }, 1000);
        } else {
          stdin?.once("line", resolve);
        }
      });
      const url = new URL(returned.trim());
      const res = await app.request(`/enable-banking/callback${url.search}`);
      check(res.status === 200, "el callback no aceptó la vuelta del banco");
    }
    const deadline = Date.now() + WAIT_MS;
    while (Date.now() < deadline) {
      const current = bank.sessionFor(ASPSP_ID)?.sessionId ?? null;
      if (current !== null && current !== previous) return current;
      const failed = logs.find(
        (l) => l.startsWith("no se pudo completar") || l.startsWith("el banco no autorizó"),
      );
      if (failed) throw new Failure(failed);
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Failure("pasaron 10 minutos sin volver del banco");
  }

  async function authorize(step: string): Promise<void> {
    const res = await api("POST", `/api/bank/${ASPSP_ID}/authorize`, { client: "WEB" });
    check(res.status === 200, `authorize dio ${res.status}: ${String(res.body.error)}`);
    say(`${step} abre esta dirección en el navegador y autoriza en «${bankName}»:`);
    console.log(`\n    ${String(res.body.url)}\n`);
    const again = await api("POST", `/api/bank/${ASPSP_ID}/authorize`, { client: "WEB" });
    check(
      again.status === 409,
      `una segunda autorización a la vez tenía que dar 409 y dio ${again.status}`,
    );
  }

  try {
    await authorize("2/6");
    const first = await waitForSession(null);
    leftover = first;
    say("   conectado; 409 con una segunda autorización a la vez: sí");

    say("3/6 sesión y cuentas");
    const session = await connector.getSession(first);
    check(session.status === "AUTHORIZED", `la sesión está ${session.status}`);
    check(session.accounts.length > 0, "la sesión no trae cuentas");
    say(`   ${session.accounts.length} cuentas; caduca el ${session.validUntil.slice(0, 10)}`);

    say("4/6 movimientos y saldo");
    const dateFrom = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
    for (const [i, account] of session.accounts.entries()) {
      const result = (await connector.fetchTransactions(account.uid, dateFrom)) as {
        transactions: unknown[];
      };
      const balance = await connector.fetchBalance(account.uid);
      say(
        `   cuenta ${i + 1} (${account.currency}): ${result.transactions.length} movimientos desde ${dateFrom}; saldo ${balance ? `${balance.type} del ${balance.date}` : "no disponible"}`,
      );
    }
    const status = (await api("GET", "/api/bank/status")).body as {
      connections?: Array<{ status?: string }>;
    };
    check(status.connections?.[0]?.status === "ACTIVE", "el estado no da la conexión como activa");

    say("5/6 renovar (otra autorización)");
    await authorize("5/6");
    const second = await waitForSession(first);
    leftover = second;
    const rows = db.prepare("SELECT COUNT(*) AS n FROM bank_connections").get() as { n: number };
    check(rows.n === 1, `quedan ${rows.n} conexiones y tenía que quedar 1`);
    const old = await connector.getSession(first).then(
      (s) => s.status,
      (e: unknown) => (e instanceof BankConnectorError ? e.kind : "error"),
    );
    check(old !== "AUTHORIZED", "la sesión vieja sigue autorizada en Enable Banking");
    say(`   una sola conexión; la vieja ya no vale (${old})`);

    say("6/6 desconectar");
    const deleted = await api("DELETE", `/api/bank/${ASPSP_ID}`);
    check(deleted.status === 200, `DELETE dio ${deleted.status}`);
    leftover = null;
    const gone = await connector.getSession(second).then(
      (s) => s.status,
      (e: unknown) => (e instanceof BankConnectorError ? e.kind : "error"),
    );
    check(gone !== "AUTHORIZED", "la sesión sigue autorizada tras desconectar");
    check(bank.sessionFor(ASPSP_ID) === null, "la conexión sigue en la base");
    say(`   borrada en Enable Banking (${gone}) y en la base`);

    for (const line of logs) {
      check(!/code=|sesion|session_id|eyJ/i.test(line), "un log lleva algo que no debía");
    }
    say("OK: todo bien");
    say("llamadas a Enable Banking:");
    for (const line of trace) console.log(`    ${line}`);
  } finally {
    // Los logs del servidor no llevan secretos (R22): sirven para ver por qué falló algo.
    for (const line of logs)
      if (!line.startsWith("GET ") && !line.startsWith("POST ") && !line.startsWith("DELETE "))
        say(`   log: ${line}`);
    if (leftover !== null) await connector.deleteSession(leftover).catch(() => undefined);
    stdin?.close();
    server?.close();
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    const message =
      error instanceof Failure || error instanceof BankConnectorError
        ? error.message
        : `error inesperado: ${(error as Error).message}`;
    console.error(`[bank:sandbox] FALLO: ${message}`);
    console.error("[bank:sandbox] llamadas a Enable Banking:");
    for (const line of trace) console.error(`    ${line}`);
    process.exit(1);
  },
);
