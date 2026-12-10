/**
 * H1 y H6 al importar (encargo 003, P2) con asientos inventados: la salida «inversión» de BBVA,
 * su entrada en MyInvestor y las compras del fondo. Todo en memoria.
 */
import { balances } from "@finanzas/ledger-engine";
import { Account, JournalEntry, TRANSFER_BRIDGE_ACCOUNT_ID } from "@finanzas/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { UNCATEGORIZED_EXPENSE_ID, UNCATEGORIZED_REVENUE_ID } from "../import/bank-movements";
import { loadAccounts, loadEntries, loadEntry, saveAccount, saveEntry } from "../import/ledger";
import { FUND } from "./config";
import {
  applyTransferRules,
  classifyFundPurchases,
  classifyInvestmentTransfers,
  hasWord,
  matchInferredLegs,
  SALE_EXPLANATION,
  transferRules,
  updateTransferRule,
} from "./movements";
import { ensureFundAccount } from "./setup";

const NOW = "2026-11-12T08:00:00.000Z";
const BBVA = "bbva-test";
let db: Db;
let n = 0;

beforeEach(() => {
  db = openDb(":memory:");
  n = 0;
  for (const [id, name, type, institution] of [
    [BBVA, "BBVA de prueba", "ASSET", "BBVA"],
    [FUND.cashAccountId, "MyInvestor cuenta", "ASSET", "MyInvestor"],
    [UNCATEGORIZED_EXPENSE_ID, "Sin categoría", "EXPENSE", undefined],
    [UNCATEGORIZED_REVENUE_ID, "Sin categoría ingresos", "REVENUE", undefined],
  ] as const) {
    if (loadAccounts(db).some((a) => a.id === id)) continue;
    saveAccount(
      db,
      Account.parse({
        id,
        name,
        type,
        openingDate: "2025-01-01",
        ...(institution ? { institution } : {}),
      }),
    );
  }
  ensureFundAccount(db);
});
afterEach(() => db.close());

/** Un movimiento de banco: `cents` con signo, a un día (YYYY-MM-DD). */
function add(accountId: string, date: string, description: string, cents: number, id?: string) {
  n++;
  const entry = JournalEntry.parse({
    id: id ?? `e${n}`,
    type: cents < 0 ? "WITHDRAWAL" : "DEPOSIT",
    status: "POSTED",
    occurredAt: `${date}T00:00:00Z`,
    settledDate: date,
    description,
    splits: [
      { accountId, amountCents: cents },
      {
        accountId: cents < 0 ? UNCATEGORIZED_EXPENSE_ID : UNCATEGORIZED_REVENUE_ID,
        amountCents: -cents,
      },
    ],
  });
  saveEntry(db, entry);
  return entry.id;
}

const ids = (...list: string[]) => new Set(list);
const balanceOf = (id: string) => balances(loadAccounts(db), loadEntries(db)).get(id);
const total = () =>
  [...balances(loadAccounts(db), loadEntries(db))]
    .filter(([id]) => [BBVA, FUND.cashAccountId, FUND.accountId].includes(id))
    .reduce((s, [, v]) => s + v, 0);
const inferredLegs = () =>
  db
    .prepare(
      "SELECT id, inferred_from_entry_id AS f FROM journal_entries WHERE inferred_from_entry_id IS NOT NULL",
    )
    .all() as unknown as Array<{ id: string; f: string }>;

describe("classifyInvestmentTransfers (H1)", () => {
  it("«inversión» con tilde: transferencia, pata inferida en MyInvestor y el total no cambia", () => {
    const before = total();
    const out = add(BBVA, "2026-11-03", "Transferencia inversión", -5000);
    expect(classifyInvestmentTransfers(db, { newEntryIds: ids(out), now: NOW })).toBe(1);
    const bank = loadEntry(db, out) as JournalEntry;
    expect(bank.type).toBe("TRANSFER");
    expect(bank.splits[1]?.accountId).toBe(TRANSFER_BRIDGE_ACCOUNT_ID);
    const [leg] = inferredLegs();
    expect(leg?.f).toBe(out);
    const inferred = loadEntry(db, leg?.id as string) as JournalEntry;
    expect(inferred).toMatchObject({ type: "TRANSFER", status: "POSTED" });
    expect(inferred.splits[0]).toEqual({ accountId: FUND.cashAccountId, amountCents: 5000 });
    expect(balanceOf(FUND.cashAccountId)).toBe(5000);
    expect(total()).toBe(before);
  });

  it("sin tilde y en mayúsculas, y con cualquier importe", () => {
    const a = add(BBVA, "2026-11-03", "INVERSION", -1234);
    const b = add(BBVA, "2026-11-04", "inversion mensual", -9999);
    expect(classifyInvestmentTransfers(db, { newEntryIds: ids(a, b), now: NOW })).toBe(2);
    expect(inferredLegs()).toHaveLength(2);
  });

  it("un concepto parecido que no es la palabra no casa", () => {
    const a = add(BBVA, "2026-11-03", "Inversiones varias", -5000);
    const b = add(BBVA, "2026-11-03", "Reinversion de intereses", -5000);
    expect(classifyInvestmentTransfers(db, { newEntryIds: ids(a, b), now: NOW })).toBe(0);
    expect((loadEntry(db, a) as JournalEntry).type).toBe("WITHDRAWAL");
    expect(inferredLegs()).toEqual([]);
  });

  it("una entrada «inversión» en BBVA (ingreso) no se toca", () => {
    const a = add(BBVA, "2026-11-03", "inversión", 5000);
    expect(classifyInvestmentTransfers(db, { newEntryIds: ids(a), now: NOW })).toBe(0);
    expect((loadEntry(db, a) as JournalEntry).type).toBe("DEPOSIT");
  });

  it("solo mira cuentas de BBVA y lo nuevo", () => {
    const mine = add(FUND.cashAccountId, "2026-11-03", "inversión", -5000);
    const old = add(BBVA, "2026-11-03", "inversión", -5000);
    expect(classifyInvestmentTransfers(db, { newEntryIds: ids(mine, "nope"), now: NOW })).toBe(0);
    expect(classifyInvestmentTransfers(db, { newEntryIds: ids(), now: NOW })).toBe(0);
    expect((loadEntry(db, old) as JournalEntry).type).toBe("WITHDRAWAL");
  });

  it("no toca una categoría puesta a mano ni lo anterior a la apertura de MyInvestor", () => {
    const early = add(BBVA, "2024-12-31", "inversión", -5000);
    expect(classifyInvestmentTransfers(db, { newEntryIds: ids(early), now: NOW })).toBe(0);
    const manual = add(BBVA, "2026-11-03", "inversión", -5000);
    db.prepare("UPDATE journal_entries SET category_source = 'MANUAL' WHERE id = ?").run(manual);
    expect(classifyInvestmentTransfers(db, { newEntryIds: ids(manual), now: NOW })).toBe(0);
  });

  it("sin la cuenta de MyInvestor no hace nada", () => {
    const empty = openDb(":memory:");
    expect(classifyInvestmentTransfers(empty, { newEntryIds: ids("x"), now: NOW })).toBe(0);
    empty.close();
  });

  it("si la entrada INVERSION de MyInvestor ya estaba importada, se emparejan sin inventar nada", () => {
    const real = add(FUND.cashAccountId, "2026-11-04", "INVERSIoN", 5000);
    const out = add(BBVA, "2026-11-03", "inversión", -5000);
    expect(classifyInvestmentTransfers(db, { newEntryIds: ids(out), now: NOW })).toBe(1);
    expect(inferredLegs()).toEqual([]);
    expect((loadEntry(db, real) as JournalEntry).type).toBe("TRANSFER");
    expect((loadEntry(db, out) as JournalEntry).type).toBe("TRANSFER");
  });

  it("una entrada de otro importe o muy lejana no se empareja: se crea la pata", () => {
    add(FUND.cashAccountId, "2026-11-04", "INVERSION", 4000);
    add(FUND.cashAccountId, "2026-12-30", "INVERSION", 5000);
    const out = add(BBVA, "2026-11-03", "inversión", -5000);
    classifyInvestmentTransfers(db, { newEntryIds: ids(out), now: NOW });
    expect(inferredLegs()).toHaveLength(1);
  });
});

describe("matchInferredLegs (H1)", () => {
  function withLeg(bankDate = "2026-11-03") {
    const out = add(BBVA, bankDate, "inversión", -5000);
    classifyInvestmentTransfers(db, { newEntryIds: ids(out), now: NOW });
    return (inferredLegs()[0] as { id: string }).id;
  }

  it("la entrada INVERSION del CSV se funde con la pata: no cuenta dos veces y la pata queda RECONCILED", () => {
    const leg = withLeg();
    const withoutCsv = balanceOf(FUND.cashAccountId);
    const csv = add(FUND.cashAccountId, "2026-11-04", "INVERSION", 5000, "csv1");
    db.prepare(
      `INSERT INTO staging_events (id, source, account_id, fingerprint, raw_text, captured_at, status, matched_entry_id)
       VALUES ('se1', 'FILE', ?, 'fp1', 'x', ?, 'POSTED', 'csv1')`,
    ).run(FUND.cashAccountId, NOW);
    db.prepare(
      "INSERT INTO entry_staging_events (entry_id, staging_event_id) VALUES ('csv1', 'se1')",
    ).run();

    expect(matchInferredLegs(db, { newEntryIds: ids(csv), now: NOW })).toEqual([csv]);
    expect(loadEntry(db, csv)).toBeUndefined();
    const merged = loadEntry(db, leg) as JournalEntry;
    expect(merged).toMatchObject({ status: "RECONCILED", settledDate: "2026-11-04" });
    expect(merged.stagingEventIds).toEqual(["se1"]);
    // Con el extracto sumado a la pata inferida la cuenta no sube dos veces.
    expect(balanceOf(FUND.cashAccountId)).toBe(withoutCsv);
    expect(
      db.prepare("SELECT status, matched_entry_id AS m FROM staging_events WHERE id = 'se1'").get(),
    ).toEqual({ status: "MATCHED", m: leg });
  });

  it("dentro de ±4 días hábiles sí; fuera, no (queda como ingreso a revisar)", () => {
    withLeg("2026-11-02"); // lunes
    const late = add(FUND.cashAccountId, "2026-11-12", "INVERSION", 5000);
    expect(matchInferredLegs(db, { newEntryIds: ids(late), now: NOW })).toEqual([]);
    expect(loadEntry(db, late)).toBeDefined();
    const ok = add(FUND.cashAccountId, "2026-11-06", "INVERSION", 5000);
    expect(matchInferredLegs(db, { newEntryIds: ids(ok), now: NOW })).toEqual([ok]);
  });

  it("sin salida en BBVA, la entrada se queda como ingreso (no se inventa transferencia)", () => {
    const csv = add(FUND.cashAccountId, "2026-11-04", "INVERSION", 5000);
    expect(matchInferredLegs(db, { newEntryIds: ids(csv), now: NOW })).toEqual([]);
    expect((loadEntry(db, csv) as JournalEntry).type).toBe("DEPOSIT");
  });

  it("otro importe, otro concepto o una cuenta que no es MyInvestor no casan", () => {
    withLeg();
    const a = add(FUND.cashAccountId, "2026-11-04", "INVERSION", 5001);
    const b = add(FUND.cashAccountId, "2026-11-04", "PROMOCION AMIGO", 5000);
    const c = add(BBVA, "2026-11-04", "INVERSION", 5000);
    const d = add(FUND.cashAccountId, "2026-11-04", "INVERSION", -5000);
    expect(matchInferredLegs(db, { newEntryIds: ids(a, b, c, d, "nope"), now: NOW })).toEqual([]);
  });

  it("cada pata se usa una sola vez y repetir no funde nada más", () => {
    withLeg();
    const one = add(FUND.cashAccountId, "2026-11-04", "INVERSION", 5000);
    const two = add(FUND.cashAccountId, "2026-11-05", "INVERSION", 5000);
    expect(matchInferredLegs(db, { newEntryIds: ids(one, two), now: NOW })).toEqual([one]);
    expect(matchInferredLegs(db, { newEntryIds: ids(), now: NOW })).toEqual([]);
    expect(loadEntry(db, two)).toBeDefined();
  });

  it("sin patas inferidas no hace nada", () => {
    expect(matchInferredLegs(db, { newEntryIds: ids("e1"), now: NOW })).toEqual([]);
  });
});

describe("classifyFundPurchases (H6)", () => {
  it("las dos variantes del concepto pasan a aportación al fondo; el saldo de la cuenta no cambia", () => {
    const a = add(FUND.cashAccountId, "2026-11-04", "FIDELITY MSCI WORLD INDEX P AC", -4999);
    const b = add(FUND.cashAccountId, "2025-06-12", "MSCI WORLD INDEX P ACC EUR @ 4", -10000);
    const before = balanceOf(FUND.cashAccountId);
    expect(classifyFundPurchases(db, { newEntryIds: ids(a, b), now: NOW })).toBe(2);
    for (const id of [a, b]) {
      const e = loadEntry(db, id) as JournalEntry;
      expect(e).toMatchObject({ type: "TRANSFER", status: "POSTED" });
      expect(e.categoryId).toBeUndefined();
      expect(e.splits[1]?.accountId).toBe(FUND.accountId);
    }
    expect(balanceOf(FUND.cashAccountId)).toBe(before);
    expect(balanceOf(FUND.accountId)).toBe(14999);
  });

  it("repetir no cambia nada y otros cargos de MyInvestor no se tocan", () => {
    const a = add(FUND.cashAccountId, "2026-11-04", "FIDELITY MSCI WORLD INDEX P AC", -4999);
    const other = add(FUND.cashAccountId, "2026-11-04", "PROMOCION AMIGO", -475);
    expect(classifyFundPurchases(db, { newEntryIds: ids(a, other), now: NOW })).toBe(1);
    expect(classifyFundPurchases(db, { newEntryIds: ids(a, other), now: NOW })).toBe(0);
    expect((loadEntry(db, other) as JournalEntry).type).toBe("WITHDRAWAL");
  });

  it("una venta o reembolso se queda en la cola con su frase y sin tocar el saldo", () => {
    const sale = add(FUND.cashAccountId, "2025-06-12", "MSCI WORLD INDEX P ACC EUR @ 4", 412530);
    const before = balanceOf(FUND.cashAccountId);
    expect(classifyFundPurchases(db, { newEntryIds: ids(sale), now: NOW })).toBe(0);
    const e = loadEntry(db, sale) as JournalEntry;
    expect(e).toMatchObject({ type: "DEPOSIT", status: "POSTED", explanation: SALE_EXPLANATION });
    expect(e.reviewedAt).toBeUndefined();
    expect(balanceOf(FUND.cashAccountId)).toBe(before);
    classifyFundPurchases(db, { newEntryIds: ids(sale), now: NOW });
    expect((loadEntry(db, sale) as JournalEntry).explanation).toBe(SALE_EXPLANATION);
  });

  it("de otra cuenta o inexistente: no se toca", () => {
    const other = add(BBVA, "2026-11-04", "FIDELITY MSCI WORLD INDEX P AC", -4999);
    expect(classifyFundPurchases(db, { newEntryIds: ids(other, "nope"), now: NOW })).toBe(0);
  });
});

describe("bases anteriores a la V10", () => {
  it("los tres pasos no hacen nada", () => {
    const old = openDb(":memory:");
    old.exec("PRAGMA user_version = 9");
    const input = { newEntryIds: ids("x"), now: NOW };
    expect(classifyInvestmentTransfers(old, input)).toBe(0);
    expect(matchInferredLegs(old, input)).toEqual([]);
    expect(classifyFundPurchases(old, input)).toBe(0);
    old.close();
  });
});

describe("matchInferredLegs con una pareja de notificación propuesta", () => {
  it("no rompe la importación: la pareja se retira con el asiento fundido", () => {
    const out = add(BBVA, "2026-11-03", "inversión", -5000);
    classifyInvestmentTransfers(db, { newEntryIds: ids(out), now: NOW });
    const csv = add(FUND.cashAccountId, "2026-11-04", "INVERSION", 5000, "csv2");
    const draft = add(FUND.cashAccountId, "2026-11-04", "aviso", 5000, "draft2");
    db.prepare("UPDATE journal_entries SET status = 'DRAFT' WHERE id = ?").run(draft);
    db.prepare(
      `INSERT INTO reconcile_candidates (id, draft_entry_id, bank_entry_id, account_id, amount_cents,
         days_apart, similarity, explanation, status, created_at)
       VALUES ('rc1', ?, ?, ?, 5000, 0, 0.5, 'x', 'PROPOSED', ?)`,
    ).run(draft, csv, FUND.cashAccountId, NOW);
    expect(matchInferredLegs(db, { newEntryIds: ids(csv), now: NOW })).toEqual([csv]);
    expect(db.prepare("SELECT 1 FROM reconcile_candidates WHERE id = 'rc1'").get()).toBeUndefined();
  });
});

describe("las reglas «concepto → cuenta» (encargo 006, P4): PIAS y MyInvestor con el mismo mecanismo", () => {
  const PIAS = "bbva-pias";
  beforeEach(() => {
    saveAccount(
      db,
      Account.parse({
        id: PIAS,
        name: "BBVA PIAS",
        type: "ASSET",
        openingDate: "2025-01-01",
        institution: "BBVA",
      }),
    );
    // La migración dejó la regla de los PIAS inactiva (la cuenta no existía): ahora existe.
    db.prepare("UPDATE transfer_rules SET active = 1 WHERE id = 'tr_pias'").run();
  });

  it("las dos reglas vienen sembradas: inversión → MyInvestor y cuotas sucesivas → PIAS", () => {
    expect(transferRules(db).map((r) => [r.pattern, r.toAccountId, r.active])).toEqual([
      ["inversion", FUND.cashAccountId, true],
      ["cuotas sucesivas", PIAS, true],
    ]);
  });

  it("«Cuotas sucesivas» sube los PIAS como transferencia, sin cola, y el total no cambia", () => {
    const before = [BBVA, PIAS].reduce((s, id) => s + (balanceOf(id) ?? 0), 0);
    const out = add(BBVA, "2026-11-05", "CUOTAS SUCESIVAS", -5000);
    expect(applyTransferRules(db, { newEntryIds: ids(out), now: NOW })).toBe(1);
    expect(loadEntry(db, out)).toMatchObject({ type: "TRANSFER", status: "POSTED" });
    expect(loadEntry(db, out)?.explanation).toMatch(/Transferencia a BBVA PIAS/);
    const [leg] = inferredLegs();
    expect(leg?.f).toBe(out);
    expect(loadEntry(db, leg?.id as string)?.splits[0]).toEqual({
      accountId: PIAS,
      amountCents: 5000,
    });
    expect(balanceOf(PIAS)).toBe(5000);
    expect([BBVA, PIAS].reduce((s, id) => s + (balanceOf(id) ?? 0), 0)).toBe(before);
  });

  it("con otro importe vale igual", () => {
    const out = add(BBVA, "2026-11-05", "Cuotas sucesivas", -7345);
    expect(applyTransferRules(db, { newEntryIds: ids(out), now: NOW })).toBe(1);
    expect(balanceOf(PIAS)).toBe(7345);
  });

  it("el extracto de los PIAS (su concepto es «APORT. PERIOD.») se funde con la pata inferida: 0 asientos nuevos", () => {
    const out = add(BBVA, "2026-11-05", "Cuotas sucesivas", -5000);
    applyTransferRules(db, { newEntryIds: ids(out), now: NOW });
    const leg = (inferredLegs()[0] as { id: string }).id;
    const csv = add(PIAS, "2026-11-06", "APORT. PERIOD.", 5000, "pias1");
    const entries = loadEntries(db).length;
    expect(matchInferredLegs(db, { newEntryIds: ids(csv), now: NOW })).toEqual([csv]);
    expect(loadEntries(db)).toHaveLength(entries - 1);
    expect(loadEntry(db, leg)).toMatchObject({
      status: "RECONCILED",
      description: "APORT. PERIOD.",
      settledDate: "2026-11-06",
    });
    expect(loadEntry(db, leg)?.explanation).toMatch(/confirmada por el extracto de BBVA PIAS/);
    expect(balanceOf(PIAS)).toBe(5000);
  });

  it("si el extracto de los PIAS llega antes, la salida de BBVA se empareja con él sin inventar nada", () => {
    add(PIAS, "2026-11-06", "APORT. PERIOD.", 5000, "pias1");
    const out = add(BBVA, "2026-11-05", "Cuotas sucesivas", -5000);
    expect(applyTransferRules(db, { newEntryIds: ids(out), now: NOW })).toBe(1);
    expect(inferredLegs()).toEqual([]);
    expect(loadEntry(db, "pias1")?.type).toBe("TRANSFER");
    expect(balanceOf(PIAS)).toBe(5000);
  });

  it("una entrada de MyInvestor sin la palabra no se funde con una pata de los PIAS, ni al revés", () => {
    const out = add(BBVA, "2026-11-05", "Cuotas sucesivas", -5000);
    applyTransferRules(db, { newEntryIds: ids(out), now: NOW });
    const interest = add(FUND.cashAccountId, "2026-11-05", "Intereses", 5000);
    expect(matchInferredLegs(db, { newEntryIds: ids(interest), now: NOW })).toEqual([]);
  });

  it("las dos reglas a la vez, cada una a su cuenta", () => {
    const a = add(BBVA, "2026-11-05", "Cuotas sucesivas", -5000);
    const b = add(BBVA, "2026-11-05", "Transferencia inversión", -2500);
    expect(applyTransferRules(db, { newEntryIds: ids(a, b), now: NOW })).toBe(2);
    expect(balanceOf(PIAS)).toBe(5000);
    expect(balanceOf(FUND.cashAccountId)).toBe(2500);
  });

  it("una regla inactiva no hace nada, y volver a activarla sí", () => {
    db.prepare("UPDATE transfer_rules SET active = 0 WHERE id = 'tr_pias'").run();
    const out = add(BBVA, "2026-11-05", "Cuotas sucesivas", -5000);
    expect(applyTransferRules(db, { newEntryIds: ids(out), now: NOW })).toBe(0);
    expect(loadEntry(db, out)?.type).toBe("WITHDRAWAL");
    updateTransferRule(db, "tr_pias", { active: true });
    expect(applyTransferRules(db, { newEntryIds: ids(out), now: NOW })).toBe(1);
  });

  it("el texto de la regla es una palabra o frase entera, sin tildes ni mayúsculas", () => {
    expect(hasWord("CUOTAS SUCESIVAS · Nov", "cuotas sucesivas")).toBe(true);
    expect(hasWord("Cuotas sucesivas", "Cuótas Sucesivas")).toBe(true);
    expect(hasWord("Reinversion", "inversion")).toBe(false);
    expect(hasWord("Cuotas sucesivas 2", "cuotas")).toBe(true);
    expect(hasWord("Cuotas", "cuotas sucesivas")).toBe(false);
  });

  it("antes de la apertura de la cuenta destino no se toca", () => {
    db.prepare("UPDATE accounts SET opening_date = '2026-12-01' WHERE id = ?").run(PIAS);
    const out = add(BBVA, "2026-11-05", "Cuotas sucesivas", -5000);
    expect(applyTransferRules(db, { newEntryIds: ids(out), now: NOW })).toBe(0);
  });

  it("la regla se puede cambiar: otro texto y activar o desactivar; una que no existe, nada", () => {
    expect(updateTransferRule(db, "tr_pias", { pattern: "  Aportación MENSUAL " })).toEqual({
      id: "tr_pias",
      pattern: "aportacion mensual",
      toAccountId: PIAS,
      active: true,
    });
    expect(updateTransferRule(db, "tr_pias", { active: false })?.active).toBe(false);
    expect(transferRules(db).find((r) => r.id === "tr_pias")).toMatchObject({
      pattern: "aportacion mensual",
      active: false,
    });
    expect(updateTransferRule(db, "nada", { active: true })).toBeUndefined();
  });

  it("en una base anterior a la V11 no hay reglas ni hace nada", () => {
    const old = openDb(":memory:");
    old.exec("PRAGMA user_version = 10");
    expect(transferRules(old)).toEqual([]);
    expect(applyTransferRules(old, { newEntryIds: ids("x"), now: NOW })).toBe(0);
    expect(matchInferredLegs(old, { newEntryIds: ids("x"), now: NOW })).toEqual([]);
    old.close();
  });
});
