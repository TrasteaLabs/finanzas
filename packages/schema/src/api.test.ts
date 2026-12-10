import { describe, expect, it } from "vitest";
import {
  AccountSummary,
  CorrectRequest,
  CreateRuleRequest,
  DashboardQuery,
  DryRunQuery,
  EntriesQuery,
  HealthResponse,
  IngestEventResult,
  IngestRequest,
  PanelGroup,
  PanelResponse,
  ResultsQuery,
  ReviewResponse,
  UpdateCategoryRequest,
} from "./api";
import { NetWorthResponse, PanelLoanPayment } from "./loan";

const notification = {
  id: 1,
  package: "com.google.android.apps.walletnfcrel",
  postedAt: 1_762_000_000_000,
  postedAtIso: "2025-11-01T12:26:40.000Z",
  otpDetected: false,
  title: "Cafetería",
  text: "3,20 € con Visa ••1234",
  bigText: null,
  subText: null,
  extras: { key: "0|wallet|1", channelId: "pagos", extraNuevo: true },
};
const event = {
  type: "NOTIFICATION",
  localEventId: "0b8e4c55-62f4-4b8d-9e0f-5c1a1b1d2e3f",
  capturedAt: "2025-11-01T12:26:41.000Z",
  notification,
};

describe("contratos de la API", () => {
  it("health exige ok y una versión de esquema", () => {
    expect(HealthResponse.parse({ ok: true, schemaVersion: 2 }).schemaVersion).toBe(2);
    expect(HealthResponse.safeParse({ ok: false, schemaVersion: 2 }).success).toBe(false);
  });

  it("una cuenta del resumen es propia y puede no estar importada", () => {
    const base = {
      id: "bbva-personal",
      name: "BBVA",
      type: "ASSET",
      imported: false,
      balanceCents: 100,
      openingBalanceCents: 100,
      openingDate: "2026-01-01",
      lastMovementDate: null,
    };
    expect(AccountSummary.parse(base).imported).toBe(false);
    expect(AccountSummary.safeParse({ ...base, type: "EXPENSE" }).success).toBe(false);
    expect(AccountSummary.safeParse({ ...base, balanceCents: 1.5 }).success).toBe(false);
  });

  it("los filtros de movimientos convierten el límite y aceptan categoryId=none", () => {
    const q = EntriesQuery.parse({ limit: "50", categoryId: "none", from: "2026-01-01" });
    expect(q.limit).toBe(50);
    expect(EntriesQuery.safeParse({ limit: "0" }).success).toBe(false);
    expect(EntriesQuery.safeParse({ limit: "2.5" }).success).toBe(false);
    expect(EntriesQuery.safeParse({ status: "BORRADO" }).success).toBe(false);
  });

  it("corregir aplica al grupo por defecto", () => {
    expect(CorrectRequest.parse({ categoryId: "ocio" }).applyToGroup).toBe(true);
    expect(CorrectRequest.safeParse({ categoryId: "ocio", otro: 1 }).success).toBe(false);
  });

  it("una regla de la fase 2 solo pone categoría", () => {
    const match = { field: "description", operator: "EQUALS", value: "MERCADONA" };
    expect(CreateRuleRequest.safeParse({ match, action: { categoryId: "s" } }).success).toBe(true);
    expect(CreateRuleRequest.safeParse({ match, action: { payeeId: "p" } }).success).toBe(false);
  });

  it("actualizar una categoría exige algún cambio", () => {
    expect(UpdateCategoryRequest.safeParse({}).success).toBe(false);
    expect(UpdateCategoryRequest.safeParse({ parentId: null }).success).toBe(true);
    expect(UpdateCategoryRequest.safeParse({ color: "rojo" }).success).toBe(false);
  });

  it("el dashboard pide un mes YYYY-MM", () => {
    expect(DashboardQuery.safeParse({ month: "2026-11" }).success).toBe(true);
    expect(DashboardQuery.safeParse({ month: "2026-13" }).success).toBe(false);
    expect(DashboardQuery.safeParse({ month: "2026-1" }).success).toBe(false);
  });

  it("la ingesta acepta un lote de 1 a 200 notificaciones en bruto", () => {
    const req = IngestRequest.parse({ device: "movil", events: [event] });
    const first = req.events[0];
    expect(first?.type === "NOTIFICATION" && first.notification.extras.extraNuevo).toBe(true);
    expect(IngestRequest.safeParse({ device: "movil", events: [] }).success).toBe(false);
    expect(IngestRequest.safeParse({ device: "", events: [event] }).success).toBe(false);
    expect(IngestRequest.safeParse({ device: "x".repeat(65), events: [event] }).success).toBe(
      false,
    );
    const many = Array.from({ length: 201 }, () => event);
    expect(IngestRequest.safeParse({ device: "movil", events: many }).success).toBe(false);
    const cash = { ...event, type: "CASH" }; // el efectivo ya no existe
    expect(IngestRequest.safeParse({ device: "movil", events: [cash] }).success).toBe(false);
    const noUuid = { ...event, localEventId: "1" };
    expect(IngestRequest.safeParse({ device: "movil", events: [noUuid] }).success).toBe(false);
  });

  it("un resultado de ingesta admite los motivos del parser y NO_ACCOUNT", () => {
    const base = { localEventId: event.localEventId };
    expect(IngestEventResult.safeParse({ ...base, status: "IGNORED", reason: "OTP" }).success).toBe(
      true,
    );
    const noAccount = { ...base, status: "PENDING_REVIEW", reason: "NO_ACCOUNT" };
    expect(IngestEventResult.safeParse(noAccount).success).toBe(true);
    expect(IngestEventResult.safeParse({ ...base, status: "OTRO" }).success).toBe(false);
  });

  it("la cola de la fase 2 sigue validando sin parejas ni notificaciones", () => {
    const review = ReviewResponse.parse({
      uncategorized: [],
      pending: [],
      transfers: [],
      months: [],
    });
    expect(review.matches).toEqual([]);
    expect(review.notifications).toEqual([]);
    expect(review.fund).toEqual([]);
  });

  it("una respuesta de la cola sin `loans` sigue validando (la app instalada)", () => {
    const review = ReviewResponse.parse({
      uncategorized: [],
      pending: [],
      transfers: [],
      months: [],
    });
    expect(review.loans).toEqual([]);
  });

  it("un aviso de préstamo valida y uno con otro tipo no", () => {
    const item = {
      id: "lr_1",
      loanId: "hipoteca",
      loanName: "Hipoteca",
      kind: "UNMATCHED",
      entry: null,
      dueOn: "2026-01-30",
      expectedCents: 51_577,
      explanation: "La cuota fue 600,00 € y se esperaba 515,77 €.",
    };
    const base = { uncategorized: [], pending: [], transfers: [], months: [] };
    expect(ReviewResponse.parse({ ...base, loans: [item] }).loans).toHaveLength(1);
    expect(ReviewResponse.safeParse({ ...base, loans: [{ ...item, kind: "OTRO" }] }).success).toBe(
      false,
    );
    expect(
      ReviewResponse.safeParse({ ...base, loans: [{ ...item, explanation: "" }] }).success,
    ).toBe(false);
  });

  it("un aviso del fondo valida y uno con otro tipo no", () => {
    const item = {
      id: "fr_1",
      kind: "RECLASSIFY",
      entry: null,
      dueDate: null,
      amountCents: 5000,
      explanation: "Esta compra del fondo la pusiste en «Otros».",
    };
    const ok = ReviewResponse.parse({
      uncategorized: [],
      pending: [],
      transfers: [],
      months: [],
      fund: [item],
    });
    expect(ok.fund).toHaveLength(1);
    expect(
      ReviewResponse.safeParse({
        uncategorized: [],
        pending: [],
        transfers: [],
        months: [],
        fund: [{ ...item, kind: "OTRO" }],
      }).success,
    ).toBe(false);
  });

  describe("PanelResponse (encargo 002, H1)", () => {
    const panel = {
      today: "2026-11-07",
      month: "2026-11",
      dataAsOf: "2026-11-07T06:02:00.000Z",
      balance: {
        totalCents: -31240,
        previousCloseCents: null,
        previousCloseDate: null,
        excludesInvestments: true,
        investmentsPriceDate: null,
      },
      accounts: [
        {
          accountId: "efectivo",
          name: "Efectivo",
          balanceCents: -31240,
          source: "MANUAL",
          updatedAt: null,
        },
      ],
      history: [{ month: "2026-11", date: "2026-11-07", closeCents: -31240 }],
      incomeExpense: { incomeCents: 0, expenseCents: 0, previous: null },
      groups: [
        {
          categoryId: null,
          name: "Sin categoría",
          icon: null,
          totalCents: 100,
          averagePrevious3Cents: null,
          isNew: true,
          details: [],
        },
      ],
      recent: [],
      reviewPendingCount: 0,
      investments: null,
    };

    it("valida un panel con saldo negativo, sin historia previa y un grupo sin categoría", () => {
      expect(PanelResponse.safeParse(panel).success).toBe(true);
    });

    it("los avisos son opcionales (008): sin ellos y con null valida; con los 3 primeros valida; con 4, no", () => {
      expect(PanelResponse.safeParse(panel).success).toBe(true);
      expect(PanelResponse.safeParse({ ...panel, alerts: null }).success).toBe(true);
      const view = {
        id: 1,
        key: "nomina:2026-12-04",
        type: "PAYDAY_SHORT",
        level: "IMPORTANT",
        state: "OPEN",
        createdOn: "2026-11-15",
        facts: {
          type: "PAYDAY_SHORT",
          accountId: "a",
          paydayOn: "2026-12-04",
          balanceCents: 100,
          pendingCents: 300,
          shortCents: 200,
        },
      };
      const alerts = {
        top: [view],
        openCount: 1,
        importantCount: 1,
        lastRunAt: "2026-11-15T08:00:00.000Z",
        allOff: false,
        week: null,
      };
      expect(PanelResponse.safeParse({ ...panel, alerts }).success).toBe(true);
      expect(
        PanelResponse.safeParse({ ...panel, alerts: { ...alerts, top: [view, view, view, view] } })
          .success,
      ).toBe(false);
    });

    it("la tarjeta de Recibos es opcional (007, H9): sin ella, null o con ella valida; incompleta, no", () => {
      expect(PanelResponse.safeParse(panel).success).toBe(true);
      expect(PanelResponse.safeParse({ ...panel, bills: null }).success).toBe(true);
      const bills = {
        month: "2026-11",
        paidCents: 100,
        leftCents: 50,
        freeCents: null,
        paydayOn: null,
      };
      expect(PanelResponse.safeParse({ ...panel, bills }).success).toBe(true);
      expect(PanelResponse.safeParse({ ...panel, bills: { month: "2026-11" } }).success).toBe(
        false,
      );
    });

    const investments = {
      fundId: "fidelity-msci-world",
      isin: "IE00BYX5NX33",
      name: "Fidelity MSCI World Index Fund EUR P Acc",
      unitsE6: 70_000_000,
      plannedUnitsE6: 0,
      contributedCents: 100_000,
      plannedCents: 0,
      price: { date: "2026-11-05", navE4: 143_854, source: "YAHOO" },
      valueCents: 100_700,
      gainCents: 700,
      gainBasisPoints: 70,
      pendingPriceCount: 0,
      lastStatementDate: "2026-11-01",
      statementStale: false,
      plannedCount: 0,
    };

    it("sin el fondo: inversiones null y «sin contar inversiones» (H7)", () => {
      expect(PanelResponse.safeParse({ ...panel, investments: {} }).success).toBe(false);
      expect(PanelResponse.safeParse({ ...panel, investments: null }).success).toBe(true);
    });

    it("con el fondo: la tarjeta, el saldo con todo y la fecha del precio (H7, H8)", () => {
      const withFund = {
        ...panel,
        balance: {
          ...panel.balance,
          excludesInvestments: false,
          investmentsPriceDate: "2026-11-05",
        },
        investments,
      };
      expect(PanelResponse.safeParse(withFund).success).toBe(true);
      // Sin precio todavía: el fondo cuenta a coste y la fecha va vacía.
      const noPrice = {
        ...withFund,
        investments: { ...investments, price: null, valueCents: null, gainCents: null },
      };
      expect(PanelResponse.safeParse(noPrice).success).toBe(true);
      expect(
        PanelResponse.safeParse({
          ...withFund,
          investments: { ...investments, statementStale: undefined },
        }).success,
      ).toBe(false);
    });

    it("la cuenta del panel y la de Cuentas admiten el valor de mercado y la proyección (H8)", () => {
      const account = { ...panel.accounts[0], marketValueCents: 100_700, projection: null };
      expect(PanelResponse.safeParse({ ...panel, accounts: [account] }).success).toBe(true);
      const projected = { ...account, projection: { cents: 90_000, plannedCount: 2 } };
      expect(PanelResponse.safeParse({ ...panel, accounts: [projected] }).success).toBe(true);
      const bad = { ...account, projection: { cents: 90_000, plannedCount: -1 } };
      expect(PanelResponse.safeParse({ ...panel, accounts: [bad] }).success).toBe(false);
      const summary = AccountSummary.parse({
        id: "myinvestor-fondo",
        name: "Fondo",
        type: "ASSET",
        imported: true,
        balanceCents: 100_000,
        openingBalanceCents: 0,
        openingDate: "2025-01-01",
        lastMovementDate: null,
        marketValueCents: 100_700,
        projection: { cents: 90_000, plannedCount: 1 },
      });
      expect(summary.marketValueCents).toBe(100_700);
      expect(summary.projection).toEqual({ cents: 90_000, plannedCount: 1 });
    });

    it("la frase del mes ya no es del contrato (encargo 013)", () => {
      expect(Object.keys(PanelResponse.shape)).not.toContain("sentence");
    });

    it("como mucho 12 cierres, 5 movimientos y fechas sin zona", () => {
      const close = { month: "2026-11", date: "2026-11-07", closeCents: 0 };
      expect(PanelResponse.safeParse({ ...panel, history: Array(13).fill(close) }).success).toBe(
        false,
      );
      expect(
        PanelResponse.safeParse({ ...panel, dataAsOf: "2026-11-07T07:02:00+01:00" }).success,
      ).toBe(false);
      expect(PanelResponse.safeParse({ ...panel, reviewPendingCount: -1 }).success).toBe(false);
    });
  });
});

describe("PanelResponse: campos del 006 (P5)", () => {
  it("un grupo sin `section` sigue valiendo (es corriente), y un panel sin netWorth ni loanPayments sigue valiendo", () => {
    const group = PanelGroup.parse({
      categoryId: "x",
      name: "Casa",
      icon: null,
      totalCents: 1,
      averagePrevious3Cents: null,
      isNew: false,
      details: [],
    });
    expect(group.section).toBeUndefined();
    expect(PanelGroup.parse({ ...group, section: "LOANS" }).section).toBe("LOANS");
    expect(PanelGroup.safeParse({ ...group, section: "OTRO" }).success).toBe(false);
  });

  it("NetWorthResponse y PanelLoanPayment validan", () => {
    const loan = {
      id: "a",
      name: "Hipoteca",
      lender: "Banco",
      sharePct: 100,
      pendingCents: 100,
      myPendingCents: 100,
      paidPct: 0,
      endsOn: "2040-01-31",
      installmentsLeft: 12,
      paymentCents: 10,
      rateE6: 0,
      closedOn: null,
    };
    expect(
      NetWorthResponse.parse({
        netCents: -5,
        assetsCents: 95,
        debtsCents: 100,
        assets: [],
        loans: [loan],
        paidOff: [],
        missingPending: [],
        previousNetCents: null,
        dataAt: "2026-11-12T10:00:00.000Z",
      }).netCents,
    ).toBe(-5);
    const pay = PanelLoanPayment.parse({
      loanId: "a",
      name: "Hipoteca",
      paymentCents: 10,
      netCents: 10,
      paidOn: null,
      compensationPending: false,
    });
    expect(pay.compensationName).toBeNull();
  });
});

describe("DryRunQuery (encargo 008)", () => {
  it("por defecto 12 meses; de 1 a 12; fuera de eso, no valida", () => {
    expect(DryRunQuery.parse({}).months).toBe(12);
    expect(DryRunQuery.parse({ months: "3" }).months).toBe(3);
    for (const months of ["0", "13", "x", "1.5"]) {
      expect(DryRunQuery.safeParse({ months }).success).toBe(false);
    }
  });
});

describe("ResultsQuery (encargo 009)", () => {
  it("acepta un mes, un rango y los tres modos", () => {
    expect(ResultsQuery.parse({ from: "2026-10" })).toEqual({
      from: "2026-10",
      compare: "previous",
    });
    expect(ResultsQuery.parse({ from: "2026-01", to: "2026-10", compare: "avg3" }).compare).toBe(
      "avg3",
    );
    for (const compare of ["previous", "last_year", "avg3"]) {
      expect(ResultsQuery.safeParse({ from: "2026-10", compare }).success).toBe(true);
    }
  });

  it("24 meses valen y 25 no, con su frase", () => {
    expect(ResultsQuery.safeParse({ from: "2024-11", to: "2026-10" }).success).toBe(true);
    const r = ResultsQuery.safeParse({ from: "2024-10", to: "2026-10" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("El periodo no puede pasar de 24 meses.");
  });

  it("rechaza «to» anterior a «from», un modo raro y campos de más", () => {
    const r = ResultsQuery.safeParse({ from: "2026-10", to: "2026-09" });
    expect(r.error?.issues[0]?.message).toBe("«to» no puede ser anterior a «from».");
    expect(ResultsQuery.safeParse({ from: "2026-10", compare: "x" }).success).toBe(false);
    expect(ResultsQuery.safeParse({ from: "2026-10", extra: 1 }).success).toBe(false);
    expect(ResultsQuery.safeParse({ from: "2026-13" }).success).toBe(false);
  });
});
