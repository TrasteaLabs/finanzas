/**
 * «Editar» un préstamo mal dado de alta (encargo 024): nombre, concepto y día de cobro, con el
 * historial ya importado. Reloj fijo y cifras inventadas (el cuadro A de `ledger-engine`).
 */
import { buildSchedule } from "@finanzas/ledger-engine";
import type { EditLoanRequest } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { loadEntries, loadEntry } from "../import/ledger";
import { changeRate, createLoan, setBalance } from "./create";
import { loanDetail } from "./detail";
import { editLoan, moveDueDay } from "./edit";
import { loanDebtCents } from "./ledger";
import { checkMissedInstallments, classifyLoanMovements } from "./payments";
import {
  addLoanEvent,
  addReviewItem,
  keepPlace,
  loanEvents,
  loanPayments,
  openReviewItems,
  resolveReviewItem,
} from "./store";
import { addBank, addMovement, ctx, loanInput, NOW, TERMS_A, TODAY } from "./test-support";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
});
afterEach(() => db.close());

const ID = "hipoteca-de-prueba";
const DEBT = "loan-hipoteca-de-prueba";
const edit = (req: Partial<EditLoanRequest>) => editLoan(db, ID, { confirm: true, ...req }, ctx());

/** Sin fines de semana ni periodo de ajuste: solo cambian las fechas. */
const PLAIN = { ...TERMS_A, businessDay: "NONE", adjustment: "NONE" } as const;

/** Los cargos del banco: el día 1 (o el siguiente) del mes de después de cada fin de mes. */
const CHARGES = ["2026-02-02", "2026-03-02", "2026-04-01", "2026-05-04"];
/** Un préstamo recién firmado, con cuatro cuotas ya importadas que llegan el día 1. */
function withHistory(over: Parameters<typeof loanInput>[0] = {}) {
  CHARGES.forEach((date, i) => {
    addMovement(db, { id: `m${i + 1}`, date, cents: -51_577, description: "PRESTAMO 0001 CUOTA" });
  });
  return createLoan(
    db,
    loanInput({ statedPending: { on: "2025-12-10", cents: 1_200_000 }, ...over }),
    ctx(),
  );
}
const installments = () =>
  loanPayments(db, ID, "INSTALLMENT")
    .map((p) => [p.entryId, p.installment, p.dueOn])
    .sort();

describe("moveDueDay: cada cuota sigue siendo la misma", () => {
  it("sin pagos, la fecha más cercana: de fin de enero al día 1 es el 1 de febrero, no el de enero", () => {
    expect(moveDueDay(TERMS_A, { rule: "DAY", day: 1 }, []).firstDueOn).toBe("2026-02-01");
    expect(moveDueDay(TERMS_A, { rule: "DAY", day: 28 }, []).firstDueOn).toBe("2026-01-28");
  });

  it("con pagos, mandan los pagos aunque la fecha escrita esté más cerca de otro mes", () => {
    const paid = [{ installment: 1, on: "2026-01-05" }];
    expect(moveDueDay(TERMS_A, { rule: "DAY", day: 5 }, paid).firstDueOn).toBe("2026-01-05");
    expect(moveDueDay(TERMS_A, { rule: "DAY", day: 5 }, []).firstDueOn).toBe("2026-02-05");
  });

  it("un día que no tiene el mes es su último día; y nunca antes de la firma", () => {
    const feb = { ...TERMS_A, firstDueOn: "2026-02-28" };
    expect(moveDueDay(feb, { rule: "DAY", day: 31 }, []).firstDueOn).toBe("2026-02-28");
    const tight = { ...TERMS_A, signedOn: "2026-01-20", firstDueOn: "2026-01-30" };
    // El 15 de enero sería lo más cerca, pero es de antes de la firma.
    expect(moveDueDay(tight, { rule: "DAY", day: 15 }, []).firstDueOn).toBe("2026-02-15");
  });

  it("de un día fijo a fin de mes se quita el día", () => {
    const day = { ...TERMS_A, dueRule: "DAY" as const, dueDay: 1, firstDueOn: "2026-02-01" };
    const moved = moveDueDay(day, { rule: "EOM", day: null }, []);
    expect(moved).toMatchObject({ dueRule: "EOM", dueDay: null, firstDueOn: "2026-01-31" });
  });
});

describe("editar el día de cobro con historial", () => {
  it("sin confirmar enseña las fechas (la del sábado 1 de enero, el viernes) y no cambia nada", () => {
    withHistory();
    const before = loanDetail(db, ID, TODAY);
    expect(before.rows.filter((r) => r.paid).map((r) => r.n)).toEqual([1, 2, 3, 4]);

    const seen = edit({ due: { rule: "DAY", day: 1 }, confirm: false });
    expect(seen).toMatchObject({
      before: { nextOn: "2026-11-30", endsOn: "2027-12-31" },
      after: { nextOn: "2026-12-01", endsOn: "2027-12-31" },
      applied: false,
    });
    expect(loanDetail(db, ID, TODAY)).toEqual(before);
  });

  it("las cuotas pagadas siguen siendo las mismas, con su fecha nueva; ni el libro ni los importes cambian", () => {
    withHistory({ terms: PLAIN });
    const before = loanDetail(db, ID, TODAY);
    const ledger = loadEntries(db);
    const result = edit({ due: { rule: "DAY", day: 1 } });
    expect(result).toEqual({
      before: { nextOn: "2026-11-30", endsOn: "2027-12-31" },
      after: { nextOn: "2026-12-01", endsOn: "2028-01-01" },
      matchedPayments: 0,
      applied: true,
    });
    const after = loanDetail(db, ID, TODAY);
    expect(after.rows.filter((r) => r.paid).map((r) => r.n)).toEqual([1, 2, 3, 4]);
    expect(after.rows.map((r) => [r.paymentCents, r.principalCents])).toEqual(
      before.rows.map((r) => [r.paymentCents, r.principalCents]),
    );
    expect(after.pendingCents).toBe(before.pendingCents);
    expect(loadEntries(db)).toEqual(ledger);
    expect(installments()).toEqual([
      ["m1", 1, "2026-02-01"],
      ["m2", 2, "2026-03-01"],
      ["m3", 3, "2026-04-01"],
      ["m4", 4, "2026-05-01"],
    ]);
  });

  it("los avisos de «no ha llegado»: los abiertos se rehacen con la fecha nueva y los vistos no vuelven", () => {
    withHistory({ terms: PLAIN });
    checkMissedInstallments(db, ctx());
    const open = openReviewItems(db).filter((i) => i.kind === "MISSED");
    // De la 5 (31 de mayo) a la 9 (30 de septiembre); la del 31 de octubre aún no llega tarde.
    expect(open.map((i) => i.dueOn)).toEqual([
      "2026-05-31",
      "2026-06-30",
      "2026-07-31",
      "2026-08-31",
      "2026-09-30",
    ]);
    resolveReviewItem(db, open[0]?.id as string, '{"resolution":"ACK","previous":null}', NOW);
    edit({ due: { rule: "DAY", day: 1 } });
    const now = openReviewItems(db).filter((i) => i.kind === "MISSED");
    expect(now.map((i) => i.dueOn).sort()).toEqual([
      "2026-07-01",
      "2026-08-01",
      "2026-09-01",
      "2026-10-01",
    ]);
    expect(now.every((i) => i.explanation.includes(" 1 "))).toBe(true);
    checkMissedInstallments(db, ctx());
    expect(openReviewItems(db).filter((i) => i.kind === "MISSED")).toHaveLength(4);
  });

  it("un cambio de tipo sigue en su cuota", () => {
    withHistory({ terms: PLAIN });
    changeRate(db, ID, { rateE6: 20_000, fromInstallment: 12, confirm: true }, ctx());
    const before = loanDetail(db, ID, TODAY).rows.map((r) => r.paymentCents);
    edit({ due: { rule: "DAY", day: 1 } });
    expect(loanDetail(db, ID, TODAY).rows.map((r) => r.paymentCents)).toEqual(before);
    expect(
      db.prepare("SELECT effective_on AS f FROM loan_events WHERE kind = 'RATE_CHANGE'").get(),
    ).toEqual({ f: "2027-01-01" });
  });

  it("el mismo día que ya tenía no mueve nada; un préstamo que no existe es un 404", () => {
    withHistory();
    const before = loanDetail(db, ID, TODAY);
    edit({ due: { rule: "EOM", day: null } });
    expect(loanDetail(db, ID, TODAY)).toEqual(before);
    expect(() => editLoan(db, "otro", { name: "x", confirm: true }, ctx())).toThrow(/No existe/);
  });
});

describe("los saldos puestos y las amortizaciones siguen entre las mismas dos cuotas", () => {
  const before = ["2026-01-31", "2026-02-28", "2026-03-31"];
  const dayFive = ["2026-02-05", "2026-03-05", "2026-04-05"];
  const dayTwenty = ["2026-01-20", "2026-02-20", "2026-03-20"];

  it.each([
    ["2026-02-10", dayFive, "2026-02-10", "ya está en su sitio"],
    ["2026-01-31", dayFive, "2026-02-05", "no antes de la cuota que ya llevaba dentro"],
    ["2026-02-25", dayTwenty, "2026-02-19", "ni después de la que aún no"],
    ["2026-01-10", dayFive, "2026-01-10", "antes de la primera, sin suelo"],
    ["2026-03-31", dayFive, "2026-04-05", "tras la última, sin techo"],
    ["2026-05-01", dayFive, "2026-05-01", "tras la última y ya en su sitio"],
  ])("%s → %s (%s)", (on, after, expected) => {
    expect(keepPlace(on, before, after)).toBe(expected);
  });

  const paid = [
    { installment: 2, on: "2026-02-27" },
    { installment: 3, on: "2026-04-01" },
  ];
  it.each([
    ["2026-03-01", dayFive, paid, "2026-03-05", "tras la última cobrada hasta ese día"],
    ["2026-03-31", dayTwenty, paid, "2026-03-19", "antes de la primera cobrada después"],
    ["2026-02-01", dayFive, paid, "2026-02-05", "el historial empieza después: la 1 ya iba dentro"],
    ["2026-02-10", dayFive, paid, "2026-02-10", "y ya en su sitio"],
    ["2026-04-03", dayFive, paid, "2026-04-05", "sin cargos después, solo cuenta el suelo"],
    ["2026-05-10", dayFive, paid, "2026-05-10", "y sin techo"],
  ])("con cargos, %s → %s", (on, after, payments, expected) => {
    expect(keepPlace(on, before, after, payments)).toBe(expected);
  });

  const DAY_ONE = { ...PLAIN, dueRule: "DAY" as const, dueDay: 1, firstDueOn: "2026-02-01" };
  const rows = () => loanDetail(db, ID, TODAY).rows.map((r) => [r.paymentCents, r.pendingCents]);

  it("un saldo puesto tras cobrarse una cuota no la descuenta dos veces al pasar a un día posterior", () => {
    withHistory({ terms: DAY_ONE });
    const pendingCents = (buildSchedule(DAY_ONE)[2]?.pendingCents ?? 0) - 10_000;
    // La cuota 3 se cobró el 1 de abril: el saldo del 3 ya la lleva dentro.
    setBalance(db, ID, { on: "2026-04-03", pendingCents, confirm: true }, ctx());
    const old = rows();
    edit({ due: { rule: "DAY", day: 5 } });
    expect(rows()).toEqual(old);
  });

  it("corregir un día mal puesto deja el saldo en su fecha y el cargo siguiente casa solo", () => {
    // El banco cobra el 5; se dio de alta con el día 1 y con el saldo de antes del cargo de mayo.
    const real = buildSchedule({ ...DAY_ONE, dueDay: 5, firstDueOn: "2026-02-05" });
    ["2026-02-05", "2026-03-05", "2026-04-06"].forEach((date, i) => {
      addMovement(db, { id: `r${i}`, date, cents: -51_577, description: "PRESTAMO 0001 CUOTA" });
    });
    const cents = real[2]?.pendingCents ?? 0;
    createLoan(
      db,
      loanInput({ terms: DAY_ONE, statedPending: { on: "2026-05-02", cents } }),
      ctx(),
    );
    edit({ due: { rule: "DAY", day: 5 } });
    expect(loanEvents(db, ID)).toMatchObject([{ kind: "BALANCE_SET", on: "2026-05-02" }]);
    expect(Math.abs((rows()[3]?.[0] ?? 0) - (real[3]?.paymentCents ?? 0))).toBeLessThanOrEqual(1);

    addMovement(db, {
      id: "mayo",
      date: "2026-05-05",
      cents: -51_577,
      description: "PRESTAMO 0001 CUOTA",
    });
    classifyLoanMovements(db, { newEntryIds: new Set(["mayo"]), now: NOW, newId: ctx().newId });
    expect(installments()).toContainEqual(["mayo", 4, "2026-05-05"]);
  });

  it("dos apuntes que acaban el mismo día conservan su orden aunque se apuntaran al revés", () => {
    withHistory({ terms: DAY_ONE });
    setBalance(db, ID, { on: "2026-04-03", pendingCents: 900_000, confirm: true }, ctx());
    addLoanEvent(db, {
      id: "antes",
      loanId: ID,
      effectiveOn: "2026-04-02",
      event: {
        kind: "PREPAYMENT",
        on: "2026-04-02",
        amountCents: 100_000,
        mode: "REDUCE_PAYMENT",
      },
      entryId: null,
      createdAt: NOW,
    });
    const old = rows();
    edit({ due: { rule: "DAY", day: 5 } });
    expect(loanEvents(db, ID).map((e) => e.kind)).toEqual([
      "BALANCE_SET",
      "PREPAYMENT",
      "BALANCE_SET",
    ]);
    expect(rows()).toEqual(old);
  });
});

describe("editar el nombre y el concepto", () => {
  it("el nombre cambia en la ficha, en su cuenta y en su categoría", () => {
    withHistory();
    edit({ name: "Hipoteca de la casa" });
    expect(loanDetail(db, ID, TODAY).name).toBe("Hipoteca de la casa");
    const name = (table: string, id: string) =>
      (db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id) as { name: string }).name;
    expect(name("accounts", DEBT)).toBe("Hipoteca de la casa");
    expect(name("categories", "prestamo-hipoteca-de-prueba")).toBe("Hipoteca de la casa");
  });

  it("una categoría que ya habías renombrado se queda con tu nombre", () => {
    withHistory();
    db.prepare("UPDATE categories SET name = 'La casa' WHERE id = ?").run(
      "prestamo-hipoteca-de-prueba",
    );
    edit({ name: "Otra" });
    expect(
      db.prepare("SELECT name FROM categories WHERE id = 'prestamo-hipoteca-de-prueba'").get(),
    ).toEqual({ name: "La casa" });
  });

  it("con el concepto bien puesto, los cargos de después del saldo pasan a ser sus cuotas", () => {
    // Mal dado de alta: el concepto no casa con nada, y el saldo es el de tras la segunda cuota.
    withHistory({
      terms: PLAIN,
      conceptPattern: "otra cosa",
      statedPending: {
        on: "2026-03-10",
        cents: buildSchedule(PLAIN)[1]?.pendingCents ?? 0,
      },
    });
    expect(installments()).toEqual([]);
    const debt = loanDebtCents(db, DEBT);

    const seen = edit({ conceptPattern: "prestamo 0001", confirm: false });
    expect(seen).toMatchObject({ matchedPayments: 2, applied: false });
    expect(installments()).toEqual([]);

    expect(edit({ conceptPattern: "prestamo 0001" }).matchedPayments).toBe(2);
    // Las dos primeras ya van dentro del saldo que puso la persona: no se tocan.
    expect(installments().map((p) => p.slice(0, 2))).toEqual([
      ["m3", 3],
      ["m4", 4],
    ]);
    const principal = loanDetail(db, ID, TODAY).rows.slice(2, 4);
    expect(loanDebtCents(db, DEBT)).toBe(
      (debt as number) - principal.reduce((n, r) => n + 51_577 - r.interestCents, 0),
    );
    expect(loadEntry(db, "m1")?.categoryId).toBeUndefined();
    expect(openReviewItems(db).filter((i) => i.kind !== "MISSED")).toEqual([]);
  });

  it("no toca lo categorizado a mano ni lo que ya espera en la cola", () => {
    db.prepare(
      `INSERT INTO categories (id, name, kind, parent_id, color, position)
       VALUES ('ocio', 'Ocio', 'EXPENSE', NULL, '#336699', 1)`,
    ).run();
    addMovement(db, {
      id: "mano",
      date: "2026-02-02",
      cents: -51_577,
      description: "PRESTAMO 0001 CUOTA",
      manualCategory: "ocio",
    });
    addMovement(db, {
      id: "cola",
      date: "2026-03-02",
      cents: -51_577,
      description: "PRESTAMO 0001 CUOTA",
    });
    createLoan(
      db,
      loanInput({
        conceptPattern: "otra cosa",
        statedPending: { on: "2025-12-10", cents: 1_200_000 },
      }),
      ctx(),
    );
    addReviewItem(db, {
      id: "aviso",
      loanId: ID,
      entryId: "cola",
      kind: "UNMATCHED",
      dueOn: null,
      expectedCents: null,
      explanation: "¿Qué es?",
      createdAt: NOW,
    });
    expect(edit({ conceptPattern: "prestamo 0001" }).matchedPayments).toBe(0);
  });
});
