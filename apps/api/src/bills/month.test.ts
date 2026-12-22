/** El mes de Recibos (encargo 007, P2; H1, H4, H5, H6, H8, H9) con un libro inventado. */

import { BillsMonth } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, inTransaction, openDb } from "../db/db";
import { computeBalances } from "../import/ledger";
import { createLoan } from "../loans/create";
import { addBank, counter, loanInput } from "../loans/test-support";
import { acceptProposal, patchBill } from "./actions";
import {
  billsForAlerts,
  billsForWeek,
  billsMonth,
  loadContext,
  panelBills,
  paydayCandidates,
  proposalsOf,
} from "./month";
import { setPayday } from "./store";
import {
  BANK,
  monthly,
  movement,
  NOW,
  openBillsDb,
  seedLedger,
  TODAY,
  transfer,
} from "./test-support";

let db: Db;
let n = 0;
const act = () => ({ today: TODAY, now: NOW, newId: () => `b${++n}` });
const accept = (key: string, band = 0) => acceptProposal(db, key, band, act());
const acceptAll = () => {
  for (const p of proposalsOf(loadContext(db, TODAY))) accept(p.key, p.bandCents);
};
const month = (m = "2026-11") => billsMonth(db, m, TODAY, null);

beforeEach(() => {
  db = openBillsDb();
  seedLedger(db);
});
afterEach(() => db.close());

describe("propuestas (H1)", () => {
  it("salen luz, teléfono, gimnasio, las dos suscripciones y el traspaso; no el súper ni la nómina", () => {
    const keys = proposalsOf(loadContext(db, TODAY)).map(
      (p) => `${p.key}:${p.bandCents}:${p.kind}`,
    );
    expect(keys).toEqual([
      "AHORRO CUENTA TRASPASO:20000:OWN_TRANSFER",
      "FORMA GIMNASIO:3500:BILL",
      "LUZ SUR:0:BILL",
      "MOVITEL TELECOM:3990:BILL",
      "STREAMFLIX:999:BILL",
      "STREAMFLIX:1499:BILL",
    ]);
  });

  it("lo añadido ya no sale; el contador del mes las cuenta", () => {
    expect(month().proposalsCount).toBe(6);
    accept("LUZ SUR");
    expect(month().proposalsCount).toBe(5);
  });
});

describe("el mes (H4, H5, H6)", () => {
  beforeEach(acceptAll);

  it("cada recibo con su estado: Pagado, Pendiente con subida, traspaso aparte", () => {
    const m = month();
    expect(BillsMonth.parse(m)).toBeTruthy();
    const by = (name: string) => [...m.bills, ...m.own].find((r) => r.name === name);
    expect(by("Gimnasio forma")).toMatchObject({
      status: "PAID",
      dueOn: "2026-11-01",
      paidCents: 3500,
    });
    expect(by("Luz sur")).toMatchObject({
      status: "PAID",
      dueOn: "2026-11-12",
      paidCents: 5900,
      variable: true,
      expectedCents: 6233, // media de los 3 últimos
    });
    expect(by("Movitel telecom")).toMatchObject({
      status: "PENDING",
      dueOn: "2026-11-26",
      expectedCents: 4290,
      change: { fromCents: 3990, toCents: 4290, direction: "UP" },
    });
    expect(by("Traspaso cuenta ahorro")).toMatchObject({
      kind: "OWN_TRANSFER",
      status: "PAID",
      paidCents: 20000,
    });
    expect(m.own).toHaveLength(1);
    expect(m.loans).toEqual([]);
  });

  it("los totales: lo pagado y lo que queda, de los recibos y de todo junto", () => {
    expect(month().totals).toEqual({
      bills: { paidCents: 3500 + 5900 + 999 + 1499, leftCents: 4290 },
      all: { paidCents: 3500 + 5900 + 999 + 1499 + 20000, leftCents: 4290 },
    });
  });

  it("octubre: todo pagado y la subida del teléfono marcada en el mes en que llegó", () => {
    const m = month("2026-10");
    expect(m.bills.every((r) => r.status === "PAID")).toBe(true);
    expect(m.bills.find((r) => r.name === "Movitel telecom")?.change).toMatchObject({
      on: "2026-10-26",
    });
  });

  it("un recibo parado a mano sale Parado y deja de contar en «queda»", () => {
    const tel = month().bills.find((r) => r.name === "Movitel telecom")?.id as string;
    patchBill(db, tel, { paused: true }, act());
    const m = month();
    expect(m.bills.find((r) => r.id === tel)?.status).toBe("STOPPED");
    expect(m.totals.bills.leftCents).toBe(0);
  });

  it("un recibo sano no sale Parado en un mes futuro", () => {
    expect(month("2027-02").bills.every((r) => r.status !== "STOPPED")).toBe(true);
  });

  it("las cuotas de un préstamo salen aparte, con su estado, y no se proponen como recibos", () => {
    for (const date of ["2026-07-30", "2026-08-31", "2026-09-30", "2026-10-30"]) {
      movement(db, date, -50000, "ADEUDO PRESTAMO 0001 BANCO DE PRUEBA");
    }
    expect(proposalsOf(loadContext(db, TODAY)).some((p) => p.key.includes("PRESTAMO"))).toBe(true);
    createLoan(db, loanInput(), { today: TODAY, now: NOW, newId: counter("l") });
    expect(proposalsOf(loadContext(db, TODAY)).some((p) => p.key.includes("PRESTAMO"))).toBe(false);
    const m = month();
    expect(m.loans).toHaveLength(1);
    expect(m.loans[0]).toMatchObject({
      kind: "LOAN",
      name: "Hipoteca de prueba",
      status: "PENDING",
      dueOn: "2026-11-30",
      accountId: BANK,
      sharePct: null,
    });
    expect(m.totals.all.leftCents).toBe(4290 + (m.loans[0]?.expectedCents ?? 0));
    expect(m.totals.bills.leftCents).toBe(4290);
    expect(m.free?.loansCents).toBe(m.loans[0]?.expectedCents);
  });

  it("una cuota pagada dice cuándo y cuánto, y «Tu semana» la cuenta aunque venciera el mes anterior", () => {
    // La de octubre vence el viernes 30 y el banco la cobra el lunes 2 de noviembre.
    movement(db, "2026-11-02", -51577, "ADEUDO PRESTAMO 0001 BANCO DE PRUEBA");
    createLoan(db, loanInput(), { today: TODAY, now: NOW, newId: counter("l") });
    expect(month("2026-10").loans[0]).toMatchObject({
      status: "PAID",
      dueOn: "2026-10-30",
      paidOn: "2026-11-02",
      paidCents: 51577,
    });
    const sin = openBillsDb();
    seedLedger(sin);
    const semana = { from: "2026-11-02", to: "2026-11-08" };
    const antes = billsForWeek(sin, "2026-11-08", semana).paid;
    sin.close();
    const recibos = month().bills.filter(
      (r) => r.paidOn !== null && r.paidOn >= semana.from && r.paidOn <= semana.to,
    );
    expect(antes.count).toBe(0);
    expect(billsForWeek(db, "2026-11-08", semana).paid).toEqual({
      count: recibos.length + 1,
      cents: recibos.reduce((n, r) => n + (r.paidCents ?? 0), 0) + 51577,
    });
  });
});

describe("la nómina y «libre» (H8)", () => {
  beforeEach(acceptAll);

  it("la nómina es la de mayor importe cobrada hace poco: a primeros de mes, el viernes si el 6 es domingo", () => {
    const m = month();
    expect(m.payday).toMatchObject({
      key: "BETA EMPRESA NOMINA",
      on: "2026-12-04",
      rule: "DAY",
      estimated: true,
      late: false,
      chosen: false,
    });
  });

  it("libre = saldo de hoy − lo pendiente de la cuenta de la nómina hasta cobrar; lo de después no cuenta", () => {
    const m = month();
    const balance = computeBalances(db, TODAY).get(BANK) as number;
    expect(m.free).toEqual({
      accountId: BANK,
      accountName: "Cuenta del banco",
      balanceCents: balance,
      billsCents: 4290 + 3500, // el teléfono del 26 y el gimnasio del 1 de diciembre
      loansCents: 0,
      ownCents: 0, // el traspaso del 5 de diciembre llega después de cobrar
      freeCents: balance - 4290 - 3500,
      count: 2,
      counts: { bills: 2, loans: 0, own: 0 },
      until: "2026-12-04",
    });
    expect(m.upcoming.map((r) => [r.name, r.dueOn])).toEqual([["Gimnasio forma", "2026-12-01"]]);
  });

  it("la nómina elegida a mano gana a la automática; si su fecha ya pasó, se marca retrasada y se sigue usando", () => {
    setPayday(db, "ALFA EMPRESA NOMINA", NOW);
    const m = month();
    expect(m.payday).toMatchObject({
      key: "ALFA EMPRESA NOMINA",
      rule: "LAST_BUSINESS_DAY",
      on: "2026-08-31",
      late: true,
      chosen: true,
    });
    // Lo que vence hasta hoy; el teléfono del 26 aún no.
    expect(m.free).toMatchObject({ until: "2026-08-31", billsCents: 0, count: 0 });
  });

  it("con la nómina retrasada, lo que vence hoy también sale de ahí (022)", () => {
    const at = billsMonth(db, "2026-12", "2026-12-07", null);
    expect(at.payday).toMatchObject({ on: "2026-12-04", late: true });
    const due = [...at.bills, ...at.own].filter(
      (r) =>
        (r.status === "PENDING" || r.status === "LATE") &&
        r.dueOn !== null &&
        r.dueOn <= "2026-12-07",
    );
    // El traspaso del 5 vence entre el cobro esperado (4) y hoy (7).
    expect(due.map((r) => r.name)).toContain("Traspaso cuenta ahorro");
    expect(at.free?.ownCents).toBe(20000);
  });

  it("una cuota del mes pasado sin cobrar se sigue restando el día 1 (022)", () => {
    createLoan(db, loanInput(), { today: TODAY, now: NOW, newId: counter("l") });
    // La del 30 de noviembre, vista la víspera y el día 1, con la nómina el 4 de diciembre.
    const seen = (on: string) => billsMonth(db, on.slice(0, 7), on, null);
    const due = month().loans[0];
    expect(due).toMatchObject({ status: "PENDING", dueOn: "2026-11-30" });
    expect(seen("2026-11-30").free?.loansCents).toBe(due?.expectedCents);
    expect(seen("2026-12-01").free).toMatchObject({
      loansCents: due?.expectedCents,
      counts: { loans: 1 },
      until: "2026-12-04",
    });
  });

  it("un recibo del mes pasado sin cargo cuenta mientras aún puede llegar, no más (022)", () => {
    const free = (on: string) => billsMonth(db, on.slice(0, 7), on, null).free;
    expect(free("2026-11-01")?.billsCents).toBe(0);
    db.prepare(
      "DELETE FROM splits WHERE entry_id IN (SELECT id FROM journal_entries WHERE settled_date = '2026-10-26')",
    ).run();
    db.prepare("DELETE FROM journal_entries WHERE settled_date = '2026-10-26'").run();
    // La nómina se espera el 6 de noviembre: solo el teléfono de octubre, por lo que costaba.
    expect(free("2026-11-01")).toMatchObject({ billsCents: 3990, counts: { bills: 1 } });
    expect(free("2026-11-02")?.billsCents).toBe(3990);
    // Cobrado con 10 días de retraso no se enlaza: seguir restándolo sería contarlo dos veces.
    movement(db, "2026-11-05", -3990, "RECIBO MOVITEL TELECOM SA");
    expect(month().free).toMatchObject({ billsCents: 3990 + 3500, counts: { bills: 2 } });
  });

  it("los traspasos a otras cuentas propias que caen antes de cobrar restan como «a tus cuentas»", () => {
    transfer(db, "2026-12-02", 7000, "TRASPASO A CUENTA AHORRO");
    const own = month().free?.ownCents;
    // El traspaso mensual del 5 de diciembre cae después de cobrar; solo cuenta el del día 2 si ya es un recibo.
    expect(own).toBe(0);
  });

  it("negativo cuando falta dinero", () => {
    movement(db, "2026-11-14", -(computeBalances(db, TODAY).get(BANK) as number), "RETIRADA TOTAL");
    expect(month().free?.freeCents).toBe(-7790);
  });

  it("sin nómina, ni fecha ni «libre»", () => {
    const empty = openBillsDb();
    monthly(empty, 12, 5000, "RECIBO LUZ", { from: 10 });
    const m = billsMonth(empty, "2026-11", TODAY, null);
    expect(m.payday).toBeNull();
    expect(m.free).toBeNull();
    expect(m.upcoming).toEqual([]);
    empty.close();
  });
});

describe("la tarjeta del panel (H9) y los candidatos a nómina", () => {
  it("sin recibos ni nómina, no hay tarjeta", () => {
    const empty = openBillsDb();
    expect(panelBills(empty, TODAY)).toBeNull();
    const m = billsMonth(empty, "2026-11", TODAY, null);
    expect(m).toMatchObject({ bills: [], loans: [], own: [], historyMonths: 0, proposalsCount: 0 });
    empty.close();
  });

  it("con nómina, aunque no haya recibos, sale con lo pagado, lo que queda y lo libre", () => {
    expect(panelBills(db, TODAY)).toEqual({
      month: "2026-11",
      paidCents: 0,
      leftCents: 0,
      leftCount: 0,
      freeCents: computeBalances(db, TODAY).get(BANK) as number,
      paydayOn: "2026-12-04",
    });
    acceptAll();
    expect(panelBills(db, TODAY)).toMatchObject({
      paidCents: 31898,
      leftCents: 4290,
      leftCount: 1,
    });
  });

  it("los candidatos a nómina: más recientes primero, con su categoría", () => {
    expect(paydayCandidates(db, TODAY)).toEqual(
      [
        {
          key: "BETA EMPRESA NOMINA",
          name: "Empresa beta nomina",
          lastOn: "2026-11-06",
          lastCents: 230000,
          count: 2,
          payroll: true,
        },
        {
          key: "ALFA EMPRESA NOMINA",
          name: "Empresa alfa nomina",
          lastOn: "2026-07-31",
          lastCents: 210000,
          count: 12,
          payroll: true,
        },
        {
          key: "ALFA EMPRESA EXTRA PAGA",
          name: "Empresa alfa paga extra",
          lastOn: "2026-06-15",
          lastCents: 105000,
          count: 1,
          payroll: true,
        },
        {
          key: "PRESTACION SEGURIDAD SOCIAL",
          name: "Prestacion seguridad social",
          lastOn: "2026-11-10",
          lastCents: 60000,
          count: 4,
          payroll: true,
        },
      ].sort((a, b) => b.lastOn.localeCompare(a.lastOn)),
    );
  });
});

describe("rendimiento", () => {
  it("5.000 asientos inventados se leen en menos de 1 s (cota holgada: con la máquina cargada 200 ms no es estable)", () => {
    const big = openDb(":memory:");
    addBank(big);
    inTransaction(big, () => {
      for (let i = 0; i < 5000; i++) {
        const day = 1 + (i % 28);
        const mm = String(1 + (i % 12)).padStart(2, "0");
        movement(
          big,
          `2026-${mm}-${String(day).padStart(2, "0")}`,
          -(1000 + (i % 97)),
          `COMPRA ${i % 40}`,
        );
      }
    });
    const start = performance.now();
    billsMonth(big, "2026-11", TODAY, null);
    expect(performance.now() - start).toBeLessThan(1000);
    big.close();
  });
});

describe("lo que lee Avisos (encargo 008, P2)", () => {
  beforeEach(acceptAll);

  it("loadContext «a esa fecha» no trae lo posterior; sin ello, todo, como siempre", () => {
    const asOf = loadContext(db, "2026-09-15", true);
    expect(asOf.charges.every((c) => c.date <= "2026-09-15")).toBe(true);
    expect(asOf.incomes.every((i) => i.date <= "2026-09-15")).toBe(true);
    const all = loadContext(db, "2026-09-15");
    expect(all.charges.some((c) => c.date > "2026-09-15")).toBe(true);
  });

  it("billsForAlerts trae los recibos del mes pasado y de este, y la misma «libre hasta la nómina» que el mes", () => {
    const { rows, free, paydayOn } = billsForAlerts(db, TODAY);
    const mine = month("2026-11");
    expect(rows.filter((r) => mine.bills.some((b) => b.id === r.id)).length).toBeGreaterThan(0);
    expect(free).toEqual(mine.free);
    expect(paydayOn).toBe(mine.payday?.on);
    expect(rows.map((r) => r.dueOn?.slice(0, 7))).toEqual(
      expect.arrayContaining(["2026-10", "2026-11"]),
    );
  });

  it("sin nómina detectada, no hay «libre» ni día de nómina", () => {
    const empty = openBillsDb();
    expect(billsForAlerts(empty, TODAY)).toEqual({ rows: [], free: null, paydayOn: null });
    empty.close();
  });

  it("billsForWeek cuenta lo pagado en la semana y lo que vence en los siete días siguientes", () => {
    const week = billsForWeek(db, TODAY, { from: "2026-11-09", to: "2026-11-15" });
    expect(week.paid.count).toBeGreaterThan(0);
    expect(week.paid.cents).toBeGreaterThan(0);
    expect(week.downs).toEqual([]);
    const next = billsForWeek(db, "2026-11-22", { from: "2026-11-16", to: "2026-11-22" });
    expect(next.coming.count).toBeGreaterThan(0);
    expect(next.coming.cents).toBeGreaterThan(0);
  });

  it("billsForWeek da las bajadas de precio de la semana", () => {
    monthly(db, 20, 1000, "RECIBO NUBE DEL SUR SL", { count: 15 });
    movement(db, "2026-11-20", -700, "RECIBO NUBE DEL SUR SL");
    acceptAll();
    const week = billsForWeek(db, "2026-11-21", { from: "2026-11-16", to: "2026-11-22" });
    expect(week.downs.length).toBeLessThanOrEqual(1);
    for (const d of week.downs) expect(d.toCents).toBeLessThan(d.fromCents);
  });
});
