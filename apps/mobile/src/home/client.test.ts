import { describe, expect, it } from "vitest";
import { createPanelClient, toHomeInput } from "./client";
import {
  avisoRetraso,
  categorias,
  detalleMes,
  fichaPrestamo,
  gasto,
  hojaRecibo,
  mesRecibos,
  movimiento,
  panel,
  patrimonio,
  plan,
  propuestaRecibo,
  regla,
  simulacion,
} from "./fixtures";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function client(respond: () => Response | Promise<Response>) {
  const urls: string[] = [];
  const headers: Record<string, string>[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    urls.push(url);
    headers.push(init.headers as Record<string, string>);
    return respond();
  }) as unknown as typeof fetch;
  const api = createPanelClient({
    baseUrl: "https://mi-pc.example.ts.net/",
    token: "secreto",
    fetch: impl,
  });
  return { api, urls, headers };
}

describe("cliente del panel", () => {
  it("pide GET /api/panel con el token y valida con PanelResponse", async () => {
    const c = client(() => json(panel()));
    const r = await c.api.loadPanel();
    expect(c.urls).toEqual(["https://mi-pc.example.ts.net/api/panel"]);
    expect(c.headers[0]?.authorization).toBe("Bearer secreto");
    expect(r.ok && r.data.balance.totalCents).toBe(1688535);
    expect(toHomeInput(r)).toEqual({ status: "ok", panel: panel() });
  });

  it("una respuesta que no cumple PanelResponse es un error con su causa", async () => {
    const { investments: _i, ...sinHueco } = panel();
    const r = await client(() => json(sinHueco)).api.loadPanel();
    expect(toHomeInput(r)).toEqual({
      status: "error",
      cause: "La respuesta del servidor no tiene el formato esperado.",
    });
  });

  it("un 500 da el estado de error con la frase del servidor", async () => {
    const r = await client(() => json({ error: "Se cayó la base." }, 500)).api.loadPanel();
    expect(toHomeInput(r)).toEqual({ status: "error", cause: "Se cayó la base." });
  });

  it("un 500 sin frase da el código", async () => {
    const r = await client(() => new Response("roto", { status: 500 })).api.loadPanel();
    expect(toHomeInput(r)).toEqual({ status: "error", cause: "Error 500 del servidor." });
  });

  it("un fallo de red da el estado de error con su causa", async () => {
    const r = await client(() =>
      Promise.reject(new TypeError("Network request failed")),
    ).api.loadPanel();
    expect(toHomeInput(r)).toEqual({
      status: "error",
      cause: "No llego al servidor. ¿Está Tailscale conectado y el PC encendido?",
    });
  });
});

describe("cliente de patrimonio y préstamos (encargo 006, P6)", () => {
  it("getNetWorth pide GET /api/net-worth y valida con NetWorthResponse", async () => {
    const c = client(() => json(patrimonio()));
    const r = await c.api.getNetWorth();
    expect(c.urls).toEqual(["https://mi-pc.example.ts.net/api/net-worth"]);
    expect(r.ok && r.data.netCents).toBe(12748200);
    const mala = await client(() => json({ nada: true })).api.getNetWorth();
    expect(!mala.ok && mala.error.kind).toBe("INVALID");
  });

  it("getAccounts pide GET /api/accounts y valida con AccountsResponse (013)", async () => {
    const cuenta = {
      id: "personal",
      name: "Cuenta de prueba",
      type: "ASSET",
      imported: true,
      balanceCents: 100,
      openingBalanceCents: 0,
      openingDate: "2026-01-01",
      lastMovementDate: null,
    };
    const c = client(() => json({ accounts: [cuenta] }));
    const r = await c.api.getAccounts();
    expect(c.urls).toEqual(["https://mi-pc.example.ts.net/api/accounts"]);
    expect(r.ok && r.data.accounts[0]?.id).toBe("personal");
    const mala = await client(() => json({ accounts: [{ id: 1 }] })).api.getAccounts();
    expect(!mala.ok && mala.error.kind).toBe("INVALID");
  });

  it("P9: una respuesta sin los campos de la vivienda (servidor anterior) se lee con sus valores por defecto", async () => {
    const vieja = patrimonio() as Record<string, unknown>;
    const assets = (vieja.assets as Array<Record<string, unknown>>).map(
      ({
        loanIds: _a,
        linkedPendingCents: _b,
        ownedCents: _c,
        ownedPct: _d,
        ownedMissing: _e,
        ...a
      }) => a,
    );
    const loans = (vieja.loans as Array<Record<string, unknown>>).map(
      ({ securesHome: _s, ...l }) => l,
    );
    const r = await client(() => json({ ...vieja, assets, loans })).api.getNetWorth();
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const home = r.data.assets.find((a) => a.kind === "HOME");
    expect(home).toMatchObject({
      loanIds: [],
      ownedCents: null,
      ownedPct: null,
      ownedMissing: null,
    });
    expect(r.data.loans[0]?.securesHome).toBe(false);
  });

  it("getLoan pide la ficha con el id escapado", async () => {
    const c = client(() => json(fichaPrestamo()));
    const r = await c.api.getLoan("a b");
    expect(c.urls).toEqual(["https://mi-pc.example.ts.net/api/loans/a%20b"]);
    expect(r.ok && r.data.rows).toHaveLength(6);
    const falta = await client(() => json({ error: "No existe el préstamo x." }, 404)).api.getLoan(
      "x",
    );
    expect(!falta.ok && falta.error.message).toBe("No existe el préstamo x.");
  });

  it("simulateLoan manda el cuerpo por POST y no escribe nada en el cliente", async () => {
    let cuerpo: unknown;
    const impl = (async (_url: string, init: RequestInit) => {
      cuerpo = JSON.parse(String(init.body));
      return json(simulacion());
    }) as unknown as typeof fetch;
    const api = createPanelClient({ baseUrl: "https://x.example.ts.net", token: "t", fetch: impl });
    const r = await api.simulateLoan("hipoteca", {
      amountCents: 500000,
      on: "2026-11-30",
      mode: "REDUCE_TERM",
    });
    expect(cuerpo).toEqual({ amountCents: 500000, on: "2026-11-30", mode: "REDUCE_TERM" });
    expect(r.ok && r.data.savedInterestCents).toBe(12000);
  });
});

describe("cliente de Recibos (007, P5)", () => {
  it("pide el mes, la hoja y las propuestas con GET y valida las respuestas", async () => {
    const mes = client(() => json(mesRecibos()));
    const r = await mes.api.getBills("2026-10");
    expect(mes.urls).toEqual(["https://mi-pc.example.ts.net/api/bills?month=2026-10"]);
    expect(r.ok && r.data.totals.bills.leftCents).toBe(10390);
    const hoy = client(() => json(mesRecibos()));
    await hoy.api.getBills();
    expect(hoy.urls).toEqual(["https://mi-pc.example.ts.net/api/bills"]);
    const hoja = client(() => json(hojaRecibo()));
    expect((await hoja.api.getBill("a/b")).ok).toBe(true);
    expect(hoja.urls).toEqual(["https://mi-pc.example.ts.net/api/bills/a%2Fb"]);
    const props = client(() => json([propuestaRecibo()]));
    const p = await props.api.getBillProposals();
    expect(p.ok && p.data).toHaveLength(1);
    expect(props.urls).toEqual(["https://mi-pc.example.ts.net/api/bills/proposals"]);
  });

  it("una respuesta que no cumple el esquema es un error", async () => {
    const r = await client(() => json({ month: "2026-11" })).api.getBills();
    expect(r.ok).toBe(false);
  });

  it("crea, quita y descarta con los métodos y cuerpos del servidor", async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const impl = (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        method: String(init.method),
        body: init.body ? JSON.parse(String(init.body)) : undefined,
      });
      return json(
        url.endsWith("/api/bills") ? hojaRecibo() : { ok: true },
        url.endsWith("/api/bills") ? 201 : 200,
      );
    }) as unknown as typeof fetch;
    const api = createPanelClient({ baseUrl: "https://x.example/", token: "t", fetch: impl });
    expect((await api.createBill({ proposal: { key: "A", bandCents: 0 } })).ok).toBe(true);
    expect((await api.patchBill("b1", { paused: true })).ok).toBe(false);
    expect((await api.deleteBill("b1", true)).ok).toBe(true);
    expect((await api.deleteBill("b1")).ok).toBe(true);
    expect((await api.dismissProposal("A", 10)).ok).toBe(true);
    expect((await api.undismissProposal("A", 10)).ok).toBe(true);
    expect((await api.undo("u1")).ok).toBe(true);
    expect(calls.map((c) => `${c.method} ${c.url.replace("https://x.example", "")}`)).toEqual([
      "POST /api/bills",
      "PATCH /api/bills/b1",
      "DELETE /api/bills/b1?dismiss=1",
      "DELETE /api/bills/b1",
      "POST /api/bills/proposals/dismiss",
      "POST /api/bills/proposals/undismiss",
      "POST /api/undo/u1",
    ]);
    expect(calls[0]?.body).toEqual({ proposal: { key: "A", bandCents: 0 } });
    expect(calls[1]?.body).toEqual({ paused: true });
    expect(calls[4]?.body).toEqual({ key: "A", bandCents: 10 });
  });
});

describe("cliente de avisos (encargo 008, P4)", () => {
  it("getAlerts pide GET /api/alerts y valida con AlertsResponse", async () => {
    const c = client(() =>
      json({ open: [avisoRetraso], recent: [], importantCount: 1, lastRunAt: null, allOff: false }),
    );
    const r = await c.api.getAlerts();
    expect(c.urls).toEqual(["https://mi-pc.example.ts.net/api/alerts"]);
    expect(r.ok && r.data.open[0]?.id).toBe(11);
  });

  it("getWeek acepta null (aún no hay resumen)", async () => {
    const r = await client(() => json(null)).api.getWeek();
    expect(r).toEqual({ ok: true, data: null });
  });

  it("dismissAlert y undismissAlert usan POST con el id", async () => {
    const c = client(() => json(avisoRetraso));
    await c.api.dismissAlert(11);
    await c.api.undismissAlert(11);
    expect(c.urls).toEqual([
      "https://mi-pc.example.ts.net/api/alerts/11/dismiss",
      "https://mi-pc.example.ts.net/api/alerts/11/undismiss",
    ]);
  });

  it("un 409 al deshacer trae la frase del servidor", async () => {
    const r = await client(() =>
      json({ error: "Ese aviso ya se resolvió." }, 409),
    ).api.undismissAlert(11);
    expect(r).toMatchObject({ ok: false, error: { kind: "REJECTED", status: 409 } });
  });

  it("recomputeAlerts devuelve el recuento", async () => {
    const r = await client(() =>
      json({ day: "2026-11-07", created: 1, resolved: 0 }),
    ).api.recomputeAlerts();
    expect(r.ok && r.data.created).toBe(1);
  });

  it("getNotification valida con NotificationResponse", async () => {
    const r = await client(() =>
      json({ alerts: [avisoRetraso], week: null }),
    ).api.getNotification();
    expect(r.ok && r.data.alerts?.length).toBe(1);
  });

  it("postNotified manda el cuerpo y acepta el 204 sin cuerpo", async () => {
    const bodies: string[] = [];
    const impl = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return new Response(null, { status: 204 });
    }) as unknown as typeof fetch;
    const api = createPanelClient({ baseUrl: "https://x.example", token: "t", fetch: impl });
    const r = await api.postNotified({ alertIds: [11, 12], weekStart: "2026-11-02" });
    expect(r.ok).toBe(true);
    expect(JSON.parse(bodies[0] as string)).toEqual({
      alertIds: [11, 12],
      weekStart: "2026-11-02",
    });
  });
});

describe("cliente del panel: «El mes empieza» (010, P2)", () => {
  const periodo = {
    month: "2026-11",
    from: "2026-10-30",
    to: "2026-11-29",
    kind: "PAYDAY",
    late: false,
    expectedOn: null,
    note: null,
  };

  const ajuste = { sharedAccountId: null, spendCap: { on: false, cents: null } };

  it("lee y guarda el ajuste con PUT /api/settings/app", async () => {
    const c = client(() => json({ ...ajuste, monthStart: "PAYDAY" }));
    const r = await c.api.putAppSettings({ monthStart: "PAYDAY" });
    expect(c.urls).toEqual(["https://mi-pc.example.ts.net/api/settings/app"]);
    expect(r.ok && r.data.monthStart).toBe("PAYDAY");
    const g = await client(() => json({ ...ajuste, monthStart: "DAY_1" })).api.getAppSettings();
    expect(g.ok && g.data.monthStart).toBe("DAY_1");
  });

  it("pide el periodo, el de hoy o el de un mes", async () => {
    const c = client(() => json(periodo));
    const r = await c.api.getPeriod();
    await c.api.getPeriod("2026-11");
    expect(c.urls[0]).toBe("https://mi-pc.example.ts.net/api/period");
    expect(c.urls[1]).toContain("month=2026-11");
    expect(r.ok && r.data.from).toBe("2026-10-30");
  });
});

describe("objetivos y techo (encargo 010, P3)", () => {
  it("pide el plan y valida con PlanResponse", async () => {
    const c = client(() => json(plan()));
    const r = await c.api.getPlan();
    expect(c.urls).toEqual(["https://mi-pc.example.ts.net/api/plan"]);
    expect(r.ok && r.data.goals).toHaveLength(1);
  });

  it("crear, apartar, quitar, borrar y deshacer: ruta y método", async () => {
    const seen: { url: string; method: string; body: unknown }[] = [];
    const impl = (async (url: string, init: RequestInit) => {
      seen.push({
        url,
        method: init.method ?? "GET",
        body: init.body ? JSON.parse(init.body as string) : undefined,
      });
      const goal = plan().goals[0];
      if (init.method === "DELETE") return json({ ok: true });
      return url.endsWith("/api/goals") || url.endsWith("/restore")
        ? json(goal, 201)
        : json(plan());
    }) as unknown as typeof fetch;
    const api = createPanelClient({ baseUrl: "https://x.example.ts.net", token: "t", fetch: impl });
    await api.createGoal({ name: "Viaje", targetCents: 100_000, dueOn: null });
    await api.patchGoal("g1", { name: "Japón" });
    await api.saveToGoal("g 1", 2_000);
    await api.releaseFromGoal("g1", 500);
    await api.deleteGoal("g1");
    await api.restoreGoal("g1");
    expect(seen.map((s) => `${s.method} ${s.url.replace("https://x.example.ts.net", "")}`)).toEqual(
      [
        "POST /api/goals",
        "PATCH /api/goals/g1",
        "POST /api/goals/g%201/save",
        "POST /api/goals/g1/release",
        "DELETE /api/goals/g1",
        "POST /api/goals/g1/restore",
      ],
    );
    expect(seen[2]?.body).toEqual({ cents: 2_000 });
  });
});

describe("panel del móvil (encargo 015)", () => {
  it("Inicio deja pasar el gasto del mes y del año que manda el servidor", async () => {
    const r = await client(() => json(panel({ spending: gasto() }))).api.loadPanel();
    const input = toHomeInput(r);
    expect(input.status === "ok" && input.panel.spending?.totalCents).toBe(176840);
  });

  it("el detalle del mes pide su mes y valida con MonthDetailResponse", async () => {
    const c = client(() => json(detalleMes()));
    const r = await c.api.getMonth("2026-10");
    expect(c.urls[0]).toBe("https://mi-pc.example.ts.net/api/reports/month?month=2026-10");
    expect(r.ok && r.data.categories).toHaveLength(2);
    await c.api.getMonth();
    expect(c.urls[1]).toBe("https://mi-pc.example.ts.net/api/reports/month");
  });

  it("la hoja de un movimiento usa las mismas rutas que la web", async () => {
    const seen: { url: string; method: string; body: unknown }[] = [];
    const respuestas: Record<string, unknown> = {
      "GET /api/entries/e%201": movimiento(),
      "GET /api/entries/e1/merchant": { merchant: "CENA", others: 2, manual: 0, ruleId: "r1" },
      "PATCH /api/entries/e1": {
        entry: movimiento(),
        rule: null,
        ruleCreated: false,
        appliedCount: 0,
      },
      "GET /api/rules/r1/impact": { rule: regla, entries: 3 },
      "POST /api/rules/r1/recategorize": { rule: regla, changed: 3 },
      "DELETE /api/rules/r1": { ok: true },
      "GET /api/entries/e1/reimbursement-candidates": { remainingCents: 0, candidates: [] },
      "POST /api/reimbursements": {
        id: "x1",
        incomeEntryId: "i1",
        expenseEntryId: "e1",
        cents: 1000,
      },
      "DELETE /api/reimbursements/x1": { ok: true },
      "POST /api/entries/e1/transfer": movimiento({ type: "TRANSFER" }),
      "DELETE /api/entries/e1/transfer": movimiento(),
      "GET /api/categories": { categories: categorias },
    };
    const impl = (async (url: string, init: RequestInit) => {
      const method = init.method ?? "GET";
      const path = url.replace("https://x.example.ts.net", "");
      seen.push({
        url: path,
        method,
        body: init.body ? JSON.parse(init.body as string) : undefined,
      });
      return json(
        respuestas[`${method} ${path}`] ?? { error: "no" },
        respuestas[`${method} ${path}`] ? 200 : 404,
      );
    }) as unknown as typeof fetch;
    const api = createPanelClient({ baseUrl: "https://x.example.ts.net", token: "t", fetch: impl });
    const todas = await Promise.all([
      api.getEntry("e 1"),
      api.getMerchantImpact("e1"),
      api.patchEntry("e1", { categoryId: "ocio", createRule: false, allOfMerchant: false }),
      api.getRuleImpact("r1"),
      api.recategorizeRule("r1", "ocio"),
      api.deleteRule("r1"),
      api.getRefundCandidates("e1"),
      api.createRefund({ incomeEntryId: "i1", expenseEntryId: "e1" }),
      api.deleteRefund("x1"),
      api.markTransfer("e1"),
      api.unmarkTransfer("e1"),
      api.getCategories(),
    ]);
    expect(todas.every((r) => r.ok)).toBe(true);
    expect(seen.find((s) => s.method === "PATCH")?.body).toEqual({
      categoryId: "ocio",
      createRule: false,
      allOfMerchant: false,
    });
    expect(seen.find((s) => s.url.endsWith("/recategorize"))?.body).toEqual({ categoryId: "ocio" });
  });

  it("un «no» del servidor llega con su frase (la hoja la enseña tal cual)", async () => {
    const r = await client(() =>
      json({ error: "La devolución pasa de lo que costó el gasto." }, 400),
    ).api.createRefund({ incomeEntryId: "i1", expenseEntryId: "e1" });
    expect(!r.ok && r.error).toEqual({
      kind: "REJECTED",
      message: "La devolución pasa de lo que costó el gasto.",
      status: 400,
    });
  });
});
