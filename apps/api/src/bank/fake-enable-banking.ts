/**
 * API de Enable Banking falsa para los tests (no es código de producción). Datos inventados con la
 * forma de la API; nunca respuestas reales (R23).
 */
import type { FetchLike } from "./enable-banking";

export interface FakeAccount {
  uid: string;
  iban: string | null;
  name: string;
  /** Huella estable entre sesiones (por defecto, la del `uid`). */
  hash?: string;
  /** Páginas de movimientos que devuelve `/transactions`, en orden. */
  pages?: unknown[][];
  balances?: unknown[];
}

export interface FakeCall {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export class FakeEnableBanking {
  readonly calls: FakeCall[] = [];
  /** Sesiones vivas: `session_id` → estado. */
  readonly sessions = new Map<string, { status: string; validUntil: string; uids: string[] }>();
  accounts: FakeAccount[] = [
    { uid: "uid-personal", iban: "ES00 0000 0000 0000 0000 1111", name: "Cuenta personal" },
    { uid: "uid-tarjeta", iban: null, name: "Tarjeta" },
  ];
  /** Si está, `/auth` espera a esta promesa antes de responder. */
  authGate: Promise<void> | null = null;
  /** Si está, `/sessions` (POST) espera a esta promesa antes de responder. */
  sessionGate: Promise<void> | null = null;
  /** Error que devuelve la próxima llamada a esta ruta (`METHOD /ruta` o `METHOD *`), una vez. */
  readonly failNext = new Map<string, { status: number; error?: string }>();
  validUntil = "2027-05-04T07:00:00.000000+00:00";
  private sessionCounter = 0;
  /** Sesiones borradas: `GET` las da como `CLOSED` y sus cuentas ya no se leen. */
  readonly closed = new Set<string>();

  readonly fetch: FetchLike = async (url, init) => {
    const parsed = new URL(url);
    const method = init.method ?? "GET";
    const headers = Object.fromEntries(
      Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [
        k.toLowerCase(),
        v,
      ]),
    );
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const call: FakeCall = {
      method,
      path: parsed.pathname,
      query: Object.fromEntries(parsed.searchParams),
      headers,
      body,
    };
    this.calls.push(call);
    for (const key of [`${method} ${parsed.pathname}`, `${method} *`]) {
      const failure = this.failNext.get(key);
      if (failure) {
        this.failNext.delete(key);
        return json(failure.status, {
          message: "fallo inventado",
          code: failure.status,
          error: failure.error,
        });
      }
    }
    return this.handle(call);
  };

  callsTo(method: string, path: string | RegExp): FakeCall[] {
    return this.calls.filter(
      (c) =>
        c.method === method && (typeof path === "string" ? c.path === path : path.test(c.path)),
    );
  }

  private async handle(call: FakeCall): Promise<Response> {
    const { method, path } = call;
    if (method === "GET" && path === "/aspsps") {
      return json(200, {
        aspsps: [
          {
            name: "BBVA",
            country: "ES",
            maximum_consent_validity: 15_552_000,
            logo: "https://logos.example/bbva.png",
          },
          { name: "Mock ASPSP", country: "ES", maximum_consent_validity: 7_776_000, beta: true },
          { name: "Sin datos" },
        ],
      });
    }
    if (method === "POST" && path === "/auth") {
      if (this.authGate) await this.authGate;
      return json(200, {
        url: `https://banco.example/autorizar?id=${this.calls.length}`,
        authorization_id: "auth-1",
        psu_id_hash: "hash",
      });
    }
    if (method === "POST" && path === "/sessions") {
      if (this.sessionGate) await this.sessionGate;
      const sessionId = `sesion-secreta-${++this.sessionCounter}`;
      this.sessions.set(sessionId, {
        status: "AUTHORIZED",
        validUntil: this.validUntil,
        uids: this.accounts.map((a) => a.uid),
      });
      return json(200, {
        session_id: sessionId,
        access: { valid_until: this.validUntil },
        aspsp: { name: "BBVA", country: "ES" },
        psu_type: "personal",
        accounts: this.accounts.map((a) => ({
          uid: a.uid,
          identification_hash: `huella-${a.hash ?? a.uid}`,
          ...(a.iban === null ? {} : { account_id: { iban: a.iban } }),
          name: a.name,
          currency: "EUR",
          cash_account_type: "CACC",
        })),
      });
    }
    const session = /^\/sessions\/([^/]+)$/.exec(path);
    if (session) {
      const id = decodeURIComponent(session[1] ?? "");
      const found = this.sessions.get(id);
      if (!found && method === "GET" && this.closed.has(id)) {
        // Como la API real: una sesión borrada sigue existiendo con estado CLOSED.
        return json(200, {
          status: "CLOSED",
          accounts: ["uid-personal"],
          accounts_data: [],
          access: { valid_until: this.validUntil },
          aspsp: { name: "BBVA", country: "ES" },
          psu_type: "personal",
          created: "2026-11-01T00:00:00Z",
        });
      }
      if (!found) return json(404, { message: "no", error: "SESSION_DOES_NOT_EXIST" });
      if (method === "DELETE") {
        this.sessions.delete(id);
        this.closed.add(id);
        return json(200, { message: "OK" });
      }
      return json(200, {
        status: found.status,
        accounts: found.uids,
        accounts_data: found.uids.map((uid) => ({ uid, identification_hash: "h" })),
        access: { valid_until: found.validUntil },
        aspsp: { name: "BBVA", country: "ES" },
        psu_type: "personal",
        created: "2026-11-01T00:00:00Z",
      });
    }
    const account = /^\/accounts\/([^/]+)\/(details|transactions|balances)$/.exec(path);
    const found = this.accounts.find((a) => a.uid === account?.[1]);
    if (account && found) {
      if (account[2] === "details") {
        return json(200, {
          identification_hash: `huella-${found.hash ?? found.uid}`,
          ...(found.iban === null ? {} : { account_id: { iban: found.iban } }),
          name: found.name,
          currency: "EUR",
          cash_account_type: "CACC",
        });
      }
      if (account[2] === "balances") return json(200, { balances: found.balances ?? [] });
      const pages = found.pages ?? [[]];
      const index = call.query.continuation_key ? Number(call.query.continuation_key.slice(5)) : 0;
      const next = index + 1 < pages.length ? `page-${index + 1}` : null;
      return json(200, {
        transactions: pages[index] ?? [],
        ...(next ? { continuation_key: next } : {}),
      });
    }
    return json(404, { message: "ruta desconocida", error: "WRONG_REQUEST_PARAMETERS" });
  }
}
