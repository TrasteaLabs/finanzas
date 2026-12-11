/**
 * Orden de las cuentas (encargo 020): el resumen de cuentas sale en el orden guardado
 * (`position`), no por id; las del manifiesto aún sin importar, detrás.
 */
import { Account } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { saveAccount, saveAccountOrder } from "../import/ledger";
import type { Manifest } from "../import/manifest";
import { TODAY } from "../loans/test-support";
import { accountSummaries } from "./accounts";

let db: Db;
const add = (id: string) =>
  saveAccount(
    db,
    Account.parse({
      id,
      name: `Cuenta ${id}`,
      type: "ASSET",
      openingBalanceCents: 1_000,
      openingDate: "2025-01-01",
    }),
  );

beforeEach(() => {
  db = openDb(":memory:");
  for (const id of ["a", "b", "c"]) add(id);
});
afterEach(() => db.close());

describe("orden de las cuentas", () => {
  it("sale en el orden guardado, no por id", () => {
    saveAccountOrder(db, ["c", "a", "b"]);
    expect(accountSummaries(db, undefined, TODAY).map((a) => a.id)).toEqual(["c", "a", "b"]);
  });

  it("las del manifiesto sin importar van detrás, por id", () => {
    saveAccountOrder(db, ["b", "a", "c"]);
    const pending = (id: string) => ({
      id,
      name: id,
      type: "ASSET",
      openingBalanceCents: 0,
      openingDate: "2025-01-01",
    });
    // Solo se leen estos campos de las cuentas sin importar; el resto del manifiesto no hace falta.
    const manifest = { accounts: [pending("z"), pending("y")] } as unknown as Manifest;
    const ids = accountSummaries(db, manifest, TODAY).map((a) => a.id);
    expect(ids).toEqual(["b", "a", "c", "y", "z"]);
  });
});
