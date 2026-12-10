/**
 * La aportación programada y las previstas (encargo 003, P3; H2 y H5) con reloj fijo y datos
 * inventados. Todo en memoria. Lo que se vigila: las previstas nunca entran en `journal_entries`.
 *
 * Calendario de 2026 que usan los tests: lunes 2 nov, jueves 5, viernes 6, lunes 9, jueves 12.
 */
import { Account, JournalEntry } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { saveAccount, saveEntry } from "../import/ledger";
import { FUND } from "./config";
import {
  addDays,
  confirmPlannedBuys,
  fundResponse,
  generatePlannedBuys,
  getRule,
  isoWeekday,
  pauseRule,
  putRule,
} from "./plan";
import { ensureFundAccount } from "./setup";

let db: Db;
let ids = 0;

beforeEach(() => {
  db = openDb(":memory:");
  ids = 0;
  saveAccount(
    db,
    Account.parse({
      id: FUND.cashAccountId,
      name: "MyInvestor cuenta",
      type: "ASSET",
      openingDate: "2025-01-01",
    }),
  );
  ensureFundAccount(db);
});
afterEach(() => db.close());

const ctx = (today: string) => ({
  today,
  now: `${today}T07:00:00.000Z`,
  newId: () => `rule_${++ids}`,
});
const rule = (amountCents: number, weekday: number) => ({ amountCents, weekday });
const planned = () =>
  db
    .prepare(
      "SELECT due_date AS dueDate, amount_cents AS amountCents, status, entry_id AS entryId FROM fund_planned_buys ORDER BY due_date",
    )
    .all() as unknown as Array<{
    dueDate: string;
    amountCents: number;
    status: string;
    entryId: string | null;
  }>;
const dueDates = () => planned().map((p) => p.dueDate);
const entryCount = () =>
  (db.prepare("SELECT COUNT(*) AS n FROM journal_entries").get() as { n: number }).n;
const ruleRows = () =>
  (db.prepare("SELECT COUNT(*) AS n FROM fund_contribution_rules").get() as { n: number }).n;

/** Una aportación real al fondo (la que deja el extracto): cuenta −X, fondo +X. */
function realBuy(id: string, date: string, cents: number): void {
  saveEntry(
    db,
    JournalEntry.parse({
      id,
      type: "TRANSFER",
      status: "POSTED",
      occurredAt: `${date}T00:00:00Z`,
      settledDate: date,
      description: "FIDELITY MSCI WORLD INDEX P AC",
      splits: [
        { accountId: FUND.cashAccountId, amountCents: -cents },
        { accountId: FUND.accountId, amountCents: cents },
      ],
    }),
  );
}

/** Un extracto importado de MyInvestor que cubre de `first` a `last`. */
function statement(first: string, last: string, id = "b1"): void {
  db.prepare(
    `INSERT INTO import_batches (id, account_id, file_name, file_sha256, parser_id, imported_at,
       movement_count, new_count, duplicate_count, ignored_count, first_date, last_date, warnings)
     VALUES (?, ?, 'mi.csv', ?, 'csv-myinvestor', '2026-11-12T08:00:00Z', 0, 0, 0, 0, ?, ?, '[]')`,
  ).run(id, FUND.cashAccountId, id, first, last);
}

describe("fechas", () => {
  it("día de la semana ISO y suma de días", () => {
    expect(isoWeekday("2026-11-02")).toBe(1);
    expect(isoWeekday("2026-11-08")).toBe(7);
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
  });
});

describe("regla de aportación (H2)", () => {
  it("sin regla no hay nada", () => {
    expect(getRule(db)).toBeNull();
    expect(generatePlannedBuys(db, "2026-11-12")).toBe(0);
  });

  it("sin el fondo dado de alta no se puede definir (ni leer)", () => {
    db.close();
    db = openDb(":memory:");
    expect(() => putRule(db, rule(5_000, 1), ctx("2026-11-02"))).toThrow(/no está dado de alta/);
    expect(() => fundResponse(db, "2026-11-02")).toThrow(/no está dado de alta/);
  });

  it("una semana entera: apunta el lunes de hoy y el siguiente cuando llega, sin repetir", () => {
    putRule(db, rule(5_000, 1), ctx("2026-11-02"));
    expect(getRule(db)).toMatchObject({
      amountCents: 5_000,
      weekday: 1,
      validFrom: "2026-11-02",
      paused: false,
    });
    expect(dueDates()).toEqual(["2026-11-02"]);
    expect(generatePlannedBuys(db, "2026-11-08")).toBe(0);
    expect(generatePlannedBuys(db, "2026-11-09")).toBe(1);
    expect(generatePlannedBuys(db, "2026-11-09")).toBe(0);
    expect(dueDates()).toEqual(["2026-11-02", "2026-11-09"]);
    expect(planned().every((p) => p.status === "PLANNED" && p.amountCents === 5_000)).toBe(true);
  });

  it("si el día de la regla aún no ha llegado, no apunta nada hasta que llegue", () => {
    putRule(db, rule(5_000, 1), ctx("2026-11-12"));
    expect(dueDates()).toEqual([]);
    generatePlannedBuys(db, "2026-11-16");
    expect(dueDates()).toEqual(["2026-11-16"]);
  });

  it("las previstas nunca se escriben en el libro", () => {
    const before = entryCount();
    putRule(db, rule(5_000, 1), ctx("2026-11-02"));
    generatePlannedBuys(db, "2026-12-28");
    expect(planned().length).toBeGreaterThan(5);
    expect(entryCount()).toBe(before);
    expect((db.prepare("SELECT COUNT(*) AS n FROM splits").get() as { n: number }).n).toBe(0);
  });

  it("cambio de día a mitad de semana: lo ya apuntado se queda y lo nuevo sigue la regla nueva", () => {
    putRule(db, rule(5_000, 1), ctx("2026-11-02"));
    putRule(db, rule(7_500, 5), ctx("2026-11-04")); // miércoles: lunes → viernes y 75 €
    expect(getRule(db)).toMatchObject({ amountCents: 7_500, weekday: 5, validFrom: "2026-11-05" });
    generatePlannedBuys(db, "2026-11-16");
    expect(planned().map((p) => [p.dueDate, p.amountCents])).toEqual([
      ["2026-11-02", 5_000],
      ["2026-11-06", 7_500],
      ["2026-11-13", 7_500],
    ]);
    expect(ruleRows()).toBe(2);
  });

  it("repetir la misma regla no cambia nada", () => {
    putRule(db, rule(5_000, 1), ctx("2026-11-02"));
    const first = getRule(db);
    putRule(db, rule(5_000, 1), ctx("2026-11-03"));
    expect(getRule(db)).toEqual(first);
    expect(ruleRows()).toBe(1);
  });

  it("pausa y vuelta: lo pausado no se apunta con retraso", () => {
    putRule(db, rule(5_000, 1), ctx("2026-11-02"));
    pauseRule(db, true, ctx("2026-11-04"));
    expect(getRule(db)?.paused).toBe(true);
    generatePlannedBuys(db, "2026-11-18");
    expect(dueDates()).toEqual(["2026-11-02"]);
    pauseRule(db, true, ctx("2026-11-05")); // repetir no cambia nada
    expect(ruleRows()).toBe(1);

    pauseRule(db, false, ctx("2026-11-19"));
    expect(getRule(db)).toMatchObject({
      paused: false,
      validFrom: "2026-11-20",
      amountCents: 5_000,
    });
    pauseRule(db, false, ctx("2026-11-19")); // ya activa
    expect(ruleRows()).toBe(2);
    generatePlannedBuys(db, "2026-11-30");
    expect(dueDates()).toEqual(["2026-11-02", "2026-11-23", "2026-11-30"]);
  });

  it("cambiar la regla estando pausada la deja activa desde mañana", () => {
    putRule(db, rule(5_000, 1), ctx("2026-11-02"));
    pauseRule(db, true, ctx("2026-11-03"));
    putRule(db, rule(6_000, 2), ctx("2026-11-10"));
    expect(getRule(db)).toMatchObject({
      paused: false,
      amountCents: 6_000,
      weekday: 2,
      validFrom: "2026-11-11",
    });
  });

  it("cambiar una regla que aún no ha empezado la corrige en su sitio", () => {
    putRule(db, rule(5_000, 1), ctx("2026-11-02"));
    pauseRule(db, true, ctx("2026-11-03"));
    pauseRule(db, false, ctx("2026-11-19")); // empieza mañana, el 20
    const rows = ruleRows();
    putRule(db, rule(9_000, 3), ctx("2026-11-19"));
    expect(ruleRows()).toBe(rows);
    expect(getRule(db)).toMatchObject({ amountCents: 9_000, weekday: 3, validFrom: "2026-11-20" });
  });

  it("pausar sin regla es un error claro", () => {
    expect(() => pauseRule(db, true, ctx("2026-11-02"))).toThrow(/ninguna aportación/);
  });

  it("antes de la versión 10 de la base no hace nada", () => {
    db.exec("PRAGMA user_version = 9");
    expect(generatePlannedBuys(db, "2026-11-12")).toBe(0);
    expect(confirmPlannedBuys(db, "2026-11-12T08:00:00Z")).toEqual({ confirmed: 0, missed: 0 });
  });

  it("GET /api/fund: posición, regla y previstas juntas", () => {
    putRule(db, rule(5_000, 1), ctx("2026-11-02"));
    const out = fundResponse(db, "2026-11-02");
    expect(out.rule?.amountCents).toBe(5_000);
    expect(out.planned).toEqual([
      {
        id: expect.any(String),
        dueDate: "2026-11-02",
        amountCents: 5_000,
        status: "PLANNED",
        unitsE6: null,
      },
    ]);
    expect(out.position).toMatchObject({ plannedCents: 5_000, valueCents: null, price: null });
  });
});

describe("conciliar con el extracto (H5)", () => {
  const NOW = "2026-11-12T08:00:00.000Z";
  beforeEach(() => {
    putRule(db, rule(5_000, 1), ctx("2026-11-02"));
    generatePlannedBuys(db, "2026-11-09");
  });

  it("la compra real del mismo día confirma la prevista y la enlaza a su asiento", () => {
    realBuy("r1", "2026-11-02", 5_000);
    expect(confirmPlannedBuys(db, NOW)).toEqual({ confirmed: 1, missed: 0 });
    expect(planned()[0]).toMatchObject({
      dueDate: "2026-11-02",
      status: "CONFIRMED",
      entryId: "r1",
    });
    expect(planned()[1]).toMatchObject({ dueDate: "2026-11-09", status: "PLANNED", entryId: null });
  });

  it("unos céntimos menos y un par de días hábiles de diferencia también casan; festivo incluido", () => {
    realBuy("r1", "2026-11-04", 4_950);
    expect(confirmPlannedBuys(db, NOW).confirmed).toBe(1);
    expect(planned()[0]?.status).toBe("CONFIRMED");
  });

  it("un importe que no encaja o una fecha lejana no confirman nada", () => {
    realBuy("r1", "2026-11-02", 4_900); // 100 céntimos menos
    realBuy("r2", "2026-11-06", 5_000); // 4 hábiles de la del 2, 1 de la del 9... sí casa con la del 9
    expect(confirmPlannedBuys(db, NOW)).toEqual({ confirmed: 1, missed: 0 });
    expect(planned().map((p) => p.status)).toEqual(["PLANNED", "CONFIRMED"]);
  });

  it("reimportar con previstas ya confirmadas: nada nuevo ni cambios", () => {
    realBuy("r1", "2026-11-02", 5_000);
    confirmPlannedBuys(db, NOW);
    const snapshot = planned();
    expect(confirmPlannedBuys(db, "2026-11-13T08:00:00.000Z")).toEqual({ confirmed: 0, missed: 0 });
    expect(planned()).toEqual(snapshot);
  });

  it("cada compra real confirma una sola prevista", () => {
    realBuy("r1", "2026-11-05", 5_000); // a 3 hábiles de la del 2 y a 2 de la del 9
    expect(confirmPlannedBuys(db, NOW).confirmed).toBe(1);
    expect(planned().map((p) => p.status)).toEqual(["PLANNED", "CONFIRMED"]);
  });

  it("MISSED solo cuando el extracto cubre su fecha", () => {
    // Sin extracto, o con uno que no llega a 3 hábiles de la fecha, o que empieza tarde: sigue prevista.
    expect(confirmPlannedBuys(db, NOW).missed).toBe(0);
    statement("2026-10-01", "2026-11-04");
    expect(confirmPlannedBuys(db, NOW).missed).toBe(0);
    db.prepare(
      "UPDATE import_batches SET first_date = '2026-11-10', last_date = '2026-11-30'",
    ).run();
    expect(confirmPlannedBuys(db, NOW).missed).toBe(0);
    expect(planned().every((p) => p.status === "PLANNED")).toBe(true);

    // Con un extracto que cubre el 2 hasta el 5 (3 hábiles), la del 2 se da por no hecha; la del 9, no.
    db.prepare(
      "UPDATE import_batches SET first_date = '2026-10-01', last_date = '2026-11-05'",
    ).run();
    expect(confirmPlannedBuys(db, NOW)).toEqual({ confirmed: 0, missed: 1 });
    expect(planned().map((p) => p.status)).toEqual(["MISSED", "PLANNED"]);
    // Y ya no cuenta: una segunda pasada no la toca.
    expect(confirmPlannedBuys(db, NOW)).toEqual({ confirmed: 0, missed: 0 });
  });

  it("una prevista con pareja no se da por perdida aunque el extracto la cubra", () => {
    realBuy("r1", "2026-11-03", 5_000);
    statement("2026-10-01", "2026-11-30");
    expect(confirmPlannedBuys(db, NOW)).toEqual({ confirmed: 1, missed: 1 });
    expect(planned().map((p) => p.status)).toEqual(["CONFIRMED", "MISSED"]);
  });

  it("con un hueco entre dos extractos no se da por perdida una prevista que ninguno cubre", () => {
    statement("2026-10-01", "2026-10-20", "b1");
    statement("2026-11-20", "2026-11-30", "b2");
    expect(confirmPlannedBuys(db, NOW).missed).toBe(0);
    expect(planned().every((p) => p.status === "PLANNED")).toBe(true);
  });

  it("una prevista dada por perdida se confirma si luego llega el extracto con su compra", () => {
    statement("2026-10-01", "2026-11-05");
    expect(confirmPlannedBuys(db, NOW).missed).toBe(1);
    realBuy("tarde", "2026-11-02", 5_000);
    expect(confirmPlannedBuys(db, NOW)).toEqual({ confirmed: 1, missed: 0 });
    expect(planned()[0]).toMatchObject({ status: "CONFIRMED", entryId: "tarde" });
  });

  it("una perdida ya archivada no se toca", () => {
    statement("2026-10-01", "2026-11-05");
    confirmPlannedBuys(db, NOW);
    db.prepare("UPDATE fund_planned_buys SET dismissed_at = ? WHERE status = 'MISSED'").run(NOW);
    realBuy("tarde", "2026-11-02", 5_000);
    expect(confirmPlannedBuys(db, NOW).confirmed).toBe(0);
  });

  it("no toca el libro: confirmar o perder previstas no crea ni cambia asientos", () => {
    realBuy("r1", "2026-11-03", 5_000);
    statement("2026-10-01", "2026-11-30");
    const before = entryCount();
    confirmPlannedBuys(db, NOW);
    expect(entryCount()).toBe(before);
  });
});
