import { describe, expect, it } from "vitest";
import {
  AspspId,
  BANK_COUNTRIES,
  BankAppReturn,
  BankAspspsResponse,
  BankAuthorizeRequest,
  BankAuthorizeResponse,
  BankCallbackQuery,
  BankConnection,
  BankConnectRequest,
  BankCountry,
  BankLinkRequest,
  BankStatusResponse,
  BankSyncResponse,
  type BankSyncRun,
} from "./api";

const connection = {
  aspsp: "bbva",
  name: "BBVA",
  country: "ES",
  label: null,
  status: "ACTIVE",
  validUntil: "2027-05-04T07:00:00.000Z",
  daysLeft: 180,
  lastSyncAt: "2026-11-05T07:00:12.000Z",
  lastSyncOk: true,
  lastError: null,
  authorizingSince: null,
  accounts: [
    { ref: "r1", accountId: "bbva-personal", name: "BBVA personal", ibanLast4: "1234" },
    { ref: "r3", accountId: "bbva-tarjeta", name: "Tarjeta BBVA", ibanLast4: null },
  ],
  unlinkedAccounts: [{ ref: "r2", name: "Tarjeta", ibanLast4: null }],
};

const run: BankSyncRun = {
  id: "run-1",
  trigger: "SCHEDULED",
  startedAt: "2026-11-05T07:00:00.000Z",
  finishedAt: "2026-11-05T07:00:12.000Z",
  result: "PARTIAL",
  accounts: [
    {
      accountId: "bbva-personal",
      newCount: 3,
      matchedCount: 10,
      ignoredCount: 1,
      error: null,
      balanceCheck: { date: "2026-11-05", bankBalanceCents: 123456, ledgerBalanceCents: 123400 },
    },
    {
      accountId: "bbva-ahorro",
      newCount: 0,
      matchedCount: 0,
      ignoredCount: 0,
      error: "El banco no respondió",
      balanceCheck: null,
    },
  ],
  error: null,
};

const status = {
  configured: true,
  connections: [connection],
  authorizing: [{ name: "Mock ASPSP", country: "ES", since: "2026-11-05T07:00:00.000Z" }],
  mismatches: [
    {
      accountId: "bbva-personal",
      accountName: "BBVA personal",
      date: "2026-11-05",
      bankBalanceCents: 123456,
      ledgerBalanceCents: 123400,
      checkedAt: "2026-11-05T07:00:12.000Z",
    },
  ],
  recentRuns: [run],
};

describe("contratos de /api/bank", () => {
  it("el banco de la ruta es un identificador corto en minúsculas", () => {
    expect(AspspId.parse("bbva")).toBe("bbva");
    expect(AspspId.parse("caixa-bank")).toBe("caixa-bank");
    for (const bad of ["", "BBVA", "bb va", "-bbva", "a".repeat(33), "../x"]) {
      expect(AspspId.safeParse(bad).success).toBe(false);
    }
  });

  it("una conexión válida, también sin conectar nunca", () => {
    expect(BankConnection.parse(connection)).toEqual(connection);
    const never = {
      ...connection,
      status: "NOT_CONFIGURED",
      validUntil: null,
      daysLeft: null,
      lastSyncAt: null,
      lastSyncOk: null,
      accounts: [],
      unlinkedAccounts: [],
    };
    expect(BankConnection.parse(never).status).toBe("NOT_CONFIGURED");
    expect(BankConnection.parse({ ...connection, status: "EXPIRED", daysLeft: -3 }).daysLeft).toBe(
      -3,
    );
  });

  it("una conexión inválida se rechaza", () => {
    const bad = [
      { ...connection, status: "CADUCADA" },
      { ...connection, daysLeft: 1.5 },
      { ...connection, validUntil: "2027-05-04" },
      { ...connection, lastError: "" },
      { ...connection, accounts: [{ ref: "r", accountId: "x", name: "X", ibanLast4: "ES12345" }] },
      { ...connection, accounts: [{ accountId: "x", name: "X", ibanLast4: null }] },
      { ...connection, unlinkedAccounts: [{ ref: "r", name: "", ibanLast4: null }] },
      { ...connection, aspsp: "BBVA" },
      { ...connection, country: "España" },
    ];
    for (const b of bad) expect(BankConnection.safeParse(b).success).toBe(false);
    const { authorizingSince: _, ...missing } = connection;
    expect(BankConnection.safeParse(missing).success).toBe(false);
  });

  it("el estado lleva conexiones, descuadres y como mucho 14 ejecuciones", () => {
    expect(BankStatusResponse.parse(status)).toEqual(status);
    expect(
      BankStatusResponse.parse({
        configured: false,
        connections: [],
        authorizing: [],
        mismatches: [],
        recentRuns: [],
      }).configured,
    ).toBe(false);
    const runs = Array.from({ length: 15 }, (_, i) => ({ ...run, id: `run-${i}` }));
    expect(BankStatusResponse.safeParse({ ...status, recentRuns: runs }).success).toBe(false);
    const decimal = { ...status.mismatches[0], bankBalanceCents: 1234.56 };
    expect(BankStatusResponse.safeParse({ ...status, mismatches: [decimal] }).success).toBe(false);
    expect(BankStatusResponse.safeParse({ ...status, configured: "sí" }).success).toBe(false);
  });

  it("021: conectar un banco de la lista, su lista y asociar una cuenta", () => {
    expect(BankConnectRequest.parse({ client: "WEB", name: "BBVA", country: "ES" }).name).toBe(
      "BBVA",
    );
    expect(
      BankConnectRequest.parse({ client: "WEB", name: "BBVA", country: "ES", label: " de Noa " })
        .label,
    ).toBe("de Noa");
    for (const bad of [
      { client: "WEB", name: "", country: "ES" },
      { client: "WEB", name: "BBVA", country: "es" },
      { client: "WEB", name: "BBVA", country: "ES", label: "" },
      { client: "WEB", name: "BBVA", country: "ES", otro: 1 },
    ])
      expect(BankConnectRequest.safeParse(bad).success).toBe(false);
    const list = {
      country: "ES",
      aspsps: [{ name: "BBVA", country: "ES", logo: null, maxConsentDays: 180, beta: false }],
      fetchedAt: "2026-11-05T07:00:00.000Z",
      stale: false,
    };
    expect(BankAspspsResponse.parse(list)).toEqual(list);
    expect(
      BankAspspsResponse.safeParse({
        ...list,
        aspsps: [{ ...list.aspsps[0], logo: "http://inseguro.example/x.png" }],
      }).success,
    ).toBe(false);
    expect(BankCountry.parse("ES")).toBe("ES");
    expect(BankCountry.safeParse("XX").success).toBe(false);
    expect(BANK_COUNTRIES[0]?.code).toBe("ES");
    expect(BankLinkRequest.parse({ accountId: null }).accountId).toBeNull();
    expect(BankLinkRequest.safeParse({ accountId: "" }).success).toBe(false);
  });

  it("autorizar pide desde dónde y devuelve una URL https", () => {
    expect(BankAuthorizeRequest.parse({ client: "MOBILE" }).client).toBe("MOBILE");
    expect(BankAuthorizeRequest.safeParse({ client: "TABLET" }).success).toBe(false);
    expect(BankAuthorizeRequest.safeParse({ client: "WEB", extra: 1 }).success).toBe(false);
    expect(BankAuthorizeRequest.safeParse({}).success).toBe(false);
    const url = "https://tilisy.enablebanking.com/welcome?sessionid=abc";
    expect(BankAuthorizeResponse.parse({ url }).url).toBe(url);
    expect(BankAuthorizeResponse.safeParse({ url: "http://inseguro.example" }).success).toBe(false);
    expect(BankAuthorizeResponse.safeParse({ url: "no es una url" }).success).toBe(false);
  });

  it("sincronizar devuelve la ejecución con contadores por cuenta", () => {
    expect(BankSyncResponse.parse({ run })).toEqual({ run });
    const running = { ...run, result: "RUNNING", finishedAt: null };
    expect(BankSyncResponse.parse({ run: running }).run.finishedAt).toBeNull();
    const negative = {
      ...run,
      accounts: [{ ...run.accounts[0], newCount: -1 }],
    };
    expect(BankSyncResponse.safeParse({ run: negative }).success).toBe(false);
    const decimalCheck = {
      ...run,
      accounts: [
        {
          ...run.accounts[0],
          balanceCheck: { date: "2026-11-05", bankBalanceCents: 1.5, ledgerBalanceCents: 0 },
        },
      ],
    };
    expect(BankSyncResponse.safeParse({ run: decimalCheck }).success).toBe(false);
    const { balanceCheck: _, ...noCheck } = run.accounts[1] ?? {};
    expect(BankSyncResponse.safeParse({ run: { ...run, accounts: [noCheck] } }).success).toBe(
      false,
    );
    expect(BankSyncResponse.safeParse({ run: { ...run, trigger: "CRON" } }).success).toBe(false);
    expect(BankSyncResponse.safeParse({ run: { ...run, result: "BIEN" } }).success).toBe(false);
  });

  it("el callback trae state y code, o state y error, nunca los dos ni ninguno", () => {
    const state = "s".repeat(32);
    expect(BankCallbackQuery.parse({ state, code: "c" }).code).toBe("c");
    expect(
      BankCallbackQuery.parse({ state, error: "access_denied", error_description: "No" }).error,
    ).toBe("access_denied");
    expect(BankCallbackQuery.safeParse({ state }).success).toBe(false);
    expect(BankCallbackQuery.safeParse({ state, code: "c", error: "e" }).success).toBe(false);
    expect(BankCallbackQuery.safeParse({ state: "corto", code: "c" }).success).toBe(false);
    expect(BankCallbackQuery.safeParse({ code: "c" }).success).toBe(false);
  });

  it("la vuelta a la app dice ok=1, o ok=0 con un motivo conocido", () => {
    expect(BankAppReturn.parse({ ok: "1" })).toEqual({ ok: "1" });
    expect(BankAppReturn.parse({ ok: "0", motivo: "CANCELLED" })).toEqual({
      ok: "0",
      motivo: "CANCELLED",
    });
    expect(BankAppReturn.safeParse({ ok: "0" }).success).toBe(false);
    expect(BankAppReturn.safeParse({ ok: "0", motivo: "OTRO" }).success).toBe(false);
    expect(BankAppReturn.safeParse({ ok: "2" }).success).toBe(false);
  });
});
