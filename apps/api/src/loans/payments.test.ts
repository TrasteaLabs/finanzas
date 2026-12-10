/**
 * Cada pago baja la deuda (encargo 006, P3; H3, H4, H5): con reloj fijo y cifras inventadas (el
 * cuadro A de `ledger-engine`: cuota de 515,77 € el último día hábil de cada mes desde enero de 2026).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dashboard } from "../books/dashboard";
import { proposeTransfers } from "../books/transfers";
import { type Db, openDb } from "../db/db";
import { computeBalances, loadEntry } from "../import/ledger";
import { rowCounts } from "../server/test-support";
import { createLoan } from "./create";
import { loanDetail } from "./detail";
import { LOAN_EQUITY_ACCOUNT_ID, loanDebtCents } from "./ledger";
import { checkMissedInstallments, classifyLoanMovements } from "./payments";
import { getLoan, loanPayments, openReviewItems, paidInstallments } from "./store";
import { addBank, addMovement, BANK, counter, loanInput, NOW } from "./test-support";

let db: Db;
const newId = counter("lr");
beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
});
afterEach(() => db.close());

const ACCOUNT = "loan-hipoteca-de-prueba";
/** Un préstamo recién firmado: la deuda es todo el capital y ninguna cuota está pagada. */
const fresh = (over = {}) =>
  createLoan(db, loanInput({ statedPending: { on: "2025-12-10", cents: 1_200_000 }, ...over }), {
    today: "2026-11-02",
    now: NOW,
    newId: counter("c"),
  });
const classify = (...ids: string[]) =>
  classifyLoanMovements(db, { newEntryIds: new Set(ids), now: NOW, newId });
const items = () => openReviewItems(db);

describe("la cuota que cuadra (H3)", () => {
  it("se reescribe como cuota: capital contra la deuda, intereses aparte y la cuota entera como gasto de «Préstamos»", () => {
    fresh();
    addMovement(db, {
      id: "m1",
      date: "2026-01-30",
      cents: -51_577,
      description: "PRESTAMO 0001 CUOTA",
    });
    expect(classify("m1")).toEqual({ installments: 1, compensations: 0, toReview: 0 });
    const e = loadEntry(db, "m1");
    expect(e).toMatchObject({
      type: "WITHDRAWAL",
      status: "POSTED",
      categoryId: "prestamo-hipoteca-de-prueba",
    });
    expect(e?.splits).toEqual([
      { accountId: BANK, amountCents: -51_577 },
      { accountId: ACCOUNT, amountCents: 46_547 },
      { accountId: "sin-categoria-gastos", amountCents: 5_030 },
    ]);
    expect(e?.explanation).toMatch(
      /Cuota 1 de «Hipoteca de prueba»: capital 465,47 € e intereses 50,30 €/,
    );
    // La deuda baja por el capital: es la fila 1 del cuadro.
    expect(loanDebtCents(db, ACCOUNT)).toBe(1_153_453);
    expect(items()).toEqual([]);
    expect(paidInstallments(db, "hipoteca-de-prueba")).toEqual(new Set([1]));
  });

  it("el gasto del mes cuenta la cuota entera en «Préstamos»", () => {
    fresh();
    addMovement(db, {
      id: "m1",
      date: "2026-01-30",
      cents: -51_577,
      description: "PRESTAMO 0001 CUOTA",
    });
    classify("m1");
    const groups = dashboard(db, "2026-01");
    expect(groups.categories.find((c) => c.categoryId === "prestamos")?.totalCents).toBe(51_577);
    expect(
      groups.categories.find((c) => c.categoryId === "prestamo-hipoteca-de-prueba")?.totalCents,
    ).toBe(51_577);
    expect(groups.totals).toEqual({ expenseCents: 51_577, incomeCents: 0 });
    // El banco bajó la cuota entera.
    expect(computeBalances(db).get(BANK)).toBe(500_000 - 51_577);
  });

  it("10 céntimos de más o de menos entran sin cola; 11, no", () => {
    fresh();
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -51_587, description: "PRESTAMO 0001" });
    addMovement(db, { id: "m2", date: "2026-02-27", cents: -51_567, description: "PRESTAMO 0001" });
    classify("m1", "m2");
    expect(loadEntry(db, "m1")?.splits[1]?.amountCents).toBe(46_557);
    expect(loadEntry(db, "m2")?.splits[1]?.amountCents).toBe(48_693 - 10);
    addMovement(db, { id: "m3", date: "2026-03-31", cents: -51_588, description: "PRESTAMO 0001" });
    expect(classify("m3")).toEqual({ installments: 0, compensations: 0, toReview: 1 });
    expect(items()).toHaveLength(1);
  });

  it("el concepto va sin tildes ni mayúsculas, y solo de la cuenta con la que se paga", () => {
    fresh();
    addBank(db, "otra");
    addMovement(db, {
      id: "m1",
      date: "2026-01-30",
      cents: -51_577,
      description: "Préstamo 0001 · Cuota",
    });
    addMovement(db, {
      id: "m2",
      date: "2026-01-30",
      cents: -51_577,
      description: "PRESTAMO 0001",
      account: "otra",
    });
    addMovement(db, { id: "m3", date: "2026-01-30", cents: -51_577, description: "Otro recibo" });
    expect(classify("m1", "m2", "m3").installments).toBe(1);
    expect(loadEntry(db, "m2")?.splits).toHaveLength(2);
    expect(loadEntry(db, "m3")?.categoryId).toBeUndefined();
  });

  it("el cargo del sábado 31 de enero (la cuota vence el viernes 30) también casa", () => {
    fresh();
    addMovement(db, { id: "m1", date: "2026-01-31", cents: -51_577, description: "PRESTAMO 0001" });
    expect(classify("m1").installments).toBe(1);
  });

  it("las cuotas se casan en orden de fecha aunque lleguen mezcladas", () => {
    fresh();
    addMovement(db, { id: "z", date: "2026-02-27", cents: -51_577, description: "PRESTAMO 0001" });
    addMovement(db, { id: "a", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0001" });
    classify("z", "a");
    const payments = loanPayments(db, "hipoteca-de-prueba", "INSTALLMENT");
    expect(payments.map((p) => [p.entryId, p.installment])).toEqual(
      expect.arrayContaining([
        ["a", 1],
        ["z", 2],
      ]),
    );
  });

  it("reimportar lo mismo no cambia nada (0 nuevos)", () => {
    fresh();
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0001" });
    classify("m1");
    const before = rowCounts(db);
    expect(classify("m1")).toEqual({ installments: 0, compensations: 0, toReview: 0 });
    expect(rowCounts(db)).toEqual(before);
  });

  it("lo que ya tiene la categoría puesta a mano no se toca", () => {
    fresh();
    addMovement(db, {
      id: "m1",
      date: "2026-01-30",
      cents: -51_577,
      description: "PRESTAMO 0001",
      manualCategory: "casa",
    });
    expect(classify("m1")).toEqual({ installments: 0, compensations: 0, toReview: 0 });
    expect(loadEntry(db, "m1")?.categoryId).toBe("casa");
  });

  it("sin préstamos, o con la cola vacía, no hace nada", () => {
    expect(classify("nada")).toEqual({ installments: 0, compensations: 0, toReview: 0 });
    fresh();
    expect(classifyLoanMovements(db, { newEntryIds: new Set(), now: NOW, newId })).toEqual({
      installments: 0,
      compensations: 0,
      toReview: 0,
    });
    expect(classify("no-existe")).toEqual({ installments: 0, compensations: 0, toReview: 0 });
  });

  it("la última cuota que deja la deuda a 0 da el préstamo por pagado", () => {
    const terms = {
      ...loanInput().terms,
      principalCents: 20_000,
      rateE6: 0,
      termMonths: 1,
      adjustment: "NONE" as const,
    };
    createLoan(
      db,
      loanInput({
        name: "Corto",
        terms,
        feeTiers: [],
        conceptPattern: "corto",
        statedPending: { on: "2025-12-10", cents: 20_000 },
      }),
      { today: "2026-11-02", now: NOW, newId: counter("d") },
    );
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -20_000, description: "CORTO" });
    classify("m1");
    expect(getLoan(db, "corto")?.closedOn).toBe("2026-01-30");
    expect(loanDebtCents(db, "loan-corto")).toBe(0);
  });
});

describe("lo que no cuadra va a la cola con su frase (H3)", () => {
  it("otro importe: «la cuota fue X y se esperaba Y», y si es mayor, «parece un pago extra»", () => {
    fresh();
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -60_000, description: "PRESTAMO 0001" });
    classify("m1");
    const [item] = items();
    expect(item).toMatchObject({
      kind: "UNMATCHED",
      entryId: "m1",
      expectedCents: 51_577,
      dueOn: "2026-01-30",
    });
    expect(item?.explanation).toBe(
      "La cuota de «Hipoteca de prueba» fue 600,00 € y se esperaba 515,77 €. Parece un pago extra: ¿es amortización?",
    );
  });

  it("un importe menor lo dice sin hablar de amortizar", () => {
    fresh();
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -40_000, description: "PRESTAMO 0001" });
    classify("m1");
    expect(items()[0]?.explanation).toBe(
      "La cuota de «Hipoteca de prueba» fue 400,00 € y se esperaba 515,77 €. ¿Es la cuota, son intereses o es otra cosa?",
    );
  });

  it("el cargo se queda en el libro (el saldo del banco es el real), fuera de «sin categoría», con la frase", () => {
    fresh();
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -60_000, description: "PRESTAMO 0001" });
    classify("m1");
    const e = loadEntry(db, "m1");
    expect(e?.status).toBe("POSTED");
    expect(e?.reviewedAt).toBe(NOW);
    expect(e?.explanation).toMatch(/pago extra/);
    expect(e?.splits).toHaveLength(2);
    expect(computeBalances(db).get(BANK)).toBe(500_000 - 60_000);
    expect(loanDebtCents(db, ACCOUNT)).toBe(1_200_000);
  });

  it("dos cargos en un mes: el segundo no tiene cuota cerca", () => {
    fresh();
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0001" });
    addMovement(db, { id: "m2", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0001" });
    expect(classify("m1", "m2")).toEqual({ installments: 1, compensations: 0, toReview: 1 });
    expect(items()[0]?.explanation).toMatch(
      /Hay un cargo de «Hipoteca de prueba» de 515,77 € el 30 ene y no encuentro ninguna cuota sin pagar cerca de esa fecha/,
    );
  });

  it("con todas las cuotas pagadas, un cargo nuevo lo dice", () => {
    const terms = {
      ...loanInput().terms,
      principalCents: 20_000,
      rateE6: 0,
      termMonths: 1,
      adjustment: "NONE" as const,
    };
    createLoan(
      db,
      loanInput({
        name: "Corto",
        terms,
        feeTiers: [],
        conceptPattern: "corto",
        statedPending: { on: "2025-12-10", cents: 20_000 },
      }),
      { today: "2026-11-02", now: NOW, newId: counter("d") },
    );
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -20_000, description: "CORTO" });
    classify("m1");
    // Cerrado: ya no se mira. Lo reabrimos para comprobar la frase de «todas pagadas».
    db.prepare("UPDATE loans SET closed_on = NULL WHERE id = 'corto'").run();
    addMovement(db, { id: "m2", date: "2026-02-27", cents: -1_000, description: "CORTO" });
    classify("m2");
    expect(items()[0]?.explanation).toMatch(/ya están pagadas todas sus cuotas/);
  });

  it("el aviso no se repite si se vuelve a mirar", () => {
    fresh();
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -60_000, description: "PRESTAMO 0001" });
    classify("m1");
    classify("m1");
    expect(items()).toHaveLength(1);
  });
});

describe("la cuota que no llega (H3)", () => {
  const check = (today: string) => checkMissedInstallments(db, { today, now: NOW, newId });

  it("sale a los 5 días hábiles del vencimiento, ni antes, y una sola vez", () => {
    fresh();
    // La cuota 1 vence el viernes 30 ene 2026: 4 días hábiles después es el jueves 5 feb.
    expect(check("2026-01-30")).toBe(0);
    expect(check("2026-02-05")).toBe(0);
    expect(check("2026-02-06")).toBe(1);
    expect(check("2026-02-06")).toBe(0);
    expect(check("2026-02-09")).toBe(0);
    const [item] = items();
    expect(item).toMatchObject({
      kind: "MISSED",
      entryId: null,
      dueOn: "2026-01-30",
      expectedCents: 51_577,
    });
    expect(item?.explanation).toBe(
      "La cuota de «Hipoteca de prueba» del 30 ene no ha llegado (se esperaban 515,77 €). ¿Se retrasó el banco o la pagaste de otra forma?",
    );
  });

  it("las cuotas anteriores al saldo puesto a mano ya están cubiertas: no avisan", () => {
    fresh({ statedPending: { on: "2026-10-31", cents: 710_806 } });
    expect(check("2026-11-02")).toBe(0);
  });

  it("si la cuota llega después, su aviso se resuelve solo", () => {
    fresh();
    check("2026-02-06");
    addMovement(db, { id: "m1", date: "2026-02-09", cents: -51_577, description: "PRESTAMO 0001" });
    classify("m1");
    expect(items()).toEqual([]);
    expect(check("2026-02-09")).toBe(0);
  });

  it("un préstamo pagado no avisa de nada", () => {
    fresh({ statedPending: { on: "2025-12-10", cents: 0 } });
    expect(check("2026-11-02")).toBe(0);
  });
});

describe("los padres: una transferencia que no es entre mis cuentas (R11)", () => {
  const parents = () =>
    createLoan(
      db,
      loanInput({
        name: "Casa de mis padres",
        terms: {
          ...loanInput().terms,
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
        conceptPattern: "prestamo casa",
        statedPending: { on: "2026-01-05", cents: 100_000 },
      }),
      { today: "2026-11-02", now: NOW, newId: counter("p") },
    );

  it("la transferencia mensual es el pago de una deuda sin intereses, nunca una transferencia entre cuentas", () => {
    parents();
    addMovement(db, {
      id: "p1",
      date: "2026-02-05",
      cents: -8_334,
      description: "Transferencia Prestamo casa",
    });
    // Un ingreso igual en otra cuenta propia tentaría a `detectTransfers`.
    addBank(db, "otra");
    addMovement(db, {
      id: "x1",
      date: "2026-02-05",
      cents: 8_334,
      description: "Bizum",
      account: "otra",
    });
    classify("p1");
    expect(loadEntry(db, "p1")?.splits).toEqual([
      { accountId: BANK, amountCents: -8_334 },
      { accountId: "loan-casa-de-mis-padres", amountCents: 8_334 },
    ]);
    expect(proposeTransfers(db, NOW)).toBe(0);
    expect(loanDebtCents(db, "loan-casa-de-mis-padres")).toBe(100_000 - 8_334);
  });

  it("una propuesta de transferencia sin decidir sobre ese cargo desaparece al reconocerlo", () => {
    parents();
    addMovement(db, { id: "p1", date: "2026-02-05", cents: -8_334, description: "Prestamo casa" });
    addBank(db, "otra");
    addMovement(db, {
      id: "x1",
      date: "2026-02-05",
      cents: 8_334,
      description: "Bizum",
      account: "otra",
    });
    expect(proposeTransfers(db, NOW)).toBe(1);
    classify("p1");
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM transfer_candidates WHERE status = 'PROPOSED'").get(),
    ).toEqual({ n: 0 });
  });
});

describe("la parte de Marta (H4)", () => {
  const reform = () =>
    createLoan(
      db,
      loanInput({
        name: "Reforma",
        sharePct: 50,
        conceptPattern: "prestamo 0002",
        compensationPattern: "prestamo obra",
        compensationName: "Marta",
        statedPending: { on: "2025-12-10", cents: 1_200_000 },
      }),
      { today: "2026-11-02", now: NOW, newId: counter("r") },
    );

  it("su transferencia resta del gasto de «Préstamos» y no es un ingreso", () => {
    reform();
    addMovement(db, { id: "c1", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0002" });
    addMovement(db, {
      id: "a1",
      date: "2026-02-03",
      cents: 25_789,
      description: "Transferencia de Marta · Prestamo obra",
    });
    classify("c1", "a1");
    expect(loadEntry(db, "a1")).toMatchObject({ type: "DEPOSIT", categoryId: "prestamo-reforma" });
    expect(loadEntry(db, "a1")?.splits).toEqual([
      { accountId: BANK, amountCents: 25_789 },
      { accountId: "sin-categoria-gastos", amountCents: -25_789 },
    ]);
    expect(loadEntry(db, "a1")?.explanation).toMatch(/Marta devuelve su parte de «Reforma»/);
    const jan = dashboard(db, "2026-01");
    expect(jan.categories.find((c) => c.categoryId === "prestamos")?.totalCents).toBe(51_577);
    const feb = dashboard(db, "2026-02");
    expect(feb.categories.find((c) => c.categoryId === "prestamos")?.totalCents).toBe(-25_789);
    expect(jan.totals.incomeCents + feb.totals.incomeCents).toBe(0);
  });

  it("vale con otro importe, o doble, y la ficha dice qué falta", () => {
    reform();
    addMovement(db, { id: "c1", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0002" });
    classify("c1");
    const today = "2026-02-02";
    expect(loanDetail(db, "reforma", today).compensation).toEqual({
      name: "Marta",
      monthPending: "2026-01",
      lastOn: null,
      lastCents: null,
    });
    addMovement(db, { id: "a1", date: "2026-02-03", cents: 20_000, description: "Prestamo obra" });
    addMovement(db, { id: "a2", date: "2026-02-04", cents: 20_000, description: "Prestamo obra" });
    expect(classify("a1", "a2").compensations).toBe(2);
    expect(loanDetail(db, "reforma", "2026-02-05").compensation).toEqual({
      name: "Marta",
      monthPending: null,
      lastOn: "2026-02-04",
      lastCents: 20_000,
    });
  });

  it("sin ninguna cuota pagada no hay nada pendiente; un préstamo entero mío no tiene este apartado", () => {
    reform();
    expect(loanDetail(db, "reforma", "2026-02-02").compensation?.monthPending).toBeNull();
    fresh({ name: "Otra hipoteca" });
    expect(loanDetail(db, "otra-hipoteca", "2026-02-02").compensation).toBeNull();
  });

  it("solo entra en cuentas de dinero y solo con su concepto", () => {
    reform();
    addMovement(db, {
      id: "a1",
      date: "2026-02-03",
      cents: 10_000,
      description: "Bizum de un amigo",
    });
    addMovement(db, {
      id: "a2",
      date: "2026-02-03",
      cents: 10_000,
      description: "Prestamo obra",
      account: "loan-reforma",
    });
    expect(classify("a1", "a2").compensations).toBe(0);
  });
});

describe("las cifras no se mezclan con el libro de otras cosas", () => {
  it("la cuenta interna recibe la contrapartida de la apertura y de los ajustes, y suma el capital", () => {
    fresh();
    expect(computeBalances(db).get(LOAN_EQUITY_ACCOUNT_ID)).toBe(1_200_000);
  });
});

describe("dos préstamos con la misma cuenta y el mismo concepto", () => {
  it("el cargo va al que lo casa como cuota, aunque no sea el primero", () => {
    fresh({ name: "Primera", conceptPattern: "prestamo" });
    const terms = {
      ...loanInput().terms,
      principalCents: 20_000,
      rateE6: 0,
      termMonths: 2,
      adjustment: "NONE" as const,
    };
    createLoan(
      db,
      loanInput({
        name: "Segunda",
        terms,
        feeTiers: [],
        conceptPattern: "prestamo",
        statedPending: { on: "2025-12-10", cents: 20_000 },
      }),
      { today: "2026-11-02", now: NOW, newId: counter("s") },
    );
    // 100,00 € es la cuota de la segunda (20.000 / 2) y no la de la primera.
    addMovement(db, { id: "m1", date: "2026-01-30", cents: -10_000, description: "PRESTAMO" });
    expect(classify("m1")).toEqual({ installments: 1, compensations: 0, toReview: 0 });
    expect(loadEntry(db, "m1")?.categoryId).toBe("prestamo-segunda");
    expect(items()).toEqual([]);
  });
});

describe("la devolución que llega antes de la cuota", () => {
  it("hasta 5 días antes del vencimiento cuenta: la ficha no dice que falta", () => {
    createLoan(
      db,
      loanInput({
        name: "Reforma",
        sharePct: 50,
        conceptPattern: "prestamo 0002",
        compensationPattern: "prestamo obra",
        compensationName: "Marta",
        statedPending: { on: "2025-12-10", cents: 1_200_000 },
      }),
      { today: "2026-11-02", now: NOW, newId: counter("q") },
    );
    addMovement(db, { id: "a1", date: "2026-01-27", cents: 25_000, description: "Prestamo obra" });
    addMovement(db, { id: "c1", date: "2026-01-30", cents: -51_577, description: "PRESTAMO 0002" });
    classify("a1", "c1");
    expect(loanDetail(db, "reforma", "2026-02-02").compensation?.monthPending).toBeNull();
  });
});
