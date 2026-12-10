/**
 * Emparejamiento banco-banco de la tubería común (4d): fichero (`FILE`) frente a Enable Banking
 * (`PSD2`), uno a uno por cuenta, día e importe, por saldo si los dos lo traen, en los dos órdenes.
 */
import { ParsedMovement } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRule } from "../books/rules";
import { type Db, inTransaction, openDb } from "../db/db";
import { putRule } from "../fund/plan";
import { ensureFundAccount } from "../fund/setup";
import { createLoan } from "../loans/create";
import { loanDebtCents } from "../loans/ledger";
import { openReviewItems } from "../loans/store";
import { counter, loanInput } from "../loans/test-support";
import { FIXTURES } from "../server/test-support";
import {
  applyBankMovements,
  type BankSource,
  finishBankMovements,
  planBankMovements,
} from "./bank-movements";
import { ensureAccount, ensureUncategorized } from "./importer";
import { loadEntries, loadEntry } from "./ledger";
import { loadManifest } from "./manifest";

const manifest = loadManifest(`${FIXTURES}manifest.json`);
const personal = manifest.accounts.find((a) => a.id === "bbva-personal");
if (!personal) throw new Error("falta bbva-personal en el manifiesto");
const NOW = "2026-11-05T09:00:00.000Z";
const DAY = "2026-11-05";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
});
afterEach(() => db.close());

const m = (
  cents: number,
  options: { balance?: number; ref?: string; text?: string; date?: string } = {},
) =>
  ParsedMovement.parse({
    date: options.date ?? DAY,
    amountCents: cents,
    description: options.text ?? "Cafe",
    ...(options.balance === undefined ? {} : { balanceAfterCents: options.balance }),
    ...(options.ref === undefined ? {} : { externalId: options.ref }),
  });

function post(source: BankSource, movements: ParsedMovement[]) {
  return inTransaction(db, () => {
    ensureUncategorized(db);
    const account = ensureAccount(db, personal as NonNullable<typeof personal>);
    const plan = planBankMovements(db, account, source, movements);
    const newIds = applyBankMovements(db, plan, { now: NOW });
    return { plan, newIds };
  });
}

const bankEntries = () => loadEntries(db).filter((e) => e.splits[0]?.accountId === "bbva-personal");

describe("dos movimientos iguales el mismo día en las dos fuentes → 2 asientos", () => {
  for (const withBalance of [true, false]) {
    const file = [
      m(-150, withBalance ? { balance: 1000, text: "CAFE BAR" } : { text: "CAFE BAR" }),
      m(-150, withBalance ? { balance: 850, text: "CAFE BAR" } : { text: "CAFE BAR" }),
    ];
    const psd2 = [
      m(-150, withBalance ? { balance: 1000, ref: "A1" } : { ref: "A1" }),
      m(-150, withBalance ? { balance: 850, ref: "A2" } : { ref: "A2" }),
    ];
    const label = withBalance ? "con saldo" : "sin saldo";

    it(`fichero y luego banco (${label})`, () => {
      expect(post("FILE", file).newIds).toHaveLength(2);
      const { plan, newIds } = post("PSD2", psd2);
      expect(newIds).toEqual([]);
      expect(plan.matched).toHaveLength(2);
      expect(new Set(plan.matched.map((p) => p.entryId)).size).toBe(2);
      expect(bankEntries()).toHaveLength(2);
    });

    it(`banco y luego fichero (${label})`, () => {
      expect(post("PSD2", psd2).newIds).toHaveLength(2);
      const { plan, newIds } = post("FILE", file);
      expect(newIds).toEqual([]);
      expect(plan.matched).toHaveLength(2);
      expect(bankEntries()).toHaveLength(2);
      // Cada asiento tiene un evento de cada fuente.
      for (const entry of bankEntries()) expect(entry.stagingEventIds).toHaveLength(2);
    });
  }

  it("uno en el fichero y dos en el banco: 1 emparejado y 1 nuevo", () => {
    post("FILE", [m(-150)]);
    const { plan, newIds } = post("PSD2", [m(-150, { ref: "A1" }), m(-150, { ref: "A2" })]);
    expect(plan.matched).toHaveLength(1);
    expect(newIds).toHaveLength(1);
    expect(bankEntries()).toHaveLength(2);
  });

  it("con saldo en los dos, empareja por saldo y no por orden", () => {
    const { newIds } = post("FILE", [m(-150, { balance: 1000 }), m(-150, { balance: 850 })]);
    const [, second] = newIds;
    const { plan } = post("PSD2", [m(-150, { balance: 850, ref: "B" })]);
    expect(plan.matched.map((p) => p.entryId)).toEqual([second]);
  });

  it("un asiento que ya tiene evento de esta fuente no se vuelve a usar", () => {
    post("PSD2", [m(-150, { ref: "A1" })]);
    post("FILE", [m(-150), m(-150)]);
    expect(bankEntries()).toHaveLength(2);
    // Llega el segundo por el banco con otra referencia: va con el asiento que solo era del fichero.
    const { plan, newIds } = post("PSD2", [m(-150, { ref: "A1" }), m(-150, { ref: "A2" })]);
    expect(plan.duplicateCount).toBe(1);
    expect(newIds).toEqual([]);
    expect(plan.matched).toHaveLength(1);
    const entry = loadEntry(db, plan.matched[0]?.entryId as string);
    expect(entry?.stagingEventIds).toHaveLength(2);
  });

  it("otro día u otro importe no se emparejan", () => {
    post("FILE", [m(-150)]);
    const { plan } = post("PSD2", [
      m(-150, { ref: "D", date: "2026-11-04" }),
      m(-151, { ref: "I" }),
    ]);
    expect(plan.matched).toEqual([]);
    expect(plan.toInsert).toHaveLength(2);
  });

  it("los borradores (notificaciones) no son asientos del banco", () => {
    post("FILE", [m(-150)]);
    db.prepare("UPDATE journal_entries SET status = 'DRAFT'").run();
    expect(post("PSD2", [m(-150, { ref: "A1" })]).plan.matched).toEqual([]);
  });

  it("sin external_id, el banco deduplica por contenido", () => {
    expect(post("PSD2", [m(-150)]).newIds).toHaveLength(1);
    const { plan } = post("PSD2", [m(-150)]);
    expect(plan.duplicateCount).toBe(1);
  });

  it("la misma referencia repetida en una respuesta cuenta una vez", () => {
    const { plan } = post("PSD2", [m(-150, { ref: "R" }), m(-150, { ref: "R" })]);
    expect(plan.toInsert).toHaveLength(1);
    expect(plan.duplicateCount).toBe(1);
  });
});

describe("finishBankMovements: el fondo de MyInvestor va antes de las reglas (encargo 003)", () => {
  it("una regla que casaría con «inversión» y con el fondo no categoriza lo que ya es aportación", () => {
    const investor = manifest.accounts.find((a) => a.id === "myinvestor-cuenta");
    if (!investor) throw new Error("falta myinvestor-cuenta en el manifiesto");
    const ids = new Set<string>();
    inTransaction(db, () => {
      ensureUncategorized(db);
      const bbva = ensureAccount(db, personal as NonNullable<typeof personal>);
      const mi = ensureAccount(db, investor);
      for (const [account, text, cents, date] of [
        [bbva, "Transferencia inversión", -5000, "2026-11-03"],
        [mi, "FIDELITY MSCI WORLD INDEX P AC", -4999, "2026-11-04"],
      ] as const) {
        const plan = planBankMovements(db, account, "FILE", [
          ParsedMovement.parse({ date, amountCents: cents, description: text }),
        ]);
        for (const id of applyBankMovements(db, plan, { now: NOW })) ids.add(id);
      }
      for (const [id, value] of [
        ["r1", "inversion"],
        ["r2", "msci"],
      ] as const) {
        createRule(
          db,
          {
            match: { field: "description", operator: "CONTAINS", value },
            action: { categoryId: "compras" },
          },
          { id, now: NOW },
        );
      }
    });
    const result = inTransaction(db, () =>
      finishBankMovements(db, {
        accountIds: new Set(["bbva-personal", "myinvestor-cuenta"]),
        newEntryIds: ids,
        now: NOW,
      }),
    );
    expect(result.categorizedCount).toBe(0);
    const entries = loadEntries(db);
    const fundBuy = entries.find((e) => e.description.startsWith("FIDELITY"));
    expect(fundBuy).toMatchObject({ type: "TRANSFER" });
    expect(fundBuy?.categoryId).toBeUndefined();
    expect(entries.filter((e) => e.type === "TRANSFER")).toHaveLength(3);
    expect(entries.every((e) => e.categoryId === undefined)).toBe(true);
  });
});

describe("finishBankMovements: el extracto confirma la aportación prevista (encargo 003, P3)", () => {
  it("la compra del fondo se clasifica primero y después confirma la prevista de su semana", () => {
    const investor = manifest.accounts.find((a) => a.id === "myinvestor-cuenta");
    if (!investor) throw new Error("falta myinvestor-cuenta en el manifiesto");
    const ids = new Set<string>();
    inTransaction(db, () => {
      ensureUncategorized(db);
      const mi = ensureAccount(db, investor);
      ensureFundAccount(db);
      // Miércoles 4 de noviembre de 2026: la regla apunta la compra de hoy.
      putRule(
        db,
        { amountCents: 5000, weekday: 3 },
        { today: "2026-11-04", now: NOW, newId: () => "rule1" },
      );
      const plan = planBankMovements(db, mi, "FILE", [
        ParsedMovement.parse({
          date: "2026-11-04",
          amountCents: -4999,
          description: "FIDELITY MSCI WORLD INDEX P AC",
        }),
      ]);
      for (const id of applyBankMovements(db, plan, { now: NOW })) ids.add(id);
    });
    const planned = () =>
      db.prepare("SELECT status, entry_id AS entryId FROM fund_planned_buys").all();
    expect(planned()).toEqual([{ status: "PLANNED", entryId: null }]);
    inTransaction(db, () =>
      finishBankMovements(db, {
        accountIds: new Set(["myinvestor-cuenta"]),
        newEntryIds: ids,
        now: NOW,
      }),
    );
    const buy = loadEntries(db).find((e) => e.description.startsWith("FIDELITY"));
    expect(buy).toMatchObject({ type: "TRANSFER" });
    expect(planned()).toEqual([{ status: "CONFIRMED", entryId: buy?.id }]);
  });
});

describe("finishBankMovements: los préstamos van antes de las reglas (encargo 006, P3)", () => {
  it("una regla que casaría con el concepto no categoriza la cuota; la deuda baja y las cuotas sin llegar salen en la cola", () => {
    const ids = new Set<string>();
    inTransaction(db, () => {
      ensureUncategorized(db);
      const bbva = ensureAccount(db, personal as NonNullable<typeof personal>);
      createLoan(
        db,
        loanInput({
          payAccountId: "bbva-personal",
          statedPending: { on: "2025-12-10", cents: 1_200_000 },
        }),
        { today: DAY, now: NOW, newId: counter("c") },
      );
      const plan = planBankMovements(db, bbva, "FILE", [
        ParsedMovement.parse({
          date: "2026-01-30",
          amountCents: -51_577,
          description: "PRESTAMO 0001 CUOTA",
        }),
      ]);
      for (const id of applyBankMovements(db, plan, { now: NOW })) ids.add(id);
      createRule(
        db,
        {
          match: { field: "description", operator: "CONTAINS", value: "prestamo" },
          action: { categoryId: "compras" },
        },
        { id: "r1", now: NOW },
      );
    });
    const result = inTransaction(db, () =>
      finishBankMovements(db, {
        accountIds: new Set(["bbva-personal"]),
        newEntryIds: ids,
        now: NOW,
      }),
    );
    expect(result.categorizedCount).toBe(0);
    const cuota = loadEntries(db).find((e) => e.description === "PRESTAMO 0001 CUOTA");
    expect(cuota?.categoryId).toBe("prestamo-hipoteca-de-prueba");
    expect(cuota?.splits).toHaveLength(3);
    expect(loanDebtCents(db, "loan-hipoteca-de-prueba")).toBe(1_200_000 - 46_547);
    // Las cuotas 2 a 9 ya vencieron hace 5 días hábiles o más y no han llegado (la 10, del 30 oct, aún no): un aviso de cada una.
    const missed = openReviewItems(db).filter((i) => i.kind === "MISSED");
    expect(missed).toHaveLength(8);
  });
});
