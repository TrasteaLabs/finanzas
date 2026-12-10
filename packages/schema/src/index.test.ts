import { describe, expect, it } from "vitest";
import {
  Account,
  Category,
  ImportBatch,
  JournalEntry,
  ParsedMovement,
  ReconcileDecision,
  Rule,
  Split,
  StagingEvent,
  TransferPair,
} from "./index";

describe("Account", () => {
  it("exige fecha de apertura y pone saldo de apertura 0 y EUR por defecto", () => {
    const a = Account.parse({ id: "acc", name: "BBVA", type: "ASSET", openingDate: "2026-01-01" });
    expect(a.openingBalanceCents).toBe(0);
    expect(a.currency).toBe("EUR");
    expect(a.archived).toBe(false);
    expect(Account.safeParse({ id: "acc", name: "BBVA", type: "ASSET" }).success).toBe(false);
  });

  it("rechaza saldos de apertura con decimales y fechas mal formadas", () => {
    const base = { id: "acc", name: "BBVA", type: "ASSET", openingDate: "2026-01-01" };
    expect(Account.safeParse({ ...base, openingBalanceCents: 10.5 }).success).toBe(false);
    expect(Account.safeParse({ ...base, openingDate: "01/01/2026" }).success).toBe(false);
  });

  it("valida el formato del IBAN si se da", () => {
    const base = { id: "acc", name: "BBVA", type: "ASSET", openingDate: "2026-01-01" };
    expect(Account.safeParse({ ...base, iban: "ES0099990001000000000001" }).success).toBe(true);
    expect(Account.safeParse({ ...base, iban: "es87 9999" }).success).toBe(false);
  });
});

describe("Split y JournalEntry", () => {
  it("acepta un importe extranjero informativo", () => {
    const s = Split.parse({
      accountId: "acc",
      amountCents: -1000,
      foreign: { amountMinor: -1100, currency: "USD" },
    });
    expect(s.foreign?.currency).toBe("USD");
    expect(Split.safeParse({ accountId: "acc", amountCents: 1.5 }).success).toBe(false);
  });

  it("exige al menos dos apuntes y guarda los eventos de origen", () => {
    const e = {
      id: "e1",
      type: "WITHDRAWAL",
      status: "POSTED",
      occurredAt: "2026-01-10T00:00:00Z",
      description: "MERCADONA",
      splits: [
        { accountId: "a", amountCents: -100 },
        { accountId: "b", amountCents: 100 },
      ],
    };
    expect(JournalEntry.parse(e).stagingEventIds).toEqual([]);
    expect(JournalEntry.safeParse({ ...e, splits: [e.splits[0]] }).success).toBe(false);
  });

  it("guarda de dónde sale la categoría y cuándo se revisó", () => {
    const e = {
      id: "e1",
      type: "WITHDRAWAL",
      status: "POSTED",
      occurredAt: "2026-01-10T00:00:00Z",
      description: "MERCADONA",
      categoryId: "supermercado",
      categorySource: "RULE",
      ruleId: "r1",
      reviewedAt: "2026-01-11T09:00:00Z",
      splits: [
        { accountId: "a", amountCents: -100 },
        { accountId: "b", amountCents: 100 },
      ],
    };
    expect(JournalEntry.parse(e).categorySource).toBe("RULE");
    expect(JournalEntry.safeParse({ ...e, categorySource: "IA" }).success).toBe(false);
    expect(JournalEntry.safeParse({ ...e, reviewedAt: "2026-01-11" }).success).toBe(false);
  });
});

describe("StagingEvent", () => {
  it("guarda los campos de un movimiento de extracto", () => {
    const ev = StagingEvent.parse({
      id: "st1",
      source: "FILE",
      accountId: "acc",
      fingerprint: "abc",
      rawText: "29/10/2026;30/10/2026;FONDO;-49,99;EUR",
      capturedAt: "2026-11-01T10:00:00Z",
      bookingDate: "2026-10-29",
      valueDate: "2026-10-30",
      description: "FONDO",
      amountCents: -4999,
      importBatchId: "imp1",
    });
    expect(ev.status).toBe("NEW");
    expect(StagingEvent.safeParse({ ...ev, status: "POSTED" }).success).toBe(true);
    expect(StagingEvent.safeParse({ ...ev, bookingDate: "29/10/2026" }).success).toBe(false);
    expect(StagingEvent.safeParse({ ...ev, confidence: 1.2 }).success).toBe(false);
  });
});

describe("Category", () => {
  it("tiene tipo gasto o ingreso, color y padre opcional", () => {
    const base = { id: "cat_super", name: "Supermercado", kind: "EXPENSE", color: "#2e7d32" };
    const c = Category.parse(base);
    expect(c.archived).toBe(false);
    expect(Category.safeParse({ ...base, kind: "ASSET" }).success).toBe(false);
    expect(Category.safeParse({ ...base, color: undefined }).success).toBe(false);
    expect(Category.safeParse({ ...base, color: "#2e7d3" }).success).toBe(false);
    expect(Category.safeParse({ ...base, color: "verde" }).success).toBe(false);
    expect(Category.safeParse({ ...base, color: "#ABCDEF" }).success).toBe(true);
  });
});

describe("Rule", () => {
  const base = {
    id: "r1",
    match: { field: "description", operator: "CONTAINS", value: "MERCADONA" },
    action: { categoryId: "cat_super" },
    origin: "CORRECTION",
    createdAt: "2026-11-01T10:00:00Z",
  };

  it("acepta una regla mínima con valores por defecto", () => {
    const r = Rule.parse(base);
    expect(r.priority).toBe(0);
    expect(r.enabled).toBe(true);
  });

  it("exige que la acción haga algo", () => {
    expect(Rule.safeParse({ ...base, action: {} }).success).toBe(false);
  });

  it("valida que una regex compile", () => {
    const regex = (value: string) => ({
      ...base,
      match: { ...base.match, operator: "REGEX", value },
    });
    expect(Rule.safeParse(regex("^MERCA(DONA)?")).success).toBe(true);
    expect(Rule.safeParse(regex("(")).success).toBe(false);
  });

  it("valida que el rango de importe esté ordenado", () => {
    const amount = (minCents: number, maxCents: number) => ({
      ...base,
      match: { ...base.match, amountCents: { minCents, maxCents } },
    });
    expect(Rule.safeParse(amount(-1000, 0)).success).toBe(true);
    expect(Rule.safeParse(amount(0, -1000)).success).toBe(false);
  });
});

describe("ImportBatch", () => {
  it("exige un sha256 en hexadecimal y contadores enteros", () => {
    const b = {
      id: "imp1",
      accountId: "acc",
      fileName: "movs.csv",
      fileSha256: "a".repeat(64),
      parserId: "csv-myinvestor",
      importedAt: "2026-11-01T10:00:00Z",
      movementCount: 10,
      newCount: 8,
      duplicateCount: 1,
      ignoredCount: 1,
    };
    expect(ImportBatch.parse(b).warnings).toEqual([]);
    expect(ImportBatch.safeParse({ ...b, fileSha256: "xyz" }).success).toBe(false);
    expect(ImportBatch.safeParse({ ...b, newCount: -1 }).success).toBe(false);
  });

  it("exige que los contadores cuadren con el total", () => {
    const b = {
      id: "imp1",
      accountId: "acc",
      fileName: "movs.csv",
      fileSha256: "a".repeat(64),
      parserId: "csv-myinvestor",
      importedAt: "2026-11-01T10:00:00Z",
      movementCount: 10,
      newCount: 8,
      duplicateCount: 1,
      ignoredCount: 0,
    };
    expect(ImportBatch.safeParse(b).success).toBe(false);
  });
});

describe("TransferPair y ReconcileDecision", () => {
  it("validan su forma", () => {
    expect(ReconcileDecision.options).toEqual(["MERGE", "REVIEW", "NONE"]);
    const p = {
      outgoingEntryId: "e1",
      incomingEntryId: "e2",
      fromAccountId: "a",
      toAccountId: "b",
      amountCents: 100,
      businessDaysApart: 1,
    };
    expect(TransferPair.safeParse(p).success).toBe(true);
    expect(TransferPair.safeParse({ ...p, amountCents: 0 }).success).toBe(false);
  });
});

describe("ParsedMovement", () => {
  it("acepta un movimiento mínimo y rechaza fechas inventadas o importes con decimales", () => {
    const m = ParsedMovement.parse({ date: "2026-01-31", amountCents: -1250, description: "" });
    expect(m.balanceAfterCents).toBeUndefined();
    expect(
      ParsedMovement.safeParse({ date: "2026-02-30", amountCents: 1, description: "x" }).success,
    ).toBe(false);
    expect(
      ParsedMovement.safeParse({ date: "2026-01-31", amountCents: 1.5, description: "x" }).success,
    ).toBe(false);
  });
});
