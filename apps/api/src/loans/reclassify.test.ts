/**
 * El historial al dar de alta un préstamo (encargo 006, P3; H6): con una base en un fichero
 * temporal (para la copia), movimientos ya importados inventados y el reloj fijo.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, inTransaction, openDb } from "../db/db";
import { loadEntry } from "../import/ledger";
import { monthlyCloses } from "../panel/history";
import { rowCounts } from "../server/test-support";
import { createLoan, previewLoan } from "./create";
import { loanDebtCents } from "./ledger";
import {
  backupDatabase,
  backupFileName,
  databaseDir,
  planCounts,
  reclassifyLoanHistory,
  reclassifyStep,
} from "./reclassify";
import { loanPayments, openReviewItems } from "./store";
import { addBank, addMovement, counter, loanInput, NOW } from "./test-support";

let dir: string;
let db: Db;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "finanzas-loan-"));
  db = openDb(join(dir, "data", "f.sqlite"));
  addBank(db);
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Lo ya importado: tres cuotas de la hipoteca (una con 10 céntimos de más), un pago extra, uno puesto a mano y la devolución. */
function history() {
  addMovement(db, {
    id: "h1",
    date: "2026-01-30",
    cents: -51_577,
    description: "PRESTAMO 0001 CUOTA",
  });
  addMovement(db, {
    id: "h2",
    date: "2026-02-27",
    cents: -51_587,
    description: "PRESTAMO 0001 CUOTA",
  });
  addMovement(db, {
    id: "h3",
    date: "2026-03-31",
    cents: -51_577,
    description: "PRESTAMO 0001 CUOTA",
  });
  addMovement(db, {
    id: "h4",
    date: "2026-04-15",
    cents: -300_000,
    description: "PRESTAMO 0001 EXTRA",
  });
  addMovement(db, {
    id: "h5",
    date: "2026-04-30",
    cents: -51_577,
    description: "PRESTAMO 0001 CUOTA",
    manualCategory: "casa",
  });
  addMovement(db, {
    id: "h6",
    date: "2026-02-03",
    cents: 25_000,
    description: "Prestamo obra Marta",
  });
  addMovement(db, { id: "h7", date: "2026-02-10", cents: -3_000, description: "Compra del súper" });
  // De antes de la firma: no se toca.
  addMovement(db, {
    id: "h0",
    date: "2025-11-30",
    cents: -51_577,
    description: "PRESTAMO 0001 CUOTA",
  });
}

const input = (over = {}) =>
  loanInput({
    statedPending: { on: "2026-10-31", cents: 700_000 },
    sharePct: 50,
    compensationPattern: "prestamo obra",
    compensationName: "Marta",
    ...over,
  });
const ctx = (backupDir: string | undefined = dir) => ({
  today: "2026-11-02",
  now: NOW,
  newId: counter("k"),
  backupDir,
});

describe("previewReclassify (la vista previa del alta)", () => {
  it("cuenta lo que casaría y lo que iría a la cola, y no escribe nada", () => {
    history();
    const before = rowCounts(db);
    const p = previewLoan(db, input());
    // 3 cuotas + la devolución casan; el pago extra y el puesto a mano van a la cola.
    expect(p).toMatchObject({ matchedPayments: 4, toReview: 2 });
    expect(rowCounts(db)).toEqual(before);
  });

  it("sin historial, 0 y 0", () => {
    expect(previewLoan(db, input())).toMatchObject({ matchedPayments: 0, toReview: 0 });
  });

  it("planCounts suma cuotas y devoluciones, y avisos y puestos a mano", () => {
    expect(planCounts({ installments: [], compensations: [], unmatched: [], manual: [] })).toEqual({
      matched: 0,
      toReview: 0,
    });
  });
});

describe("reclassifyLoanHistory: al dar de alta (H6)", () => {
  it("las cuotas ya importadas pasan a cuotas y la deuda baja por su capital", () => {
    history();
    createLoan(db, input({ statedPending: { on: "2025-12-10", cents: 1_200_000 } }), ctx());
    expect(loadEntry(db, "h1")?.splits.map((s) => s.amountCents)).toEqual([-51_577, 46_547, 5_030]);
    expect(loadEntry(db, "h2")?.splits.map((s) => s.amountCents)).toEqual([
      -51_587,
      51_587 - 2_884,
      2_884,
    ]);
    expect(loadEntry(db, "h3")?.categoryId).toBe("prestamo-hipoteca-de-prueba");
    expect(loadEntry(db, "h0")?.categoryId).toBeUndefined();
    expect(loadEntry(db, "h7")?.categoryId).toBeUndefined();
    expect(loanPayments(db, "hipoteca-de-prueba", "INSTALLMENT").map((p) => p.installment)).toEqual(
      expect.arrayContaining([1, 2, 3]),
    );
    // 1.200.000 − capital de las tres cuotas (la 2.ª con 10 céntimos de más).
    expect(loanDebtCents(db, "loan-hipoteca-de-prueba")).toBe(
      1_200_000 - 46_547 - (51_587 - 2_884) - 48_815,
    );
  });

  it("la devolución de Marta pasa a compensación", () => {
    history();
    createLoan(db, input(), ctx());
    expect(loadEntry(db, "h6")).toMatchObject({
      type: "DEPOSIT",
      categoryId: "prestamo-hipoteca-de-prueba",
    });
    expect(loanPayments(db, "hipoteca-de-prueba", "COMPENSATION")).toHaveLength(1);
  });

  it("lo que no cuadra sale en la cola y se queda en el libro; lo puesto a mano no se pisa", () => {
    history();
    createLoan(db, input(), ctx());
    const items = openReviewItems(db);
    expect(items.map((i) => [i.kind, i.entryId]).sort()).toEqual([
      ["RECLASSIFY", "h5"],
      ["UNMATCHED", "h4"],
    ]);
    expect(items.find((i) => i.kind === "RECLASSIFY")?.explanation).toBe(
      "Este cargo de «Hipoteca de prueba» (515,77 €) lo pusiste tú en otra categoría. ¿Lo paso a «Préstamos»?",
    );
    expect(loadEntry(db, "h5")).toMatchObject({ categoryId: "casa", categorySource: "MANUAL" });
    expect(loadEntry(db, "h4")?.splits).toHaveLength(2);
    expect(loadEntry(db, "h4")?.reviewedAt).toBe(NOW);
  });

  it("los cierres de 12 meses y el saldo del banco no cambian", () => {
    history();
    const closes = monthlyCloses(db, "2026-11-02");
    createLoan(db, input(), ctx());
    expect(monthlyCloses(db, "2026-11-02")).toEqual(closes);
  });

  it("apunta el paso en data_steps y la segunda vez no hace nada", () => {
    history();
    createLoan(db, input(), ctx());
    const step = db
      .prepare("SELECT detail FROM data_steps WHERE name = ?")
      .get(reclassifyStep("hipoteca-de-prueba")) as {
      detail: string;
    };
    expect(JSON.parse(step.detail)).toEqual({ changed: 4, toReview: 2 });
    const before = rowCounts(db);
    expect(
      reclassifyLoanHistory(db, "hipoteca-de-prueba", {
        backupDir: dir,
        now: NOW,
        newId: counter("z"),
      }),
    ).toEqual({
      skipped: true,
      changed: 0,
      toReview: 0,
    });
    expect(rowCounts(db)).toEqual(before);
  });

  it("un préstamo que no existe: nada", () => {
    expect(reclassifyLoanHistory(db, "nada", { now: NOW, newId: counter("z") }).skipped).toBe(true);
  });
});

describe("la copia de la base antes de reescribir", () => {
  it("existe y es de antes de tocar nada", () => {
    history();
    createLoan(db, input(), ctx());
    const file = join(dir, backupFileName(NOW));
    expect(existsSync(file)).toBe(true);
    const copy = openDb(file);
    expect(copy.prepare("SELECT COUNT(*) AS n FROM splits WHERE entry_id = 'h1'").get()).toEqual({
      n: 2,
    });
    expect(
      copy.prepare("SELECT category_id AS c FROM journal_entries WHERE id = 'h1'").get(),
    ).toEqual({ c: null });
    copy.close();
  });

  it("sin nada que reescribir, no hace copia", () => {
    createLoan(db, input(), ctx());
    expect(existsSync(join(dir, backupFileName(NOW)))).toBe(false);
  });

  it("si la copia falla, no cambia nada y no apunta el paso", () => {
    createLoan(db, input(), ctx());
    db.prepare("DELETE FROM data_steps").run();
    history();
    const before = rowCounts(db);
    const bad = join(dir, "no-existe", "mas");
    expect(() =>
      reclassifyLoanHistory(db, "hipoteca-de-prueba", {
        backupDir: bad,
        now: NOW,
        newId: counter("z"),
      }),
    ).toThrow(/No he podido hacer la copia/);
    expect(rowCounts(db)).toEqual(before);
    expect(loadEntry(db, "h1")?.categoryId).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) AS n FROM data_steps").get()).toEqual({ n: 0 });
  });

  it("dentro de una transacción no copia (VACUUM no puede) y la transacción lo deshace todo si falla", () => {
    history();
    const before = rowCounts(db);
    expect(() =>
      inTransaction(db, () => {
        createLoan(db, input(), ctx(join(dir, "no-existe")));
        throw new Error("falla algo después");
      }),
    ).toThrow(/falla algo/);
    expect(rowCounts(db)).toEqual(before);
    expect(loadEntry(db, "h1")?.categoryId).toBeUndefined();
  });

  it("backupDatabase y databaseDir", () => {
    expect(databaseDir(db)).toBe(join(dir, "data"));
    backupDatabase(db, dir, NOW);
    expect(existsSync(join(dir, backupFileName(NOW)))).toBe(true);
    backupDatabase(db, dir, NOW); // una copia ya hecha vale
    const memory = openDb(":memory:");
    expect(databaseDir(memory)).toBeUndefined();
    memory.close();
  });
});
