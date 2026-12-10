import { DEFAULT_APP_SETTINGS } from "@finanzas/schema";
import { describe, expect, it } from "vitest";
import { openBillsDb, SAVINGS } from "../bills/test-support";
import { BooksError } from "../books/errors";
import { openDb } from "../db/db";
import { getAppSettings, putAppSettings } from "./settings";

describe("ajustes de la app (010)", () => {
  it("sin fila, los de por defecto: el mes empieza el día 1", () => {
    const db = openDb(":memory:");
    expect(getAppSettings(db)).toEqual(DEFAULT_APP_SETTINGS);
    db.close();
  });

  it("guarda lo que se pide y deja lo demás", () => {
    const db = openDb(":memory:");
    const a = putAppSettings(db, { monthStart: "PAYDAY" }, "2026-11-12T10:00:00.000Z");
    expect(a).toEqual({ ...DEFAULT_APP_SETTINGS, monthStart: "PAYDAY" });
    const b = putAppSettings(
      db,
      { spendCap: { on: true, cents: 150_000 } },
      "2026-11-12T11:00:00.000Z",
    );
    expect(b.monthStart).toBe("PAYDAY");
    expect(b.spendCap).toEqual({ on: true, cents: 150_000 });
    expect(getAppSettings(db)).toEqual(b);
    db.close();
  });

  it("una fila que ya no valida se trata como sin fila", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO app_settings (id, json, updated_at) VALUES (1, '{\"monthStart\":\"OTRO\"}', 'ahora')",
    ).run();
    expect(getAppSettings(db)).toEqual(DEFAULT_APP_SETTINGS);
    db.close();
  });
});

describe("validaciones de la cuenta común y del techo (010, P3)", () => {
  const NOW = "2026-11-12T10:00:00.000Z";

  it("la cuenta común tiene que ser una cuenta propia de tipo ASSET", () => {
    const db = openBillsDb();
    expect(putAppSettings(db, { sharedAccountId: SAVINGS }, NOW).sharedAccountId).toBe(SAVINGS);
    expect(() => putAppSettings(db, { sharedAccountId: "no-existe" }, NOW)).toThrow(BooksError);
    db.close();
  });

  it("el techo encendido tiene que ser mayor que 0; apagado puede quedar sin importe", () => {
    const db = openBillsDb();
    expect(() => putAppSettings(db, { spendCap: { on: true, cents: 0 } }, NOW)).toThrow(
      "El techo de gasto tiene que ser mayor que 0.",
    );
    expect(() => putAppSettings(db, { spendCap: { on: true, cents: null } }, NOW)).toThrow(
      BooksError,
    );
    expect(putAppSettings(db, { spendCap: { on: false, cents: null } }, NOW).spendCap.on).toBe(
      false,
    );
    expect(putAppSettings(db, { spendCap: { on: true, cents: 90_000 } }, NOW).spendCap.cents).toBe(
      90_000,
    );
    db.close();
  });
});
