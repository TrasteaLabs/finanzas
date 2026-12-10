/** Objetivos, cuenta común y techo (encargo 010, P3; H11-H14) con un libro inventado. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { movement, openBillsDb, SAVINGS } from "../bills/test-support";
import { BooksError } from "../books/errors";
import type { Db } from "../db/db";
import { counter } from "../loans/test-support";
import {
  createGoal,
  deleteGoal,
  type GoalContext,
  listGoalRows,
  panelPlan,
  patchGoal,
  planOf,
  releaseFromGoal,
  restoreGoal,
  saveToGoal,
  sharedLite,
} from "./goals";
import { putAppSettings } from "./settings";

let db: Db;
const TODAY = "2026-11-12";
const NOW = "2026-11-12T10:00:00.000Z";
const newId = counter("g");
const ctx = (): GoalContext => ({ today: TODAY, now: NOW, newId });
const goal = (name = "Viaje", targetCents = 100_000, dueOn: string | null = null) =>
  createGoal(db, { name, targetCents, dueOn }, ctx());
const common = () => putAppSettings(db, { sharedAccountId: SAVINGS }, NOW);
/** El mensaje de un error de la API, con los espacios finos normales. */
const phrase = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BooksError);
    return (e as Error).message.replaceAll(" ", " ");
  }
  return null;
};

beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

describe("cuenta común", () => {
  it("sin cuenta elegida: shared null y las candidatas son las cuentas ASSET propias", () => {
    const p = planOf(db, TODAY);
    expect(p.shared).toBeNull();
    expect(p.candidates.map((c) => c.accountId).sort()).toEqual(["ahorro", "banco"]);
    expect(panelPlan(db, TODAY)).toBeNull();
  });

  it("con cuenta elegida: saldo, apartado y libre; las candidatas ya no hacen falta", () => {
    common();
    goal();
    const p = planOf(db, TODAY);
    expect(p.shared).toMatchObject({
      accountId: SAVINGS,
      balanceCents: 500_000,
      savedCents: 0,
      freeCents: 500_000,
      usedCents: 0,
    });
    expect(p.candidates).toEqual([]);
    expect(panelPlan(db, TODAY)).not.toBeNull();
  });

  it("dos cuentas de ahorro: solo cuenta la elegida", () => {
    common();
    const a = goal();
    saveToGoal(db, a.id, 100_000, ctx());
    // El movimiento está en la otra cuenta: no toca a la común.
    movement(db, "2026-11-05", -300_000, "OTRA COSA", { category: "supermercado" });
    expect(planOf(db, TODAY).shared?.balanceCents).toBe(500_000);
  });

  it("sharedLite: lo que mira el aviso; sin cuenta, null", () => {
    expect(sharedLite(db, TODAY)).toBeNull();
    common();
    expect(sharedLite(db, TODAY)).toMatchObject({ accountId: SAVINGS, usedCents: 0 });
  });
});

describe("objetivos: crear, editar, borrar y deshacer", () => {
  it("crea con pct 0 y sin ritmo sin fecha; con fecha, el ritmo", () => {
    const a = goal("Sin fecha");
    expect(a).toMatchObject({ pct: 0, done: false, perMonthCents: null, leftCents: 100_000 });
    const b = goal("Con fecha", 90_000, "2027-01-31");
    expect(b.perMonthCents).toBe(30_000); // nov, dic y ene
  });

  it("edita nombre, meta y fecha (también quitar la fecha)", () => {
    const a = goal("Viaje", 100_000, "2027-01-31");
    const b = patchGoal(db, a.id, { name: "Japón", targetCents: 200_000 }, ctx());
    expect(b).toMatchObject({ name: "Japón", targetCents: 200_000, dueOn: "2027-01-31" });
    expect(patchGoal(db, a.id, { dueOn: null }, ctx()).dueOn).toBeNull();
  });

  it("un objetivo que no existe: 404", () => {
    const e = () => patchGoal(db, "no", { name: "X" }, ctx());
    expect(e).toThrow(BooksError);
    expect(() => deleteGoal(db, "no", ctx())).toThrow(BooksError);
    expect(() => restoreGoal(db, "no", ctx())).toThrow(BooksError);
  });

  it("borrar con dinero devuelve lo apartado a libre, y «Deshacer» lo recupera", () => {
    common();
    const a = goal();
    saveToGoal(db, a.id, 100_000, ctx());
    expect(planOf(db, TODAY).shared?.freeCents).toBe(400_000);
    deleteGoal(db, a.id, ctx());
    expect(planOf(db, TODAY).shared?.freeCents).toBe(500_000);
    expect(planOf(db, TODAY).goals).toEqual([]);
    expect(listGoalRows(db)).toEqual([]);
    const back = restoreGoal(db, a.id, ctx());
    expect(back.savedCents).toBe(100_000);
    expect(planOf(db, TODAY).shared?.freeCents).toBe(400_000);
  });

  it("un objetivo borrado no se puede editar ni apartar", () => {
    common();
    const a = goal();
    deleteGoal(db, a.id, ctx());
    expect(() => patchGoal(db, a.id, { name: "X" }, ctx())).toThrow(BooksError);
    expect(() => saveToGoal(db, a.id, 100, ctx())).toThrow(BooksError);
  });
});

describe("apartar y quitar (H11)", () => {
  it("apartar justo el libre vale; un céntimo más no, con su frase", () => {
    common();
    const a = goal("Viaje", 900_000);
    expect(saveToGoal(db, a.id, 500_000, ctx()).shared?.freeCents).toBe(0);
    const msg = phrase(() => saveToGoal(db, a.id, 1, ctx()));
    expect(msg).toBe("Solo hay 0 € libres en la cuenta.".replace("0 €", "0,00 €"));
  });

  it("la frase dice cuánto hay libre", () => {
    common();
    const a = goal("Viaje", 900_000);
    saveToGoal(db, a.id, 200_000, ctx());
    expect(phrase(() => saveToGoal(db, a.id, 300_001, ctx()))).toBe(
      "Solo hay 3.000,00 € libres en la cuenta.",
    );
  });

  it("sin cuenta común no se puede apartar", () => {
    const a = goal();
    expect(phrase(() => saveToGoal(db, a.id, 100, ctx()))).toBe("Elige primero tu cuenta común.");
  });

  it("quitar: hasta lo apartado; más, con su frase; y se suma en el plan", () => {
    common();
    const a = goal();
    saveToGoal(db, a.id, 30_000, ctx());
    const p = releaseFromGoal(db, a.id, 10_000, ctx());
    expect(p.goals[0]?.savedCents).toBe(20_000);
    expect(phrase(() => releaseFromGoal(db, a.id, 20_001, ctx()))).toBe(
      "Este objetivo solo tiene 200,00 € apartados.",
    );
    expect(releaseFromGoal(db, a.id, 20_000, ctx()).goals[0]?.savedCents).toBe(0);
  });

  it("la suma es de todos los objetivos", () => {
    common();
    const a = goal("A", 900_000);
    const b = goal("B", 900_000);
    saveToGoal(db, a.id, 400_000, ctx());
    expect(phrase(() => saveToGoal(db, b.id, 100_001, ctx()))).toContain("1.000,00 €");
    expect(saveToGoal(db, b.id, 100_000, ctx()).shared?.savedCents).toBe(500_000);
  });
});

describe("libre negativo (H12)", () => {
  it("si el saldo baja por debajo de lo apartado, libre sale negativo y no se toca nada", () => {
    common();
    const a = goal("Viaje", 900_000);
    saveToGoal(db, a.id, 400_000, ctx());
    // Se gastan 300 € de la cuenta común: saldo 200 €, apartado 400 €.
    movement(db, "2026-11-05", -300_000, "GASTO", { category: "supermercado", account: SAVINGS });
    const p = planOf(db, TODAY);
    expect(p.shared).toMatchObject({
      balanceCents: 200_000,
      savedCents: 400_000,
      freeCents: -200_000,
      usedCents: 200_000,
    });
    expect(p.goals[0]?.savedCents).toBe(400_000);
    expect(sharedLite(db, TODAY)?.usedCents).toBe(200_000);
  });
});

describe("techo de gasto (H14)", () => {
  const spend = (date: string, cents: number) =>
    movement(db, date, -cents, "COMPRA SUPER", { category: "supermercado" });

  it("apagado por defecto: sin techo, el estado es OK y no hay barra", () => {
    spend("2026-11-05", 20_000);
    const { cap } = planOf(db, TODAY);
    expect(cap).toMatchObject({ on: false, cents: null, spentCents: 20_000, pct: 0, state: "OK" });
    expect(cap.perDayCents).toBeNull();
    expect(panelPlan(db, TODAY)).toBeNull();
  });

  it("encendido: gastado, queda, % y estado por tramos (OK / NEAR / OVER)", () => {
    putAppSettings(db, { spendCap: { on: true, cents: 100_000 } }, NOW);
    spend("2026-11-05", 50_000);
    expect(planOf(db, TODAY).cap).toMatchObject({
      spentCents: 50_000,
      leftCents: 50_000,
      pct: 50,
      state: "OK",
      daysLeft: 18,
      perDayCents: 2_777,
    });
    spend("2026-11-06", 41_000);
    expect(planOf(db, TODAY).cap).toMatchObject({ pct: 91, state: "NEAR" });
    spend("2026-11-07", 10_000);
    expect(planOf(db, TODAY).cap).toMatchObject({ pct: 101, state: "OVER", leftCents: 0 });
    expect(panelPlan(db, TODAY)).not.toBeNull();
  });

  it("con PAYDAY el gasto es el del periodo de nómina, no el del mes natural", () => {
    for (const d of ["2026-07-31", "2026-08-31", "2026-09-30", "2026-10-30"]) {
      movement(db, d, 200_000, "TRANSFERENCIA DE EMPRESA GAMMA SL NOMINA", {
        category: "nomina",
      });
    }
    spend("2026-10-31", 8_000); // dentro del periodo de nómina, fuera del mes natural
    spend("2026-11-05", 2_000);
    putAppSettings(db, { spendCap: { on: true, cents: 100_000 } }, NOW);
    expect(planOf(db, TODAY).cap.spentCents).toBe(2_000);
    putAppSettings(db, { monthStart: "PAYDAY" }, NOW);
    const { cap } = planOf(db, TODAY);
    expect(cap.spentCents).toBe(10_000);
    expect(cap.period).toMatchObject({ kind: "PAYDAY", from: "2026-10-30" });
  });

  it("sugerencia: la media de los 3 periodos anteriores a 50 €", () => {
    spend("2026-07-15", 1_000); // el libro empieza antes de los 3 periodos
    for (const [d, c] of [
      ["2026-08-10", 100_000],
      ["2026-09-10", 100_000],
      ["2026-10-10", 100_000],
    ] as const) {
      spend(d, c);
    }
    expect(planOf(db, TODAY).cap.suggestedCents).toBe(100_000);
  });

  it("sugerencia null con menos de 3 periodos completos desde el inicio del libro", () => {
    const fresh = openBillsDb();
    fresh.close();
    // Un libro que empieza en septiembre: solo hay 2 periodos completos antes de noviembre.
    const young = openBillsDb();
    young.prepare("UPDATE accounts SET opening_date = '2026-09-01'").run();
    movement(young, "2026-09-10", -100_000, "COMPRA SUPER", { category: "supermercado" });
    movement(young, "2026-10-10", -100_000, "COMPRA SUPER", { category: "supermercado" });
    expect(planOf(young, TODAY).cap.suggestedCents).toBeNull();
    young.close();
  });
});
