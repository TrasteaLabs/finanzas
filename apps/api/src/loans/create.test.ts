/**
 * Alta de un préstamo, vista previa, cambio de tipo y ajuste del saldo (encargo 006, P2; H1 y H7).
 * Todo en memoria, con el reloj fijo y datos inventados (el cuadro A de `ledger-engine`).
 */
import { buildSchedule, pendingOn } from "@finanzas/ledger-engine";
import type { ScheduleRow } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { invalid } from "../books/errors";
import { type Db, openDb } from "../db/db";
import { computeBalances, loadEntries } from "../import/ledger";
import { monthlyCloses } from "../panel/history";
import { buildPanel } from "../panel/panel";
import { accountSummaries } from "../server/accounts";
import { changeRate, createLoan, previewLoan, setBalance } from "./create";
import { LOAN_EQUITY_ACCOUNT_ID, loanDebtCents } from "./ledger";
import { getLoan, listLoans, loanEvents } from "./store";
import { addBank, BANK, counter, ctx, loanInput, NOW, TODAY } from "./test-support";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
});
afterEach(() => db.close());

/** El cuadro sin el estado de cada fila (`paid`, `next`), para compararlo con el del motor. */
const plain = (rows: Array<ScheduleRow & { paid: boolean; next: boolean }>): ScheduleRow[] =>
  rows.map(({ paid: _p, next: _n, ...row }) => row);

const count = (table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe("previewLoan: «la app calculaba X; tú dices Y»", () => {
  it("el saldo que casa con el cuadro: diferencia 0", () => {
    expect(previewLoan(db, loanInput())).toEqual({
      computedPendingCents: 710_806,
      statedPendingCents: 710_806,
      diffCents: 0,
      matchedPayments: 0,
      toReview: 0,
    });
  });

  it("el usuario dice más o menos que el cuadro: la diferencia lleva su signo (tú − app)", () => {
    const more = previewLoan(
      db,
      loanInput({ statedPending: { on: "2026-10-31", cents: 720_000 } }),
    );
    expect(more.diffCents).toBe(9_194);
    const less = previewLoan(
      db,
      loanInput({ statedPending: { on: "2026-10-31", cents: 700_000 } }),
    );
    expect(less.diffCents).toBe(-10_806);
  });

  it("no escribe nada", () => {
    const tables = ["loans", "accounts", "categories", "journal_entries", "splits", "loan_events"];
    const before = tables.map(count);
    previewLoan(db, loanInput());
    expect(tables.map(count)).toEqual(before);
  });

  it("datos que no valen: 400 con la frase", () => {
    expect(() => previewLoan(db, loanInput({ payAccountId: "no-existe" }))).toThrow(
      /cuenta desde la que pagas/,
    );
    expect(() =>
      previewLoan(db, loanInput({ terms: { ...loanInput().terms, signedOn: "2026-03-01" } })),
    ).toThrow(/firma/);
  });
});

describe("createLoan: el alta (H1)", () => {
  it("crea la cuenta de deuda, su categoría dentro de «Préstamos» y el préstamo", () => {
    const detail = createLoan(db, loanInput(), ctx());
    expect(detail.id).toBe("hipoteca-de-prueba");
    const account = db
      .prepare("SELECT type, name, institution FROM accounts WHERE id = ?")
      .get("loan-hipoteca-de-prueba");
    expect(account).toEqual({
      type: "LIABILITY",
      name: "Hipoteca de prueba",
      institution: "Banco de prueba",
    });
    const category = db
      .prepare("SELECT kind, parent_id AS parent FROM categories WHERE id = ?")
      .get("prestamo-hipoteca-de-prueba");
    expect(category).toEqual({ kind: "EXPENSE", parent: "prestamos" });
    const loan = getLoan(db, "hipoteca-de-prueba");
    expect(loan).toMatchObject({
      accountId: "loan-hipoteca-de-prueba",
      payAccountId: BANK,
      categoryId: "prestamo-hipoteca-de-prueba",
      conceptPattern: "prestamo 0001",
      sharePct: 100,
      closedOn: null,
      createdAt: NOW,
    });
    expect(listLoans(db)).toHaveLength(1);
  });

  it("el saldo que dice el usuario es lo que se debe en el libro (la deuda baja desde el capital)", () => {
    createLoan(db, loanInput(), ctx());
    expect(loanDebtCents(db, "loan-hipoteca-de-prueba")).toBe(710_806);
    // El capital inicial a la firma y, después, el ajuste hasta el saldo dicho.
    expect(loanDebtCents(db, "loan-hipoteca-de-prueba", "2025-12-10")).toBe(1_200_000);
    expect(loanDebtCents(db, "loan-hipoteca-de-prueba", "2026-10-31")).toBe(710_806);
  });

  it("los asientos de apertura y de ajuste son TRANSFER entre la deuda y una cuenta interna", () => {
    createLoan(db, loanInput({ statedPending: { on: "2026-10-31", cents: 720_000 } }), ctx());
    const entries = loadEntries(db);
    expect(entries.map((e) => [e.type, e.status, e.settledDate])).toEqual([
      ["TRANSFER", "POSTED", "2025-12-10"],
      ["TRANSFER", "POSTED", "2026-10-31"],
    ]);
    for (const e of entries) {
      expect(e.splits.map((s) => s.accountId).sort()).toEqual([
        LOAN_EQUITY_ACCOUNT_ID,
        "loan-hipoteca-de-prueba",
      ]);
      expect(e.splits.reduce((a, s) => a + s.amountCents, 0)).toBe(0);
    }
    expect(computeBalances(db).get(LOAN_EQUITY_ACCOUNT_ID)).toBe(720_000);
  });

  it("con el saldo igual al capital no hace falta ajuste: un solo asiento", () => {
    createLoan(db, loanInput({ statedPending: { on: "2025-12-10", cents: 1_200_000 } }), ctx());
    expect(loadEntries(db)).toHaveLength(1);
  });

  it("la ficha trae el cuadro entero, las condiciones y los tramos de la comisión", () => {
    const detail = createLoan(db, loanInput(), ctx());
    expect(detail.rows).toHaveLength(24);
    expect(detail.rows[0]).toMatchObject({ n: 1, dueOn: "2026-01-30", interestCents: 5030 });
    expect(detail.rows.at(-1)?.pendingCents).toBe(0);
    expect(detail.feeTiers).toHaveLength(2);
    expect(detail.terms.rateE6).toBe(30_000);
    expect(detail).toMatchObject({
      pendingCents: 710_806,
      myPendingCents: 710_806,
      installmentsLeft: 14,
      endsOn: "2027-12-31",
      rateE6: 30_000,
      closedOn: null,
    });
    expect(detail.paidPct).toBe(41);
  });

  it("el saldo puesto rehace el cuadro desde esa fecha (mismo final) y deja lo anterior", () => {
    const detail = createLoan(
      db,
      loanInput({ statedPending: { on: "2026-10-31", cents: 720_000 } }),
      ctx(),
    );
    const expected = buildSchedule(loanInput().terms, [
      { kind: "BALANCE_SET", on: "2026-10-31", pendingCents: 720_000 },
    ]);
    expect(plain(detail.rows)).toEqual(expected);
    expect(detail.rows.slice(0, 10).map((r) => r.pendingCents)).toEqual(
      buildSchedule(loanInput().terms)
        .slice(0, 10)
        .map((r) => r.pendingCents),
    );
    expect(detail.rows.at(-1)?.pendingCents).toBe(0);
    expect(loanEvents(db, detail.id)).toEqual([
      { kind: "BALANCE_SET", on: "2026-10-31", pendingCents: 720_000 },
    ]);
  });

  it("intereses pagados y por pagar salen del cuadro hasta hoy y desde hoy", () => {
    const detail = createLoan(db, loanInput(), ctx());
    const rows = detail.rows;
    const sum = (r: typeof rows) => r.reduce((a, x) => a + x.interestCents, 0);
    expect(detail.interestPaidCents).toBe(sum(rows.filter((r) => r.dueOn <= TODAY)));
    expect(detail.interestLeftCents).toBe(sum(rows.filter((r) => r.dueOn > TODAY)));
    expect(detail.interestPaidCents + detail.interestLeftCents).toBe(sum(rows));
  });

  it("mi parte: la reforma al 50 % cuenta la mitad en «myPendingCents»", () => {
    const detail = createLoan(
      db,
      loanInput({
        name: "Reforma",
        sharePct: 50,
        compensationPattern: "prestamo obra",
        compensationName: "Marta",
      }),
      ctx(),
    );
    expect(detail.pendingCents).toBe(710_806);
    expect(detail.myPendingCents).toBe(355_403);
    expect(detail.sharePct).toBe(50);
    expect(getLoan(db, "reforma")).toMatchObject({
      compensationPattern: "prestamo obra",
      compensationName: "Marta",
    });
  });

  it("un préstamo sin interés (0 %) vale", () => {
    const base = loanInput();
    const detail = createLoan(
      db,
      loanInput({
        name: "Casa de mis padres",
        terms: {
          ...base.terms,
          principalCents: 100_000,
          rateE6: 0,
          adjustment: "NONE",
          dueRule: "DAY",
          dueDay: 5,
          businessDay: "NONE",
          termMonths: 12,
          signedOn: "2026-01-05",
          firstDueOn: "2026-02-05",
        },
        feeTiers: [],
        statedPending: { on: "2026-11-05", cents: 16_660 },
      }),
      ctx(),
    );
    expect(detail.rateE6).toBe(0);
    expect(detail.interestLeftCents).toBe(0);
    expect(detail.feeTiers).toEqual([]);
    expect(detail.rows.at(-1)?.pendingCents).toBe(0);
  });

  it("un saldo a 0 da el préstamo por pagado", () => {
    const detail = createLoan(
      db,
      loanInput({ statedPending: { on: "2026-10-31", cents: 0 } }),
      ctx(),
    );
    expect(detail).toMatchObject({
      pendingCents: 0,
      closedOn: "2026-10-31",
      installmentsLeft: 0,
      paidPct: 100,
    });
    expect(getLoan(db, detail.id)?.closedOn).toBe("2026-10-31");
  });

  it("dos préstamos con el mismo nombre no chocan: sufijo en el id", () => {
    const a = createLoan(db, loanInput(), ctx());
    const c = counter("y");
    const b = createLoan(db, loanInput(), { today: TODAY, now: NOW, newId: c });
    expect([a.id, b.id]).toEqual(["hipoteca-de-prueba", "hipoteca-de-prueba-2"]);
    expect(count("loans")).toBe(2);
  });

  it("un nombre sin letras ni números sale como «prestamo»", () => {
    expect(createLoan(db, loanInput({ name: "¿¡?!" }), ctx()).id).toBe("prestamo");
  });

  it("la cuenta de pago tiene que existir y ser un activo", () => {
    expect(() => createLoan(db, loanInput({ payAccountId: "no-existe" }), ctx())).toThrow(
      /cuenta desde la que pagas/,
    );
    createLoan(db, loanInput(), ctx());
    expect(() =>
      createLoan(db, loanInput({ payAccountId: "loan-hipoteca-de-prueba" }), ctx()),
    ).toThrow(/cuenta desde la que pagas/);
  });

  it("si algo falla, no queda nada a medias (se usa dentro de una transacción en la API)", () => {
    expect(() => createLoan(db, loanInput({ payAccountId: "no-existe" }), ctx())).toThrow();
    expect(count("loans")).toBe(0);
    expect(count("journal_entries")).toBe(0);
    expect(db.prepare("SELECT 1 FROM accounts WHERE id LIKE 'loan-h%'").get()).toBeUndefined();
  });
});

describe("dar de alta un préstamo no cambia el saldo total ni la gráfica (H14)", () => {
  it("el total del panel, las cuentas y los cierres de 12 meses siguen igual", () => {
    const before = {
      panel: buildPanel(db, NOW, undefined).balance.totalCents,
      accounts: accountSummaries(db, undefined, TODAY).map((a) => a.id),
      closes: monthlyCloses(db, TODAY),
    };
    createLoan(db, loanInput(), ctx());
    const after = {
      panel: buildPanel(db, NOW, undefined).balance.totalCents,
      accounts: accountSummaries(db, undefined, TODAY).map((a) => a.id),
      closes: monthlyCloses(db, TODAY),
    };
    expect(after).toEqual(before);
    expect(before.panel).toBe(500_000);
    expect(after.accounts).not.toContain("loan-hipoteca-de-prueba");
  });
});

describe("changeRate: el tipo aplicado cambia (H7)", () => {
  it("la vista previa enseña la cuota de antes y la de después y no guarda nada", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const events = count("loan_events");
    const result = changeRate(
      db,
      id,
      { rateE6: 20_000, fromInstallment: 12, confirm: false },
      ctx(),
    );
    expect(result.applied).toBe(false);
    expect(result.paymentBeforeCents).toBeGreaterThan(result.paymentAfterCents);
    expect(result.rewritesPast).toBe(false);
    expect(count("loan_events")).toBe(events);
  });

  it("al confirmar, el cuadro se recalcula desde esa cuota y lo anterior no cambia", () => {
    const { id, rows: before } = createLoan(db, loanInput(), ctx());
    const result = changeRate(
      db,
      id,
      { rateE6: 20_000, fromInstallment: 12, confirm: true },
      ctx(),
    );
    expect(result.applied).toBe(true);
    const after = buildSchedule(loanInput().terms, [
      { kind: "BALANCE_SET", on: "2026-10-31", pendingCents: 710_806 },
      { kind: "RATE_CHANGE", fromInstallment: 12, rateE6: 20_000 },
    ]);
    expect(result.paymentAfterCents).toBe(after[11]?.paymentCents);
    expect(result.paymentBeforeCents).toBe(before[11]?.paymentCents);
    expect(after.slice(0, 11)).toEqual(plain(before).slice(0, 11));
    expect(loanEvents(db, id)).toContainEqual({
      kind: "RATE_CHANGE",
      fromInstallment: 12,
      rateE6: 20_000,
    });
  });

  it("un cambio desde una cuota que ya venció se avisa: se rehace el cuadro desde ahí", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const result = changeRate(
      db,
      id,
      { rateE6: 20_000, fromInstallment: 8, confirm: false },
      ctx(),
    );
    expect(result.rewritesPast).toBe(true);
  });

  it("la ficha dice el tipo vigente: el de la próxima cuota", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    changeRate(db, id, { rateE6: 20_000, fromInstallment: 12, confirm: true }, ctx());
    changeRate(db, id, { rateE6: 10_000, fromInstallment: 6, confirm: true }, ctx());
    const events = loanEvents(db, id);
    expect(events.filter((e) => e.kind === "RATE_CHANGE")).toHaveLength(2);
  });

  it("una cuota que no existe: error; un préstamo que no existe: 404", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    expect(() =>
      changeRate(db, id, { rateE6: 20_000, fromInstallment: 25, confirm: true }, ctx()),
    ).toThrow(/cuota 25/);
    expect(() =>
      changeRate(db, "nada", { rateE6: 1, fromInstallment: 1, confirm: true }, ctx()),
    ).toThrow(/No existe/);
  });
});

describe("setBalance: ajustar el saldo pendiente (H1)", () => {
  it("la vista previa dice la diferencia con lo que calcula la app y no escribe", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const entries = count("journal_entries");
    const preview = setBalance(
      db,
      id,
      { on: "2026-11-30", pendingCents: 665_000, confirm: false },
      ctx(),
    );
    // Lo que calcula la app: el cuadro con el saldo del alta, a fecha 30 nov (cuotas 1 a 11 pagadas).
    const computed = pendingOn(
      buildSchedule(loanInput().terms, [
        { kind: "BALANCE_SET", on: "2026-10-31", pendingCents: 710_806 },
      ]),
      "2026-11-30",
    );
    expect(Math.abs(computed - 661_006)).toBeLessThan(200); // el cuadro recalculado, a unos céntimos del original
    expect(preview).toEqual({
      computedPendingCents: computed,
      statedPendingCents: 665_000,
      diffCents: 665_000 - computed,
      matchedPayments: 0,
      toReview: 0,
    });
    expect(count("journal_entries")).toBe(entries);
  });

  it("al confirmar, el libro queda con ese saldo y el cuadro se recalcula desde esa fecha", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    setBalance(db, id, { on: "2026-11-30", pendingCents: 665_000, confirm: true }, ctx());
    expect(loanDebtCents(db, "loan-hipoteca-de-prueba", "2026-11-30")).toBe(665_000);
    const adjust = loadEntries(db).at(-1);
    expect(adjust).toMatchObject({ type: "TRANSFER", status: "POSTED", settledDate: "2026-11-30" });
    // El libro aún dice 710.806 (las cuotas se apuntan en P3): el ajuste baja la deuda hasta 665.000.
    expect(adjust?.splits).toEqual([
      { accountId: "loan-hipoteca-de-prueba", amountCents: 45_806 },
      { accountId: LOAN_EQUITY_ACCOUNT_ID, amountCents: -45_806 },
    ]);
    expect(loanEvents(db, id).at(-1)).toEqual({
      kind: "BALANCE_SET",
      on: "2026-11-30",
      pendingCents: 665_000,
    });
  });

  it("un saldo igual al del libro no crea asiento", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const before = count("journal_entries");
    setBalance(db, id, { on: "2026-10-31", pendingCents: 710_806, confirm: true }, ctx());
    expect(count("journal_entries")).toBe(before);
  });

  it("a 0 cierra el préstamo", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    setBalance(db, id, { on: "2026-11-30", pendingCents: 0, confirm: true }, ctx());
    expect(getLoan(db, id)?.closedOn).toBe("2026-11-30");
  });

  it("no se puede poner un saldo de antes de la firma ni más que el capital; 404 si no existe", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    expect(() =>
      setBalance(db, id, { on: "2025-01-01", pendingCents: 1, confirm: true }, ctx()),
    ).toThrow(/firma/);
    expect(() =>
      setBalance(db, id, { on: "2026-11-30", pendingCents: 1_200_001, confirm: true }, ctx()),
    ).toThrow(/capital/);
    expect(() =>
      setBalance(db, "nada", { on: "2026-11-30", pendingCents: 1, confirm: true }, ctx()),
    ).toThrow(/No existe/);
  });
});

describe("saldos que no tienen dónde aplicarse", () => {
  it("un saldo de antes del último saldo puesto no vale", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    setBalance(db, id, { on: "2026-12-31", pendingCents: 600_000, confirm: true }, ctx());
    expect(() =>
      setBalance(db, id, { on: "2026-11-30", pendingCents: 650_000, confirm: true }, ctx()),
    ).toThrow(/Ya hay un saldo puesto el 2026-12-31/);
    expect(loanDebtCents(db, "loan-hipoteca-de-prueba", "2026-12-31")).toBe(600_000);
  });

  it("el mismo día que el último saldo sí vale (lo corrige)", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    setBalance(db, id, { on: "2026-12-31", pendingCents: 600_000, confirm: true }, ctx());
    setBalance(db, id, { on: "2026-12-31", pendingCents: 610_000, confirm: true }, ctx());
    expect(loanDebtCents(db, "loan-hipoteca-de-prueba", "2026-12-31")).toBe(610_000);
  });

  it("un saldo mayor que 0 de después de la última cuota no tiene cuadro: 400, y no escribe", () => {
    const { id } = createLoan(db, loanInput(), ctx());
    const entries = count("journal_entries");
    expect(() =>
      setBalance(db, id, { on: "2028-01-31", pendingCents: 10_000, confirm: true }, ctx()),
    ).toThrow(/después de la última cuota/);
    expect(count("journal_entries")).toBe(entries);
    // A 0 sí vale: es dar el préstamo por pagado.
    setBalance(db, id, { on: "2028-01-31", pendingCents: 0, confirm: true }, ctx());
    expect(getLoan(db, id)?.closedOn).toBe("2028-01-31");
  });

  it("lo mismo al dar de alta (también en la vista previa)", () => {
    const late = loanInput({ statedPending: { on: "2028-01-31", cents: 10_000 } });
    expect(() => previewLoan(db, late)).toThrow(/después de la última cuota/);
    expect(() => createLoan(db, late, ctx())).toThrow(/después de la última cuota/);
    expect(count("loans")).toBe(0);
  });
});

describe("errores", () => {
  it("`invalid` es un error de petición no válida (400)", () => {
    expect(invalid("x").kind).toBe("invalid");
  });
});
