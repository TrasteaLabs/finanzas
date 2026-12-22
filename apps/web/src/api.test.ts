// @vitest-environment jsdom
import { DEFAULT_ALERT_SETTINGS } from "@finanzas/schema";
import { OkResponse } from "@finanzas/schema/api";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiRequestError,
  acceptFundItem,
  changeLoanRate,
  clearPayday,
  createApi,
  createBill,
  createGoal,
  createLoan,
  csvRecordCount,
  deleteBill,
  deleteGoal,
  dismissAlert,
  dismissProposal,
  downloadEntriesCsv,
  getAlertSettings,
  getAlerts,
  getAppSettings,
  getBill,
  getBillProposals,
  getBills,
  getFlow,
  getFund,
  getLoan,
  getLoans,
  getNetWorth,
  getPaydayCandidates,
  getPeriod,
  getPlan,
  getTransferRules,
  getValuations,
  getWeek,
  mergeBills,
  patchBill,
  patchGoal,
  pauseFundRule,
  postFundAdjustment,
  previewLoan,
  putAlertSettings,
  putAppSettings,
  putFundRule,
  putTransferRule,
  putValuation,
  recomputeAlerts,
  releaseFromGoal,
  resolveLoanItem,
  restoreGoal,
  saveToGoal,
  setLoanBalance,
  setPayday,
  simulateLoan,
  undismissAlert,
  undismissProposal,
  undoAction,
  undoLoanItem,
} from "./api";

function mockFetch(status: number, body: unknown) {
  const f = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", f);
  return f;
}

const noop = () => {};

afterEach(() => vi.unstubAllGlobals());

describe("createApi", () => {
  it("manda el token y valida la respuesta", async () => {
    const f = mockFetch(200, { ok: true });
    const api = createApi(() => "tok", noop);
    expect(await api.get("/api/x", OkResponse, { a: "1", b: undefined })).toEqual({ ok: true });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/x?a=1");
    expect((init.headers as Headers).get("Authorization")).toBe("Bearer tok");
  });

  it("un 401 avisa para volver al token", async () => {
    mockFetch(401, { error: "No autorizado" });
    const out = vi.fn();
    await expect(createApi(() => "x", out).get("/api/x", OkResponse)).rejects.toBeInstanceOf(
      ApiRequestError,
    );
    expect(out).toHaveBeenCalledOnce();
  });

  it("enseña la frase de error del servidor", async () => {
    mockFetch(422, { error: "Formato no reconocido" });
    await expect(
      createApi(() => "x", noop).send("POST", "/api/x", OkResponse, { a: 1 }),
    ).rejects.toThrow("Formato no reconocido");
  });

  it("rechaza una respuesta con forma inesperada", async () => {
    mockFetch(200, { otra: "cosa" });
    await expect(createApi(() => "x", noop).get("/api/x", OkResponse)).rejects.toThrow(
      "formato esperado",
    );
  });

  it("explica que no hay conexión", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new TypeError("x"))),
    );
    await expect(createApi(() => "x", noop).get("/api/x", OkResponse)).rejects.toThrow(
      "No se puede conectar",
    );
  });
});

describe("el fondo (encargo 003, P3)", () => {
  const position = {
    fundId: "f",
    isin: "IE00BYX5NX33",
    name: "Fondo",
    unitsE6: 0,
    plannedUnitsE6: 0,
    contributedCents: 0,
    plannedCents: 0,
    price: null,
    valueCents: null,
    gainCents: null,
    gainBasisPoints: null,
    pendingPriceCount: 0,
    lastStatementDate: null,
  };
  const fund = { position, rule: null, planned: [] };
  const sent = (f: ReturnType<typeof mockFetch>) => {
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    return { url, method: init.method, body: init.body && JSON.parse(String(init.body)) };
  };

  it("getFund valida la respuesta", async () => {
    const f = mockFetch(200, fund);
    expect((await getFund(createApi(() => "t", noop))).rule).toBeNull();
    expect(sent(f)).toMatchObject({ url: "/api/fund" });
    mockFetch(200, { position: {} });
    await expect(getFund(createApi(() => "t", noop))).rejects.toThrow("no tiene el formato");
  });

  it("putFundRule usa PUT con el importe y el día", async () => {
    const f = mockFetch(200, fund);
    await putFundRule(
      createApi(() => "t", noop),
      { amountCents: 5000, weekday: 1 },
    );
    expect(sent(f)).toEqual({
      url: "/api/fund/rule",
      method: "PUT",
      body: { amountCents: 5000, weekday: 1 },
    });
  });

  it("pauseFundRule y postFundAdjustment mandan su cuerpo", async () => {
    const f = mockFetch(200, fund);
    await pauseFundRule(
      createApi(() => "t", noop),
      true,
    );
    expect(sent(f)).toEqual({
      url: "/api/fund/rule/pause",
      method: "POST",
      body: { paused: true },
    });
    const g = mockFetch(200, {
      asOf: "2026-11-10",
      computedUnitsE6: 1,
      unitsE6: 2,
      diffUnitsE6: 1,
    });
    const preview = await postFundAdjustment(
      createApi(() => "t", noop),
      {
        asOf: "2026-11-10",
        unitsE6: 2,
        confirm: false,
      },
    );
    expect(preview.diffUnitsE6).toBe(1);
    expect(sent(g).body).toEqual({ asOf: "2026-11-10", unitsE6: 2, confirm: false });
  });

  it("acceptFundItem acepta las dos respuestas: con asiento o solo «ok» (aportación archivada)", async () => {
    const entry = {
      id: "e1",
      type: "TRANSFER",
      status: "POSTED",
      occurredAt: "2026-11-02T00:00:00.000Z",
      effectiveDate: "2026-11-02",
      description: "x",
      accountId: "a",
      amountCents: -100,
      counterpartAccountId: "b",
      categoryId: null,
      categorySource: null,
      ruleId: null,
      reviewedAt: null,
    };
    mockFetch(200, { entry });
    expect(
      await acceptFundItem(
        createApi(() => "t", noop),
        "f1",
      ),
    ).toHaveProperty("entry");
    const f = mockFetch(200, { ok: true });
    expect(
      await acceptFundItem(
        createApi(() => "t", noop),
        "f/2",
      ),
    ).toEqual({ ok: true });
    expect(sent(f).url).toBe("/api/review/fund/f%2F2/accept");
  });
});

describe("los préstamos (encargo 006, P2)", () => {
  const summary = {
    id: "reforma",
    name: "Reforma",
    lender: "Banco",
    sharePct: 50,
    pendingCents: 100,
    myPendingCents: 50,
    paidPct: 10,
    endsOn: "2027-12-31",
    installmentsLeft: 3,
    paymentCents: 10,
    rateE6: 0,
    closedOn: null,
  };
  const terms = {
    principalCents: 1000,
    signedOn: "2025-12-10",
    firstDueOn: "2026-01-31",
    termMonths: 3,
    rateE6: 0,
    dueRule: "EOM",
    dueDay: null,
    businessDay: "NONE",
    dayCount: "30_360",
    adjustment: "NONE",
  };
  const detail = {
    ...summary,
    terms,
    feeTiers: [],
    rows: [],
    interestPaidCents: 0,
    interestLeftCents: 0,
  };
  const preview = {
    computedPendingCents: 1,
    statedPendingCents: 2,
    diffCents: 1,
    matchedPayments: 0,
    toReview: 0,
  };
  const sent = (f: ReturnType<typeof mockFetch>) => {
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    return { url, method: init.method, body: init.body && JSON.parse(String(init.body)) };
  };
  const api = () => createApi(() => "t", noop);

  it("getLoans y getLoan validan la respuesta", async () => {
    const f = mockFetch(200, [summary]);
    expect((await getLoans(api()))[0]?.id).toBe("reforma");
    expect(sent(f)).toMatchObject({ url: "/api/loans" });
    const g = mockFetch(200, detail);
    expect((await getLoan(api(), "a b")).rows).toEqual([]);
    expect(sent(g)).toMatchObject({ url: "/api/loans/a%20b" });
    mockFetch(200, [{ id: "x" }]);
    await expect(getLoans(api())).rejects.toThrow("no tiene el formato");
  });

  it("previewLoan y createLoan mandan el préstamo por POST", async () => {
    const body = { name: "R" };
    const f = mockFetch(200, preview);
    await previewLoan(api(), body as never);
    expect(sent(f)).toEqual({ url: "/api/loans/preview", method: "POST", body });
    const g = mockFetch(200, detail);
    expect((await createLoan(api(), body as never)).id).toBe("reforma");
    expect(sent(g)).toEqual({ url: "/api/loans", method: "POST", body });
  });

  it("changeLoanRate y setLoanBalance usan la ruta del préstamo", async () => {
    const f = mockFetch(200, {
      paymentBeforeCents: 1,
      paymentAfterCents: 1,
      rewritesPast: false,
      applied: false,
    });
    await changeLoanRate(api(), "reforma", { rateE6: 1, fromInstallment: 2 });
    expect(sent(f)).toEqual({
      url: "/api/loans/reforma/rate",
      method: "POST",
      body: { rateE6: 1, fromInstallment: 2 },
    });
    const g = mockFetch(200, preview);
    await setLoanBalance(api(), "reforma", { on: "2026-11-30", pendingCents: 5 });
    expect(sent(g)).toEqual({
      url: "/api/loans/reforma/balance",
      method: "POST",
      body: { on: "2026-11-30", pendingCents: 5 },
    });
  });
});

describe("los avisos de préstamos (encargo 006, P3)", () => {
  const sent = (f: ReturnType<typeof mockFetch>) => {
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    return { url, method: init.method, body: init.body && JSON.parse(String(init.body)) };
  };

  it("resolveLoanItem manda la respuesta por POST y valida { ok: true }", async () => {
    const f = mockFetch(200, { ok: true });
    await resolveLoanItem(
      createApi(() => "t", noop),
      "lr 1",
      { resolution: "PREPAYMENT", mode: "REDUCE_TERM" },
    );
    expect(sent(f)).toEqual({
      url: "/api/review/loans/lr%201/resolve",
      method: "POST",
      body: { resolution: "PREPAYMENT", mode: "REDUCE_TERM" },
    });
    mockFetch(200, {});
    await expect(
      resolveLoanItem(
        createApi(() => "t", noop),
        "lr_1",
        { resolution: "ACK" },
      ),
    ).rejects.toThrow("no tiene el formato");
  });

  it("undoAction usa su ruta, sin cuerpo", async () => {
    const f = mockFetch(200, { ok: true });
    await undoAction(
      createApi(() => "t", noop),
      "u/1",
    );
    expect(sent(f)).toEqual({ url: "/api/undo/u%2F1", method: "POST", body: undefined });
  });

  it("undoLoanItem usa su ruta, sin cuerpo", async () => {
    const f = mockFetch(200, { ok: true });
    await undoLoanItem(
      createApi(() => "t", noop),
      "lr_1",
    );
    expect(sent(f)).toEqual({
      url: "/api/review/loans/lr_1/undo",
      method: "POST",
      body: undefined,
    });
  });
});

describe("reglas de transferencia y valores a mano (encargo 006, P4)", () => {
  const sent = (f: ReturnType<typeof mockFetch>) => {
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    return { url, method: init.method, body: init.body && JSON.parse(String(init.body)) };
  };
  const rule = {
    id: "tr_pias",
    pattern: "cuotas sucesivas",
    toAccountId: "bbva-pias",
    active: true,
  };
  const info = { target: "home", valueCents: 5, asOf: "2026-03-14", stale: false, history: [] };
  const api = () => createApi(() => "t", noop);

  it("getTransferRules y putTransferRule validan y usan su ruta", async () => {
    const f = mockFetch(200, { rules: [rule] });
    expect((await getTransferRules(api())).rules[0]?.id).toBe("tr_pias");
    expect(sent(f)).toMatchObject({ url: "/api/transfer-rules" });
    const g = mockFetch(200, rule);
    expect((await putTransferRule(api(), "tr pias", { active: false })).id).toBe("tr_pias");
    expect(sent(g)).toEqual({
      url: "/api/transfer-rules/tr%20pias",
      method: "PUT",
      body: { active: false },
    });
    mockFetch(200, { id: "x" });
    await expect(putTransferRule(api(), "x", { active: true })).rejects.toThrow(
      "no tiene el formato",
    );
  });

  it("getValuations pide el objetivo por la consulta y putValuation lo manda por PUT", async () => {
    const f = mockFetch(200, info);
    expect((await getValuations(api(), "home")).valueCents).toBe(5);
    expect(sent(f).url).toBe("/api/valuations?target=home");
    const g = mockFetch(200, info);
    await putValuation(api(), { target: "home", valueCents: 5, asOf: "2026-03-14" });
    expect(sent(g)).toEqual({
      url: "/api/valuations",
      method: "PUT",
      body: { target: "home", valueCents: 5, asOf: "2026-03-14" },
    });
    mockFetch(200, {});
    await expect(getValuations(api(), "home")).rejects.toThrow("no tiene el formato");
  });
});

describe("patrimonio y simulador (encargo 006, P5)", () => {
  const sent = (f: ReturnType<typeof mockFetch>) => {
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    return { url, method: init.method, body: init.body && JSON.parse(String(init.body)) };
  };
  const worth = {
    netCents: 1,
    assetsCents: 2,
    debtsCents: 1,
    assets: [],
    loans: [],
    paidOff: [],
    missingPending: [],
    previousNetCents: null,
    dataAt: "2026-11-12T10:00:00.000Z",
  };
  const result = {
    before: { paymentCents: 1, endsOn: "2030-01-31", interestLeftCents: 2 },
    after: null,
    savedInterestCents: 0,
    installmentsSaved: 0,
    feeCents: 0,
    feeIsMax: false,
    paysOff: false,
  };

  it("getNetWorth lee /api/net-worth y valida su forma", async () => {
    const f = mockFetch(200, worth);
    expect((await getNetWorth(createApi(() => "tok", noop))).netCents).toBe(1);
    expect(sent(f).url).toBe("/api/net-worth");
    mockFetch(200, {});
    await expect(getNetWorth(createApi(() => "tok", noop))).rejects.toThrow("no tiene el formato");
  });

  it("simulateLoan manda el cuerpo por POST a la ruta del préstamo", async () => {
    const f = mockFetch(200, result);
    await simulateLoan(
      createApi(() => "tok", noop),
      "a b",
      {
        amountCents: 5,
        on: "2026-11-30",
        mode: "REDUCE_TERM",
      },
    );
    expect(sent(f)).toEqual({
      url: "/api/loans/a%20b/simulate",
      method: "POST",
      body: { amountCents: 5, on: "2026-11-30", mode: "REDUCE_TERM" },
    });
  });
});

describe("Recibos (encargo 007, P3)", () => {
  /** Api que apunta lo que se le pide y contesta siempre lo mismo. */
  function recorder() {
    const calls: unknown[][] = [];
    const api = {
      get: async (...a: unknown[]) => {
        calls.push([
          "GET",
          ...a.filter(
            (x) => typeof x === "string" || (x && typeof x === "object" && !("parse" in x)),
          ),
        ]);
        return {};
      },
      send: async (method: string, path: string, _s: unknown, body?: unknown) => {
        calls.push([method, path, body]);
        return {};
      },
    } as unknown as Parameters<typeof getBills>[0];
    return { api, calls };
  }

  it("lecturas: el mes (con o sin mes), la hoja, las propuestas y los candidatos", async () => {
    const { api, calls } = recorder();
    await getBills(api, "2026-10");
    await getBills(api);
    await getBill(api, "a b");
    await getBillProposals(api);
    await getPaydayCandidates(api);
    expect(calls).toEqual([
      ["GET", "/api/bills", { month: "2026-10" }],
      ["GET", "/api/bills", { month: undefined }],
      ["GET", "/api/bills/a%20b"],
      ["GET", "/api/bills/proposals"],
      ["GET", "/api/bills/payday-candidates"],
    ]);
  });

  it("escrituras: método, ruta y cuerpo", async () => {
    const { api, calls } = recorder();
    await createBill(api, { proposal: { key: "LUZ", bandCents: 0 } });
    await patchBill(api, "b1", { paused: true });
    await mergeBills(api, "b1", "b 2");
    await deleteBill(api, "b1");
    await deleteBill(api, "b1", true);
    await dismissProposal(api, "LUZ", 0);
    await undismissProposal(api, "LUZ", 0);
    await setPayday(api, "NOMINA");
    await clearPayday(api);
    expect(calls).toEqual([
      ["POST", "/api/bills", { proposal: { key: "LUZ", bandCents: 0 } }],
      ["PATCH", "/api/bills/b1", { paused: true }],
      ["POST", "/api/bills/b1/merge", { otherId: "b 2" }],
      ["DELETE", "/api/bills/b1", undefined],
      ["DELETE", "/api/bills/b1?dismiss=1", undefined],
      ["POST", "/api/bills/proposals/dismiss", { key: "LUZ", bandCents: 0 }],
      ["POST", "/api/bills/proposals/undismiss", { key: "LUZ", bandCents: 0 }],
      ["PUT", "/api/bills/payday", { key: "NOMINA" }],
      ["DELETE", "/api/bills/payday", undefined],
    ]);
  });
});

describe("mes de nómina (encargo 010, P2)", () => {
  it("ajustes y periodo: método, ruta, consulta y cuerpo", async () => {
    const calls: unknown[][] = [];
    const api = {
      get: async (path: string, _s: unknown, query?: unknown) => {
        calls.push(["GET", path, query]);
        return {};
      },
      send: async (method: string, path: string, _s: unknown, body?: unknown) => {
        calls.push([method, path, body]);
        return {};
      },
    } as unknown as Parameters<typeof getAlerts>[0];
    await getAppSettings(api);
    await putAppSettings(api, { monthStart: "PAYDAY" });
    await getPeriod(api);
    await getPeriod(api, "2026-10");
    await getFlow(api);
    await getFlow(api, "2026-10");
    expect(calls).toEqual([
      ["GET", "/api/settings/app", undefined],
      ["PUT", "/api/settings/app", { monthStart: "PAYDAY" }],
      ["GET", "/api/period", undefined],
      ["GET", "/api/period", { month: "2026-10" }],
      ["GET", "/api/reports/flow", undefined],
      ["GET", "/api/reports/flow", { month: "2026-10" }],
    ]);
  });
});

describe("avisos (encargo 008, P3)", () => {
  function recorder() {
    const calls: unknown[][] = [];
    const api = {
      get: async (path: string) => {
        calls.push(["GET", path]);
        return {};
      },
      send: async (method: string, path: string, _s: unknown, body?: unknown) => {
        calls.push([method, path, body]);
        return {};
      },
    } as unknown as Parameters<typeof getAlerts>[0];
    return { api, calls };
  }

  it("lecturas y escrituras: método, ruta y cuerpo", async () => {
    const { api, calls } = recorder();
    await getAlerts(api);
    await getWeek(api);
    await getAlertSettings(api);
    await recomputeAlerts(api);
    await dismissAlert(api, 7);
    await undismissAlert(api, 7);
    await putAlertSettings(api, DEFAULT_ALERT_SETTINGS);
    expect(calls).toEqual([
      ["GET", "/api/alerts"],
      ["GET", "/api/alerts/week"],
      ["GET", "/api/alerts/settings"],
      ["POST", "/api/alerts/recompute", undefined],
      ["POST", "/api/alerts/7/dismiss", undefined],
      ["POST", "/api/alerts/7/undismiss", undefined],
      ["PUT", "/api/alerts/settings", DEFAULT_ALERT_SETTINGS],
    ]);
  });

  it("un 400 de los ajustes trae la frase de cada campo", async () => {
    mockFetch(400, {
      error: "Petición no válida: window.to",
      fields: { "window.to": "La ventana está vacía." },
    });
    const err = await createApi(() => "x", noop)
      .send("PUT", "/api/alerts/settings", OkResponse, {})
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiRequestError);
    expect((err as ApiRequestError).status).toBe(400);
    expect((err as ApiRequestError).fields).toEqual({ "window.to": "La ventana está vacía." });
  });

  it("un error sin campos deja `fields` vacío", async () => {
    mockFetch(500, { error: "Se rompió" });
    const err = await createApi(() => "x", noop)
      .get("/api/x", OkResponse)
      .catch((e: unknown) => e);
    expect((err as ApiRequestError).fields).toBeUndefined();
  });
});

describe("objetivos (encargo 010, P3)", () => {
  it("plan y objetivos: método, ruta y cuerpo", async () => {
    const calls: unknown[][] = [];
    const api = {
      get: async (path: string) => {
        calls.push(["GET", path]);
        return {};
      },
      send: async (method: string, path: string, _s: unknown, body?: unknown) => {
        calls.push([method, path, body]);
        return {};
      },
    } as unknown as Parameters<typeof getAlerts>[0];
    await getPlan(api);
    await createGoal(api, { name: "Viaje", targetCents: 100_000, dueOn: null });
    await patchGoal(api, "g 1", { name: "Japón" });
    await deleteGoal(api, "g1");
    await restoreGoal(api, "g1");
    await saveToGoal(api, "g1", 5_000);
    await releaseFromGoal(api, "g1", 2_000);
    expect(calls).toEqual([
      ["GET", "/api/plan"],
      ["POST", "/api/goals", { name: "Viaje", targetCents: 100_000, dueOn: null }],
      ["PATCH", "/api/goals/g%201", { name: "Japón" }],
      ["DELETE", "/api/goals/g1", undefined],
      ["POST", "/api/goals/g1/restore", undefined],
      ["POST", "/api/goals/g1/save", { cents: 5_000 }],
      ["POST", "/api/goals/g1/release", { cents: 2_000 }],
    ]);
  });
});

describe("CSV de movimientos (encargo 010, P4)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sin conexión: la frase de siempre; sin cabecera de nombre: movimientos.csv", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("sin red");
      }),
    );
    await expect(downloadEntriesCsv({})).rejects.toMatchObject({ status: 0 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Fecha", { status: 200 })),
    );
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    expect(await downloadEntriesCsv({ q: "" })).toEqual({ filename: "movimientos.csv", rows: 0 });
  });

  it("un error sin cuerpo entendible da el código del servidor", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no json", { status: 500 })),
    );
    await expect(downloadEntriesCsv({})).rejects.toThrow("Error 500 del servidor.");
  });

  it("las filas son movimientos, aunque un concepto lleve un salto de línea entre comillas (011, H6)", async () => {
    const csv = 'Fecha;Concepto\r\n2026-11-01;"uno\r\ndos"\r\n2026-11-02;otro\r\n';
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(csv, { status: 200 })),
    );
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    expect((await downloadEntriesCsv({})).rows).toBe(2);
  });
});

describe("csvRecordCount (011, H6)", () => {
  it("cuenta movimientos, no líneas: un salto dentro de comillas no cuenta", () => {
    expect(csvRecordCount('H;C\n1;"a\nb"\n2;c\n')).toBe(2);
    expect(csvRecordCount('H;C\n1;"di ""hola""\nx"\n')).toBe(1);
  });
  it("solo la cabecera, o nada: 0", () => {
    expect(csvRecordCount("H;C\r\n")).toBe(0);
    expect(csvRecordCount("H;C")).toBe(0);
    expect(csvRecordCount("")).toBe(0);
  });
  it("con \r\n y con un último movimiento sin salto final", () => {
    expect(csvRecordCount("H\r\n1\r\n2\r\n")).toBe(2);
    expect(csvRecordCount("H\r\n1\r\n2")).toBe(2);
    expect(csvRecordCount("﻿H\r\n1\r\n")).toBe(1);
  });
});
