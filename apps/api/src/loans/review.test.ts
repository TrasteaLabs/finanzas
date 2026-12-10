/**
 * Resolver y deshacer los avisos de préstamos de la cola (encargo 006, P3; H8). Reloj fijo, datos
 * inventados (cuadro A de `ledger-engine`: cuota de 515,77 € el último día hábil de cada mes).
 */
import { buildSchedule } from "@finanzas/ledger-engine";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { reviewPendingCount, reviewQueue } from "../books/review";
import { type Db, openDb } from "../db/db";
import { computeBalances, loadEntry } from "../import/ledger";
import { createLoan } from "./create";
import { loanDetail } from "./detail";
import { loanDebtCents } from "./ledger";
import { checkMissedInstallments, classifyLoanMovements } from "./payments";
import { loanReviewItems, resolveLoanItem, undoLoanItem } from "./review";
import { getLoan, getReviewItem, loanEvents, loanPayments, openReviewItems } from "./store";
import { addBank, addMovement, BANK, counter, loanInput, NOW } from "./test-support";

let db: Db;
const ids = counter("rv");
const apply = { now: NOW, newId: ids };
beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
  createLoan(db, loanInput({ statedPending: { on: "2025-12-10", cents: 1_200_000 } }), {
    today: "2026-11-02",
    now: NOW,
    newId: counter("c"),
  });
});
afterEach(() => db.close());

const ACCOUNT = "loan-hipoteca-de-prueba";
/** Un cargo que no cuadra con ninguna cuota → su aviso. */
function unmatched(id = "x1", cents = -60_000, date = "2026-01-30") {
  addMovement(db, { id, date, cents, description: "PRESTAMO 0001" });
  classifyLoanMovements(db, { newEntryIds: new Set([id]), now: NOW, newId: ids });
  const item = openReviewItems(db).find((i) => i.entryId === id);
  if (!item) throw new Error("falta el aviso");
  return item;
}
const resolve = (id: string, r: Parameters<typeof resolveLoanItem>[2]) =>
  resolveLoanItem(db, id, r, apply);

describe("la cola de avisos", () => {
  it("enseña el cargo, el préstamo y la frase, y la cola los cuenta por mes", () => {
    unmatched();
    const [item] = loanReviewItems(db);
    expect(item).toMatchObject({
      kind: "UNMATCHED",
      loanId: "hipoteca-de-prueba",
      loanName: "Hipoteca de prueba",
      expectedCents: 51_577,
      dueOn: "2026-01-30",
    });
    expect(item?.entry).toMatchObject({ id: "x1", amountCents: -60_000 });
    const queue = reviewQueue(db);
    expect(queue.loans).toHaveLength(1);
    expect(queue.months).toContainEqual({ month: "2026-01", count: 1 });
    expect(reviewPendingCount(db)).toBe(1);
    expect(reviewQueue(db, "2026-01").loans).toHaveLength(1);
    expect(reviewQueue(db, "2026-02").loans).toHaveLength(0);
  });

  it("una cuota que no llega sale en el mes de su vencimiento, sin cargo", () => {
    checkMissedInstallments(db, { today: "2026-02-06", now: NOW, newId: ids });
    const [item] = reviewQueue(db).loans;
    expect(item).toMatchObject({ kind: "MISSED", entry: null, dueOn: "2026-01-30" });
    expect(reviewQueue(db).months).toContainEqual({ month: "2026-01", count: 1 });
  });
});

describe("«Es su cuota» (PAYMENT)", () => {
  it("el cargo pasa a ser la cuota más cercana sin pagar: capital e intereses del cuadro", () => {
    const item = unmatched("x1", -51_000);
    resolve(item.id, { resolution: "PAYMENT" });
    expect(loadEntry(db, "x1")?.splits).toEqual([
      { accountId: BANK, amountCents: -51_000 },
      { accountId: ACCOUNT, amountCents: 51_000 - 5_030 },
      { accountId: "sin-categoria-gastos", amountCents: 5_030 },
    ]);
    expect(loanPayments(db, "hipoteca-de-prueba", "INSTALLMENT")[0]?.installment).toBe(1);
    expect(getReviewItem(db, item.id)?.status).toBe("RESOLVED");
    expect(openReviewItems(db)).toEqual([]);
  });

  it("deshacer lo deja como estaba y el aviso vuelve a la cola", () => {
    const item = unmatched("x1", -51_000);
    const before = loadEntry(db, "x1");
    resolve(item.id, { resolution: "PAYMENT" });
    undoLoanItem(db, item.id);
    expect(loadEntry(db, "x1")).toEqual(before);
    expect(loanPayments(db, "hipoteca-de-prueba")).toEqual([]);
    expect(openReviewItems(db).map((i) => i.id)).toEqual([item.id]);
    expect(loanDebtCents(db, ACCOUNT)).toBe(1_200_000);
  });

  it("sin ninguna cuota sin pagar, avisa y no toca nada", () => {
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
    addMovement(db, { id: "k1", date: "2026-01-30", cents: -20_000, description: "CORTO" });
    classifyLoanMovements(db, { newEntryIds: new Set(["k1"]), now: NOW, newId: ids });
    db.prepare("UPDATE loans SET closed_on = NULL WHERE id = 'corto'").run();
    addMovement(db, { id: "k2", date: "2026-02-27", cents: -1_000, description: "CORTO" });
    classifyLoanMovements(db, { newEntryIds: new Set(["k2"]), now: NOW, newId: ids });
    const item = openReviewItems(db).find((i) => i.entryId === "k2");
    expect(() => resolve(item?.id as string, { resolution: "PAYMENT" })).toThrow(
      /ninguna cuota sin pagar/,
    );
    expect(loadEntry(db, "k2")?.splits).toHaveLength(2);
  });

  it("un importe que no cubre ni los intereses de la cuota no se acepta como cuota", () => {
    const item = unmatched("x1", -1_000);
    expect(() => resolve(item.id, { resolution: "PAYMENT" })).toThrow(/ni los intereses/);
  });
});

describe("«Es amortización» (PREPAYMENT, H8)", () => {
  it("va entero a capital, apunta el evento y el cuadro se recalcula", () => {
    const item = unmatched("x1", -300_000, "2026-03-15");
    const before = loanDetail(db, "hipoteca-de-prueba", "2026-03-20");
    resolve(item.id, { resolution: "PREPAYMENT", mode: "REDUCE_TERM" });
    expect(loadEntry(db, "x1")).toMatchObject({ type: "TRANSFER", status: "POSTED" });
    expect(loadEntry(db, "x1")?.splits).toEqual([
      { accountId: BANK, amountCents: -300_000 },
      { accountId: ACCOUNT, amountCents: 300_000 },
    ]);
    expect(loanDebtCents(db, ACCOUNT)).toBe(900_000);
    expect(loanEvents(db, "hipoteca-de-prueba")).toContainEqual({
      kind: "PREPAYMENT",
      on: "2026-03-15",
      amountCents: 300_000,
      mode: "REDUCE_TERM",
    });
    const after = loanDetail(db, "hipoteca-de-prueba", "2026-03-20");
    expect(after.rows.length).toBeLessThan(before.rows.length);
    // Ni gasto ni ingreso: el banco bajó, la deuda también.
    expect(computeBalances(db).get(BANK)).toBe(500_000 - 300_000);
  });

  it("con «bajar la cuota» el cuadro mantiene su final y la cuota baja", () => {
    const item = unmatched("x1", -300_000, "2026-03-15");
    const before = loanDetail(db, "hipoteca-de-prueba", "2026-03-20");
    resolve(item.id, { resolution: "PREPAYMENT", mode: "REDUCE_PAYMENT" });
    const after = loanDetail(db, "hipoteca-de-prueba", "2026-03-20");
    expect(after.endsOn).toBe(before.endsOn);
    expect(after.paymentCents).toBeLessThan(before.paymentCents);
    expect(after.rows).toEqual(
      buildSchedule(after.terms, loanEvents(db, "hipoteca-de-prueba")).map((r) =>
        expect.objectContaining(r),
      ),
    );
  });

  it("deshacer quita el evento, el pago y la deuda vuelve", () => {
    const item = unmatched("x1", -300_000, "2026-03-15");
    resolve(item.id, { resolution: "PREPAYMENT", mode: "REDUCE_TERM" });
    undoLoanItem(db, item.id);
    expect(loanEvents(db, "hipoteca-de-prueba").filter((e) => e.kind === "PREPAYMENT")).toEqual([]);
    expect(loanPayments(db, "hipoteca-de-prueba")).toEqual([]);
    expect(loanDebtCents(db, ACCOUNT)).toBe(1_200_000);
    expect(loadEntry(db, "x1")?.splits).toHaveLength(2);
  });

  it("el que deja la deuda a 0 cierra el préstamo, y deshacerlo lo reabre", () => {
    const item = unmatched("x1", -1_200_000, "2026-03-15");
    resolve(item.id, { resolution: "PREPAYMENT", mode: "REDUCE_TERM" });
    expect(loanDebtCents(db, ACCOUNT)).toBe(0);
    expect(getLoan(db, "hipoteca-de-prueba")?.closedOn).toBe("2026-03-15");
    undoLoanItem(db, item.id);
    expect(getLoan(db, "hipoteca-de-prueba")?.closedOn).toBeNull();
  });

  it("más de lo que se debe no vale", () => {
    const item = unmatched("x1", -1_300_000, "2026-03-15");
    expect(() => resolve(item.id, { resolution: "PREPAYMENT", mode: "REDUCE_TERM" })).toThrow(
      /más de lo que debes/,
    );
  });
});

describe("«Son intereses», «No es del préstamo» y «Entendido»", () => {
  it("INTEREST: todo gasto del préstamo, sin tocar la deuda", () => {
    const item = unmatched("x1", -4_000, "2026-01-05");
    resolve(item.id, { resolution: "INTEREST" });
    expect(loadEntry(db, "x1")).toMatchObject({
      categoryId: "prestamo-hipoteca-de-prueba",
      type: "WITHDRAWAL",
    });
    expect(loadEntry(db, "x1")?.splits).toHaveLength(2);
    expect(loanDebtCents(db, ACCOUNT)).toBe(1_200_000);
    expect(loanPayments(db, "hipoteca-de-prueba", "INTEREST")).toHaveLength(1);
    undoLoanItem(db, item.id);
    expect(loadEntry(db, "x1")?.categoryId).toBeUndefined();
  });

  it("NOT_LOAN: vuelve a «sin categoría», sin la frase, y se puede deshacer", () => {
    const item = unmatched();
    resolve(item.id, { resolution: "NOT_LOAN" });
    expect(loadEntry(db, "x1")).toMatchObject({});
    expect(loadEntry(db, "x1")?.reviewedAt).toBeUndefined();
    expect(loadEntry(db, "x1")?.explanation).toBeUndefined();
    expect(reviewQueue(db).uncategorized.flatMap((g) => g.entries.map((e) => e.id))).toContain(
      "x1",
    );
    undoLoanItem(db, item.id);
    expect(loadEntry(db, "x1")?.reviewedAt).toBe(NOW);
    expect(openReviewItems(db)).toHaveLength(1);
  });

  it("ACK archiva una cuota que no llegó y se puede deshacer", () => {
    checkMissedInstallments(db, { today: "2026-02-06", now: NOW, newId: ids });
    const [item] = openReviewItems(db);
    resolve(item?.id as string, { resolution: "ACK" });
    expect(openReviewItems(db)).toEqual([]);
    undoLoanItem(db, item?.id as string);
    expect(openReviewItems(db)).toHaveLength(1);
  });
});

describe("lo puesto a mano (RECLASSIFY)", () => {
  function manual() {
    addMovement(db, {
      id: "m1",
      date: "2026-01-30",
      cents: -51_577,
      description: "PRESTAMO 0001 CUOTA",
      manualCategory: "casa",
    });
    db.prepare(
      `INSERT INTO loan_review_items (id, loan_id, entry_id, kind, explanation, status, created_at)
       VALUES ('lr_m', 'hipoteca-de-prueba', 'm1', 'RECLASSIFY', 'Lo pusiste tú.', 'OPEN', ?)`,
    ).run(NOW);
    return "lr_m";
  }

  it("ACCEPT lo pasa a cuota y deshacer devuelve su categoría puesta a mano", () => {
    const id = manual();
    resolve(id, { resolution: "ACCEPT" });
    expect(loadEntry(db, "m1")).toMatchObject({
      categoryId: "prestamo-hipoteca-de-prueba",
      categorySource: "RULE",
    });
    undoLoanItem(db, id);
    expect(loadEntry(db, "m1")).toMatchObject({ categoryId: "casa", categorySource: "MANUAL" });
    expect(loadEntry(db, "m1")?.splits).toHaveLength(2);
  });

  it("REJECT lo deja como está y el aviso no vuelve", () => {
    const id = manual();
    resolve(id, { resolution: "REJECT" });
    expect(loadEntry(db, "m1")?.categoryId).toBe("casa");
    expect(openReviewItems(db)).toEqual([]);
  });

  it("ACCEPT de una entrada de dinero (la devolución) la pasa a compensación", () => {
    createLoan(
      db,
      loanInput({
        name: "Reforma",
        sharePct: 50,
        compensationPattern: "prestamo obra",
        compensationName: "Marta",
        statedPending: { on: "2025-12-10", cents: 1_200_000 },
      }),
      { today: "2026-11-02", now: NOW, newId: counter("e") },
    );
    addMovement(db, {
      id: "a1",
      date: "2026-02-03",
      cents: 25_000,
      description: "Prestamo obra",
      manualCategory: "otros-ingresos",
    });
    db.prepare(
      `INSERT INTO loan_review_items (id, loan_id, entry_id, kind, explanation, status, created_at)
       VALUES ('lr_a', 'reforma', 'a1', 'RECLASSIFY', 'Lo pusiste tú.', 'OPEN', ?)`,
    ).run(NOW);
    resolve("lr_a", { resolution: "ACCEPT" });
    expect(loadEntry(db, "a1")).toMatchObject({ type: "DEPOSIT", categoryId: "prestamo-reforma" });
  });
});

describe("errores", () => {
  it("no existe: 404; ya resuelto: 409; respuesta que no vale para ese aviso: 400", () => {
    expect(() => resolve("nada", { resolution: "ACK" })).toThrow(/No existe el aviso/);
    const item = unmatched();
    expect(() => resolve(item.id, { resolution: "ACK" })).toThrow(/no vale para este aviso/);
    expect(() => resolve(item.id, { resolution: "ACCEPT" })).toThrow(/no vale para este aviso/);
    resolve(item.id, { resolution: "NOT_LOAN" });
    expect(() => resolve(item.id, { resolution: "NOT_LOAN" })).toThrow(/ya está resuelto/);
  });

  it("deshacer: no existe, no está resuelto, o se resolvió solo", () => {
    expect(() => undoLoanItem(db, "nada")).toThrow(/No existe el aviso/);
    const item = unmatched();
    expect(() => undoLoanItem(db, item.id)).toThrow(/no está resuelto/);
    checkMissedInstallments(db, { today: "2026-02-06", now: NOW, newId: ids });
    const missed = openReviewItems(db).find((i) => i.kind === "MISSED");
    addMovement(db, { id: "ok", date: "2026-02-09", cents: -51_577, description: "PRESTAMO 0001" });
    classifyLoanMovements(db, { newEntryIds: new Set(["ok"]), now: NOW, newId: ids });
    expect(() => undoLoanItem(db, missed?.id as string)).toThrow(/se resolvió solo/);
  });

  it("si el movimiento ya no existe, pide recargar", () => {
    const item = unmatched();
    db.exec("PRAGMA foreign_keys = OFF");
    db.prepare("DELETE FROM journal_entries WHERE id = 'x1'").run();
    db.exec("PRAGMA foreign_keys = ON");
    expect(() => resolve(item.id, { resolution: "NOT_LOAN" })).toThrow(/ya no existe/);
  });

  it("el aviso de un préstamo que ya no existe no sale en la cola", () => {
    unmatched();
    db.exec("PRAGMA foreign_keys = OFF");
    db.prepare("DELETE FROM loans").run();
    db.exec("PRAGMA foreign_keys = ON");
    expect(loanReviewItems(db)).toEqual([]);
  });
});

describe("detalles de deshacer y de asientos raros", () => {
  it("deshacer una cuota reabre el aviso de «no ha llegado» que se cerró solo", () => {
    checkMissedInstallments(db, { today: "2026-02-06", now: NOW, newId: ids });
    const missed = openReviewItems(db).find((i) => i.kind === "MISSED");
    const item = unmatched("x1", -51_000, "2026-02-09");
    resolve(item.id, { resolution: "PAYMENT" });
    expect(getReviewItem(db, missed?.id as string)?.status).toBe("RESOLVED");
    undoLoanItem(db, item.id);
    expect(getReviewItem(db, missed?.id as string)?.status).toBe("OPEN");
  });

  it("un movimiento con más de dos apuntes no se toca", () => {
    const item = unmatched();
    db.prepare(
      "INSERT INTO splits (entry_id, position, account_id, amount_cents) VALUES ('x1', 2, 'sin-categoria-gastos', 0)",
    ).run();
    expect(() => resolve(item.id, { resolution: "NOT_LOAN" })).toThrow(/más de dos apuntes/);
  });
});

// ---------------------------------------------------------------------------
// P7: el historial de un préstamo dado de alta con el saldo de hoy (el saldo puesto cubre las
// cuotas) se puede resolver y la deuda sigue cuadrando con el saldo puesto.
// ---------------------------------------------------------------------------

const plus = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const hoy = { on: "2026-11-15", cents: 710_806 } as const;
const alta = { today: "2026-11-15", now: NOW, newId: counter("p7") };
const itemsOf = (loanId: string) =>
  openReviewItems(db)
    .filter((i) => i.loanId === loanId)
    .sort((a, b) => {
      const da = loadEntry(db, a.entryId as string)?.settledDate ?? "";
      const dbb = loadEntry(db, b.entryId as string)?.settledDate ?? "";
      return da < dbb ? -1 : da > dbb ? 1 : 0;
    });

describe("P7 · historial cubierto por el saldo puesto", () => {
  it("tipo hipoteca: cargos con categoría puesta a mano, 2 días después del vencimiento", () => {
    const rows = buildSchedule(loanInput().terms, []).slice(0, 10);
    for (const [i, r] of rows.entries()) {
      addMovement(db, {
        id: `h${i + 1}`,
        date: plus(r.dueOn, 2),
        cents: -r.paymentCents,
        description: "CASA PAGO 77",
        manualCategory: "casa",
      });
    }
    createLoan(
      db,
      loanInput({ name: "Casa", conceptPattern: "casa pago 77", statedPending: hoy }),
      alta,
    );
    const items = itemsOf("casa");
    expect(items.map((i) => i.kind)).toEqual(Array(10).fill("RECLASSIFY"));
    for (const item of items) resolve(item.id, { resolution: "ACCEPT" });
    expect(openReviewItems(db).filter((i) => i.loanId === "casa")).toEqual([]);
    expect(
      loanPayments(db, "casa", "INSTALLMENT")
        .map((p) => p.installment)
        .sort((a, b) => (a as number) - (b as number)),
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // El historial pasa al grupo Préstamos y la deuda sigue en el saldo puesto (0 céntimos).
    expect(loadEntry(db, "h1")).toMatchObject({ categoryId: "prestamo-casa" });
    expect(loadEntry(db, "h10")).toMatchObject({ categoryId: "prestamo-casa" });
    expect(loanDebtCents(db, "loan-casa")).toBe(710_806);
  });

  it("tipo padres: sin interés, día 17, se paga el 1-2 (14 días después): cada pago, su cuota", () => {
    const terms = {
      principalCents: 1_200_000,
      signedOn: "2025-10-17",
      firstDueOn: "2025-11-17",
      termMonths: 96,
      rateE6: 0,
      dueRule: "DAY" as const,
      dueDay: 17,
      businessDay: "NONE" as const,
      dayCount: "30_360" as const,
      adjustment: "NONE" as const,
    };
    const rows = buildSchedule(terms, []).slice(0, 12);
    for (const [i, r] of rows.entries()) {
      addMovement(db, {
        id: `p${i + 1}`,
        date: plus(r.dueOn, 14),
        cents: -12_500,
        description: "Prestamo casa",
      });
    }
    createLoan(
      db,
      loanInput({
        name: "Padres",
        conceptPattern: "prestamo casa",
        terms,
        feeTiers: [],
        statedPending: { on: "2026-11-15", cents: 1_050_000 },
      }),
      alta,
    );
    const items = itemsOf("padres");
    expect(items).toHaveLength(12);
    for (const item of items) resolve(item.id, { resolution: "PAYMENT" });
    const installments = loanPayments(db, "padres", "INSTALLMENT")
      .map((p) => p.installment as number)
      .sort((a, b) => a - b);
    expect(installments).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(loadEntry(db, "p12")).toMatchObject({ categoryId: "prestamo-padres" });
    expect(loanDebtCents(db, "loan-padres")).toBe(1_050_000);
    // La cuota 13 (17 nov) aún no vence: sigue siendo la siguiente.
    expect(loanDetail(db, "padres", "2026-11-15").rows.find((r) => r.next)?.n).toBe(13);
  });

  it("tipo reforma: la devolución de la otra persona entra como compensación y no toca la deuda", () => {
    addMovement(db, {
      id: "c1",
      date: plus(loanInput().terms.firstDueOn, 1),
      cents: 25_000,
      description: "MARTA DEVUELVE",
      manualCategory: "otros-ingresos",
    });
    createLoan(
      db,
      loanInput({
        name: "Reforma",
        conceptPattern: "reforma cargo",
        sharePct: 50,
        compensationPattern: "marta devuelve",
        compensationName: "Marta",
        statedPending: hoy,
      }),
      alta,
    );
    const [item] = itemsOf("reforma");
    expect(item?.kind).toBe("RECLASSIFY");
    resolve(item?.id as string, { resolution: "ACCEPT" });
    expect(loanPayments(db, "reforma")[0]?.kind).toBe("COMPENSATION");
    expect(loanDebtCents(db, "loan-reforma")).toBe(710_806);
  });

  it("un cargo que no es cuota (mucho antes de la primera) no se asigna a ninguna", () => {
    addMovement(db, { id: "r1", date: "2025-12-20", cents: -9_900, description: "CASA PAGO 77" });
    createLoan(
      db,
      loanInput({ name: "Casa", conceptPattern: "casa pago 77", statedPending: hoy }),
      alta,
    );
    const item = itemsOf("casa").find((i) => i.entryId === "r1");
    expect(item).toBeDefined();
    expect(() => resolve(item?.id as string, { resolution: "PAYMENT" })).toThrow(/ninguna cuota/);
    expect(loadEntry(db, "r1")?.splits).toHaveLength(2);
    expect(loanDebtCents(db, "loan-casa")).toBe(710_806);
  });

  it("deshacer una cuota del historial deja la deuda otra vez en el saldo puesto", () => {
    const [r1] = buildSchedule(loanInput().terms, []);
    addMovement(db, {
      id: "u1",
      date: plus((r1 as { dueOn: string }).dueOn, 2),
      cents: -(r1 as { paymentCents: number }).paymentCents,
      description: "CASA PAGO 77",
      manualCategory: "casa",
    });
    createLoan(
      db,
      loanInput({ name: "Casa", conceptPattern: "casa pago 77", statedPending: hoy }),
      alta,
    );
    const [item] = itemsOf("casa");
    resolve(item?.id as string, { resolution: "ACCEPT" });
    expect(loanDebtCents(db, "loan-casa")).toBe(710_806);
    undoLoanItem(db, item?.id as string);
    expect(loanPayments(db, "casa")).toEqual([]);
    expect(loanDebtCents(db, "loan-casa")).toBe(710_806);
    expect(loadEntry(db, "u1")).toMatchObject({ categoryId: "casa" });
  });

  it("un cargo nuevo, de después del saldo puesto, sigue yendo a la primera cuota sin cubrir", () => {
    createLoan(
      db,
      loanInput({ name: "Casa", conceptPattern: "casa pago 77", statedPending: hoy }),
      alta,
    );
    // Cuota 11 (30 nov 2026): aún no vencida el 15/11, pero se paga adelantada el 20/11 con 4 días de margen.
    const rows = buildSchedule(loanInput().terms, []);
    const eleven = rows[10] as { dueOn: string; paymentCents: number; n: number };
    addMovement(db, {
      id: "n1",
      date: "2026-11-27",
      cents: -(eleven.paymentCents + 3_000),
      description: "CASA PAGO 77",
    });
    classifyLoanMovements(db, { newEntryIds: new Set(["n1"]), now: NOW, newId: ids });
    const item = openReviewItems(db).find((i) => i.entryId === "n1");
    expect(item).toBeDefined();
    resolve(item?.id as string, { resolution: "PAYMENT" });
    expect(loanPayments(db, "casa", "INSTALLMENT")[0]?.installment).toBe(11);
  });
});
