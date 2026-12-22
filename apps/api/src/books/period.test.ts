/** El periodo por la API (encargo 010, P2; H7) con un libro inventado de nómina. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { movement, openBillsDb } from "../bills/test-support";
import type { Db } from "../db/db";
import { putAppSettings } from "../plan/settings";
import { periodFor, periodWithPrevious, previousPeriods } from "./period";

let db: Db;
const NOW = "2026-11-12T08:00:00.000Z";
const pay = (date: string, cents = 200_000) =>
  movement(db, date, cents, "TRANSFERENCIA DE EMPRESA GAMMA SL NOMINA", { category: "nomina" });
const payday = () => putAppSettings(db, { monthStart: "PAYDAY" }, NOW);

beforeEach(() => {
  db = openBillsDb();
});
afterEach(() => db.close());

describe("periodFor con DAY_1 (por defecto)", () => {
  it("es el mes natural, con o sin nómina", () => {
    pay("2026-10-30");
    expect(periodFor(db, "2026-11-12")).toEqual({
      month: "2026-11",
      from: "2026-11-01",
      to: "2026-11-30",
      kind: "CALENDAR",
      late: false,
      expectedOn: null,
      note: null,
    });
    expect(periodFor(db, "2026-11-12", "2026-02").to).toBe("2026-02-28");
  });

  it("los tres anteriores son los meses naturales", () => {
    const { previous } = periodWithPrevious(db, "2026-11-12");
    expect(previous.map((p) => p.month)).toEqual(["2026-08", "2026-09", "2026-10"]);
  });
});

describe("periodFor con PAYDAY (H7)", () => {
  beforeEach(() => {
    for (const d of ["2026-07-31", "2026-08-31", "2026-09-30", "2026-10-30"]) pay(d);
    payday();
  });

  it("nómina el último día hábil: el periodo de hoy va del 30 oct al 29 nov y se llama noviembre", () => {
    expect(periodFor(db, "2026-11-12")).toMatchObject({
      month: "2026-11",
      from: "2026-10-30",
      to: "2026-11-29",
      kind: "PAYDAY",
      late: false,
      note: null,
    });
  });

  it("el día de la nómina esperada, sin asentar aún, sigue en el periodo de nómina (no cae al mes natural)", () => {
    expect(periodFor(db, "2026-11-30")).toMatchObject({
      kind: "PAYDAY",
      from: "2026-10-30",
      to: "2026-11-30",
      note: null,
    });
  });

  it("un mes pedido se resuelve por el nombre del periodo y sus anteriores salen en orden", () => {
    expect(periodFor(db, "2026-11-12", "2026-10")).toMatchObject({
      from: "2026-09-30",
      to: "2026-10-29",
    });
    expect(
      previousPeriods(db, "2026-11-12", periodFor(db, "2026-11-12")).map((p) => p.from),
    ).toEqual(["2026-08-31", "2026-09-30", "2026-07-31"].sort());
  });

  it("al principio de la historia hay menos de 3 anteriores", () => {
    expect(previousPeriods(db, "2026-11-12", periodFor(db, "2026-11-12", "2026-08"))).toHaveLength(
      0,
    );
  });

  it("un mes anterior al primer cobro vuelve al mes natural, sin nota", () => {
    expect(periodFor(db, "2026-11-12", "2026-03")).toMatchObject({
      kind: "CALENDAR",
      from: "2026-03-01",
      note: null,
    });
  });

  it("nómina retrasada: sigue abierto hasta hoy, con late y la fecha esperada", () => {
    expect(periodFor(db, "2026-12-05")).toMatchObject({
      from: "2026-10-30",
      to: "2026-12-05",
      late: true,
      expectedOn: "2026-11-30",
    });
  });

  it("con la nómina retrasada, el mes que aún no ha empezado es el periodo abierto (022)", () => {
    const open = periodFor(db, "2026-12-05");
    expect(open.month).toBe("2026-11");
    expect(periodFor(db, "2026-12-05", "2026-12")).toEqual(open);
    expect(periodWithPrevious(db, "2026-12-05", "2026-12")).toEqual(
      periodWithPrevious(db, "2026-12-05"),
    );
  });

  it("un mes futuro empieza cuando acaba el periodo en curso (022)", () => {
    const mid = openBillsDb();
    for (const d of ["2026-09-15", "2026-10-15", "2026-11-16"]) {
      movement(mid, d, 200_000, "TRANSFERENCIA DE EMPRESA GAMMA SL NOMINA", { category: "nomina" });
    }
    putAppSettings(mid, { monthStart: "PAYDAY" }, NOW);
    const open = periodFor(mid, "2026-11-20");
    const next = periodFor(mid, "2026-11-20", open.month === "2026-12" ? "2027-01" : "2026-12");
    expect(open.to > "2026-12-01").toBe(true);
    expect(next.from > open.to).toBe(true);
    mid.close();
  });

  it("una paga extra a mitad de mes no corta", () => {
    movement(db, "2026-10-15", 90_000, "PAGA EXTRA GAMMA SL", { category: "nomina" });
    expect(periodFor(db, "2026-11-12").from).toBe("2026-10-30");
  });
});

describe("sin nómina (H7)", () => {
  it("con PAYDAY y sin cobros, el mes natural con NO_PAYDAY", () => {
    payday();
    expect(periodFor(db, "2026-11-12")).toMatchObject({
      kind: "CALENDAR",
      from: "2026-11-01",
      note: "NO_PAYDAY",
    });
    expect(periodWithPrevious(db, "2026-11-12").previous).toHaveLength(3);
  });
});
