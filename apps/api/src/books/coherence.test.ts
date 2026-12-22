/**
 * Encargo 020, bloque 1: el tipo de categoría por camino, el ingreso con categoría de gasto, la
 * categoría heredada al atar, fuera del análisis y el orden de las cuentas. Datos inventados.
 */
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, migrate, openDb } from "../db/db";
import { MIGRATIONS } from "../db/migrations";
import { computeBalances, loadAccounts, saveAccount, saveAccountOrder } from "../import/ledger";
import { addBank, addMovement, BANK } from "../loans/test-support";
import { monthDetail } from "../panel/month-detail";
import { dailySpending, dashboard } from "./dashboard";
import {
  getEntryDetail,
  getEntrySummary,
  listEntries,
  selectEntryRows,
  UNCATEGORIZED_SQL,
} from "./entries";
import {
  markTransfer,
  recategorizeRule,
  setExcluded,
  transferCandidates,
  unmarkTransfer,
} from "./entry-edit";
import { proposeCategory } from "./proposals";
import { createReimbursement, deleteReimbursement } from "./reimbursements";
import { acceptBatch, correctEntry } from "./review";
import { applyRules, createRule } from "./rules";
import { confirmTransfer } from "./transfers";

let db: Db;
let n = 0;
const NOW = "2026-12-02T09:00:00.000Z";
const id = () => `c_${++n}`;
const correct = (entryId: string, categoryId: string) =>
  correctEntry(db, entryId, categoryId, {
    applyToGroup: false,
    createRule: false,
    now: NOW,
    newRuleId: id,
  });
const link = (income: string, expense: string, cents?: number) =>
  createReimbursement(
    db,
    { incomeEntryId: income, expenseEntryId: expense, ...(cents ? { cents } : {}) },
    { id: id(), now: NOW },
  );
const cat = (month: string, categoryId: string) =>
  dashboard(db, month).categories.find((c) => c.categoryId === categoryId)?.totalCents ?? 0;
const queue = () => selectEntryRows(db, UNCATEGORIZED_SQL).map((r) => r.id);

beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
  // Un aparcamiento de 2,30 y, el mismo día, la devolución de 0,80 del mismo aparcamiento (inventados).
  addMovement(db, {
    id: "parking",
    date: "2026-12-04",
    cents: -230,
    description: "APARCAMIENTO INVENTADO",
    manualCategory: "transporte",
  });
  addMovement(db, {
    id: "devolucion",
    date: "2026-12-04",
    cents: 80,
    description: "APARCAMIENTO INVENTADO DEVOL",
  });
  addMovement(db, {
    id: "nomina",
    date: "2026-12-01",
    cents: 200_000,
    description: "NOMINA INVENTADA",
    manualCategory: "nomina",
  });
  addMovement(db, { id: "recarga", date: "2026-12-07", cents: -18_000, description: "RECARGA" });
});
afterEach(() => db.close());

describe("tipo de categoría por camino (un gasto, solo de gasto; un ingreso, cualquiera)", () => {
  it("corrección a mano", () => {
    expect(() => correct("parking", "nomina")).toThrow(/categoría de ingreso/);
    expect(correct("devolucion", "transporte").entry.categoryId).toBe("transporte");
    expect(correct("devolucion", "otros-ingresos").entry.categoryId).toBe("otros-ingresos");
  });

  it("aceptar en lote (como la limpieza de Revisión)", () => {
    expect(() =>
      acceptBatch(
        db,
        { items: [{ entryId: "recarga", categoryId: "nomina" }] },
        { now: NOW, newRuleId: id },
      ),
    ).toThrow(/categoría de ingreso/);
  });

  it("propuesta del asistente", () => {
    const reason = "Parece un aparcamiento.";
    expect(() =>
      proposeCategory(db, { entryId: "recarga", categoryId: "nomina", reason }, ctx()),
    ).toThrow(/categoría de ingreso/);
    expect(
      proposeCategory(db, { entryId: "devolucion", categoryId: "transporte", reason }, ctx())
        .categoryId,
    ).toBe("transporte");
  });

  it("una regla con categoría de ingreso no toca un gasto; una de gasto sí toca un ingreso", () => {
    createRule(
      db,
      {
        match: { field: "description", operator: "CONTAINS", value: "RECARGA" },
        action: { categoryId: "otros-ingresos" },
      },
      ctx(),
    );
    const rule = createRule(
      db,
      {
        match: { field: "description", operator: "CONTAINS", value: "DEVOL" },
        action: { categoryId: "transporte" },
      },
      ctx(),
    );
    applyRules(db, [rule]);
    expect(getEntrySummary(db, "recarga").categoryId).toBeNull();
    expect(getEntrySummary(db, "devolucion").categoryId).toBe("transporte");
  });

  it("pasar una regla a una de ingreso suelta sus gastos, que conservan su categoría", () => {
    const rule = createRule(
      db,
      {
        match: { field: "description", operator: "CONTAINS", value: "RECARGA" },
        action: { categoryId: "compras" },
      },
      ctx(),
    );
    applyRules(db, [rule]);
    expect(getEntrySummary(db, "recarga").ruleId).toBe(rule.id);
    expect(recategorizeRule(db, rule.id, "otros-ingresos")).toBe(0);
    const after = getEntrySummary(db, "recarga");
    expect(after.categoryId).toBe("compras");
    expect(after.ruleId).toBeNull();
  });
});

const ctx = () => ({ id: id(), now: NOW });

describe("un ingreso con categoría de gasto resta del gasto, y atado no cuenta dos veces", () => {
  it("sin atar: resta en su categoría y en el total de gasto; no suma como ingreso", () => {
    const before = dashboard(db, "2026-12").totals;
    correct("devolucion", "transporte");
    expect(cat("2026-12", "transporte")).toBe(150);
    const after = dashboard(db, "2026-12").totals;
    expect(after.expenseCents).toBe(before.expenseCents - 80);
    expect(after.incomeCents).toBe(before.incomeCents - 80);
  });

  it("atado (el ejemplo del aparcamiento): misma categoría y gasto neto 1,50", () => {
    link("devolucion", "parking");
    expect(getEntrySummary(db, "devolucion")).toMatchObject({
      categoryId: "transporte",
      categoryFromEntryId: "parking",
    });
    expect(cat("2026-12", "transporte")).toBe(150);
    // Aunque el ingreso tenga además su propia categoría de gasto, no se descuenta dos veces.
    deleteReimbursement(db, linkId("devolucion"));
    correct("devolucion", "transporte");
    link("devolucion", "parking");
    expect(cat("2026-12", "transporte")).toBe(150);
    expect(dashboard(db, "2026-12").totals.incomeCents).toBe(200_000);
  });
});

const linkId = (income: string) =>
  (
    db.prepare("SELECT id FROM reimbursements WHERE income_entry_id = ?").get(income) as {
      id: string;
    }
  ).id;

describe("la categoría heredada al atar", () => {
  it("sigue al gasto si cambia y, al desatar, vuelve a la suya", () => {
    correct("devolucion", "otros-ingresos");
    link("devolucion", "parking");
    expect(getEntrySummary(db, "devolucion").categoryId).toBe("transporte");
    correct("parking", "ocio-viajes");
    expect(getEntrySummary(db, "devolucion").categoryId).toBe("ocio-viajes");
    expect(listEntries(db, { categoryId: "ocio-viajes" }).entries.map((e) => e.id)).toEqual([
      "parking",
      "devolucion",
    ]);
    deleteReimbursement(db, linkId("devolucion"));
    const back = getEntrySummary(db, "devolucion");
    expect(back.categoryId).toBe("otros-ingresos");
    expect(back.categoryFromEntryId).toBeUndefined();
  });

  it("sin categoría propia: atado sale de la cola; desatado vuelve a ella", () => {
    expect(queue()).toContain("devolucion");
    link("devolucion", "parking");
    expect(queue()).not.toContain("devolucion");
    deleteReimbursement(db, linkId("devolucion"));
    expect(queue()).toContain("devolucion");
    expect(getEntrySummary(db, "devolucion").categoryId).toBeNull();
  });

  it("atado no se le cambia la categoría a mano: se cambia la del gasto o se desata", () => {
    link("devolucion", "parking");
    expect(() => correct("devolucion", "otros-ingresos")).toThrow(/atado/);
  });

  it("si el gasto no tiene categoría, se ve la suya hasta que el gasto la tenga", () => {
    addMovement(db, { id: "cena", date: "2026-11-30", cents: -3000, description: "CENA" });
    addMovement(db, { id: "bizum", date: "2026-12-02", cents: 1000, description: "BIZUM" });
    link("bizum", "cena");
    expect(getEntrySummary(db, "bizum").categoryId).toBeNull();
    correct("cena", "restaurantes");
    expect(getEntrySummary(db, "bizum").categoryId).toBe("restaurantes");
  });

  it("atado solo en parte: lo que sobra es un ingreso de verdad, con su categoría y se le cambia", () => {
    addMovement(db, { id: "cena", date: "2026-11-30", cents: -2000, description: "CENA" });
    addMovement(db, { id: "bizum", date: "2026-12-02", cents: 5000, description: "BIZUM" });
    correct("cena", "restaurantes");
    link("bizum", "cena");
    expect(getEntrySummary(db, "bizum").categoryFromEntryId).toBeUndefined();
    correct("bizum", "otros-ingresos");
    expect(getEntrySummary(db, "bizum").categoryId).toBe("otros-ingresos");
  });

  it("una regla no categoriza un ingreso atado: al desatarlo vuelve a la cola como estaba", () => {
    link("devolucion", "parking");
    const rule = createRule(
      db,
      {
        match: { field: "description", operator: "CONTAINS", value: "APARCAMIENTO" },
        action: { categoryId: "ocio-viajes" },
      },
      ctx(),
    );
    applyRules(db, [rule]);
    deleteReimbursement(db, linkId("devolucion"));
    expect(getEntrySummary(db, "devolucion").categoryId).toBeNull();
    expect(queue()).toContain("devolucion");
  });

  it("el detalle del mes no enseña como fila de 0,00 un ingreso atado entero", () => {
    correct("devolucion", "ocio-viajes");
    link("devolucion", "parking");
    const ids = monthDetail(db, "2026-12-10", "2026-12").categories.flatMap((c) =>
      c.entries.map((e) => e.id),
    );
    expect(ids).toContain("parking");
    expect(ids).not.toContain("devolucion");
  });

  it("el asistente no propone sobre un ingreso atado ni sobre uno fuera del análisis", () => {
    const reason = "prueba";
    link("devolucion", "parking");
    expect(() =>
      proposeCategory(db, { entryId: "devolucion", categoryId: "transporte", reason }, ctx()),
    ).toThrow(/atado/);
    setExcluded(db, "recarga", true, NOW);
    expect(() =>
      proposeCategory(db, { entryId: "recarga", categoryId: "compras", reason }, ctx()),
    ).toThrow(/fuera del análisis/);
  });
});

describe("Movimientos filtrados cuadran con el mes (022)", () => {
  const month = { from: "2026-12-01", to: "2026-12-31" };
  const listed = (categoryId: string) =>
    -listEntries(db, { ...month, categoryId }).entries.reduce((n, e) => n + e.amountCents, 0);
  const inMonth = (categoryId: string | null) =>
    monthDetail(db, "2026-12-10", "2026-12").categories.find((c) => c.categoryId === categoryId)
      ?.totalCents;

  it("un grupo trae lo suyo y lo de sus categorías de detalle, con las devoluciones", () => {
    const spend = (entryId: string, cents: number, manualCategory: string) =>
      addMovement(db, {
        id: entryId,
        date: "2026-12-06",
        cents,
        description: entryId,
        manualCategory,
      });
    spend("super", -4300, "supermercado");
    spend("bar", -1250, "restaurantes");
    spend("suelto", -600, "comida");
    correct("devolucion", "restaurantes");
    expect(inMonth("comida")).toBe(4300 + 1250 + 600 - 80);
    expect(listed("comida")).toBe(inMonth("comida"));
    // Una de detalle sigue trayendo solo lo suyo.
    expect(listed("supermercado")).toBe(4300);
  });

  it("«Sin categoría» no trae traspasos, ni confirmados ni propuestos", () => {
    addMovement(db, { id: "raro", date: "2026-12-08", cents: -700, description: "RARO" });
    addMovement(db, { id: "sale", date: "2026-12-08", cents: -900, description: "A OTRA CUENTA" });
    addMovement(db, { id: "llega", date: "2026-12-08", cents: 900, description: "DE OTRA CUENTA" });
    markTransfer(db, "recarga", NOW);
    db.prepare(
      `INSERT INTO transfer_candidates (id, outgoing_entry_id, incoming_entry_id, from_account_id,
         to_account_id, amount_cents, business_days_apart, status, created_at)
       VALUES ('tc_x', 'sale', 'llega', ?, ?, 900, 0, 'PROPOSED', ?)`,
    ).run(BANK, BANK, NOW);
    link("devolucion", "parking");
    expect(listEntries(db, { ...month, categoryId: "none" }).entries.map((e) => e.id)).toEqual([
      "raro",
    ]);
    expect(listed("none")).toBe(inMonth(null));
  });
});

describe("fuera del análisis", () => {
  const exclude = (entryId: string, on = true) => setExcluded(db, entryId, on, NOW);

  it("sale de ingresos, gastos, cola y avisos; sigue en los saldos; se puede volver a meter", () => {
    const totals = dashboard(db, "2026-12").totals;
    const balance = computeBalances(db).get(BANK);
    expect(queue()).toContain("recarga");
    expect(dailySpending(db, "2026-12-01", "2026-12-31")).toHaveLength(1); // solo el aparcamiento
    correct("recarga", "compras");
    expect(dailySpending(db, "2026-12-01", "2026-12-31")).toHaveLength(2);

    expect(exclude("recarga").excludedFromAnalysis).toBe(true);
    expect(dashboard(db, "2026-12").totals).toEqual({
      ...totals,
      expenseCents: totals.expenseCents - 18_000,
    });
    expect(computeBalances(db).get(BANK)).toBe(balance);
    expect(dailySpending(db, "2026-12-01", "2026-12-31")).toHaveLength(1);
    expect(listEntries(db, { excluded: "1" }).entries.map((e) => e.id)).toEqual(["recarga"]);

    expect(exclude("recarga", false).excludedFromAnalysis).toBeUndefined();
    expect(dashboard(db, "2026-12").totals).toEqual(totals);
  });

  it("uno sin categoría sale de la cola y vuelve al meterlo", () => {
    exclude("recarga");
    expect(queue()).not.toContain("recarga");
    exclude("recarga", false);
    expect(queue()).toContain("recarga");
  });

  it("no se excluye uno atado, y uno excluido no se ata", () => {
    link("devolucion", "parking");
    expect(() => exclude("devolucion")).toThrow(/atado/);
    expect(() => exclude("parking")).toThrow(/atado/);
    exclude("recarga");
    addMovement(db, { id: "b2", date: "2026-12-04", cents: 500, description: "BIZUM" });
    expect(() => link("b2", "recarga")).toThrow(/fuera del análisis/);
  });

  it("el detalle del mes no lo cuenta, pero lo trae aparte para verlo y volver a meterlo", () => {
    correct("recarga", "compras");
    const before = monthDetail(db, "2026-12-10", "2026-12");
    expect(before.excluded).toEqual([]);
    exclude("recarga");
    const after = monthDetail(db, "2026-12-10", "2026-12");
    expect(after.totalCents).toBe(before.totalCents - 18_000);
    expect(after.categories.flatMap((c) => c.entries).map((e) => e.id)).not.toContain("recarga");
    expect(after.excluded).toEqual([
      {
        id: "recarga",
        date: "2026-12-07",
        description: "RECARGA",
        accountId: BANK,
        amountCents: -18_000,
      },
    ]);
  });

  it("su propuesta de la IA caduca: si vuelve a contar, la IA puede clasificarlo otra vez", () => {
    db.prepare(
      `INSERT INTO category_proposals (id, entry_id, merchant_key, source, status, category_id,
         confidence, explanation, searches_json, provider, model, created_at, resolved_at)
       VALUES ('p1', 'recarga', 'RECARGA', 'AI', 'PENDING', 'compras', 0.5, 'x', '[]', 'p', 'm', ?, NULL)`,
    ).run(NOW);
    exclude("recarga");
    exclude("recarga", false);
    expect(
      db.prepare("SELECT status, superseded_at FROM category_proposals WHERE id = 'p1'").get(),
    ).toEqual({ status: "REJECTED", superseded_at: NOW });
  });

  it("dos veces seguidas, o volver a meter uno que ya cuenta: avisa", () => {
    exclude("recarga");
    expect(() => exclude("recarga")).toThrow(/Ya está fuera/);
    expect(() => exclude("parking", false)).toThrow(/Ya cuenta/);
  });
});

describe("orden de las cuentas", () => {
  const account = (accountId: string) =>
    saveAccount(db, {
      id: accountId,
      name: accountId,
      type: "ASSET",
      currency: "EUR",
      openingBalanceCents: 0,
      openingDate: "2025-01-01",
      archived: false,
    });
  const own = () =>
    loadAccounts(db)
      .map((a) => a.id)
      .filter((a) => ["a-comun", "b-ahorro", BANK].includes(a));

  it("una base anterior conserva el orden de hoy (por id) y una cuenta nueva va al final", () => {
    const raw = new DatabaseSync(":memory:");
    migrate(
      raw,
      MIGRATIONS.filter((m) => m.version <= 22),
    );
    for (const a of ["zeta", "alfa", "media"]) {
      raw.exec(
        `INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date) VALUES ('${a}', '${a}', 'ASSET', 'EUR', 0, '2025-01-01')`,
      );
    }
    migrate(raw, MIGRATIONS);
    expect(
      raw
        .prepare(
          "SELECT id, position FROM accounts WHERE id IN ('alfa', 'media', 'zeta') ORDER BY position",
        )
        .all() as unknown[],
    ).toEqual([
      { id: "alfa", position: expect.any(Number) },
      { id: "media", position: expect.any(Number) },
      { id: "zeta", position: expect.any(Number) },
    ]);
    raw.exec(
      "INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date) VALUES ('aaa', 'Nueva', 'ASSET', 'EUR', 0, '2025-01-01')",
    );
    const mine = new Set(["alfa", "media", "zeta", "aaa"]);
    expect(
      loadAccounts(raw)
        .map((a) => a.id)
        .filter((a) => mine.has(a)),
    ).toEqual(["alfa", "media", "zeta", "aaa"]);
    raw.close();
  });

  it("se guarda el orden entero; las que no se nombran van detrás con el suyo", () => {
    account("b-ahorro");
    account("a-comun");
    expect(own()).toEqual(["a-comun", "b-ahorro", BANK]);
    saveAccountOrder(db, [BANK, "b-ahorro"]);
    expect(own()).toEqual([BANK, "b-ahorro", "a-comun"]);
  });
});

describe("atar como traspaso, con su pareja (bloque 2)", () => {
  beforeEach(() => {
    saveAccount(db, {
      id: "ahorro",
      name: "Ahorro",
      type: "ASSET",
      currency: "EUR",
      openingBalanceCents: 0,
      openingDate: "2025-01-01",
      archived: false,
    });
    addMovement(db, {
      id: "entra",
      date: "2026-12-05",
      cents: 18_000,
      description: "TRASPASO RECIBIDO",
      account: "ahorro",
    });
    addMovement(db, {
      id: "lejos",
      date: "2026-12-20",
      cents: 18_000,
      description: "OTRO",
      account: "ahorro",
    });
  });

  it("ofrece la otra pata (otra cuenta, mismo importe al revés, una semana) y marca las dos", () => {
    expect(transferCandidates(db, "recarga").map((e) => e.id)).toEqual(["entra"]);
    const before = dashboard(db, "2026-12").totals;
    markTransfer(db, "recarga", NOW, "entra");
    expect(getEntrySummary(db, "recarga").type).toBe("TRANSFER");
    expect(getEntrySummary(db, "entra").type).toBe("TRANSFER");
    expect(dashboard(db, "2026-12").totals).toEqual({
      expenseCents: before.expenseCents - 18_000,
      incomeCents: before.incomeCents - 18_000,
    });
    expect(getEntryDetail(db, "recarga").transferPair?.other.id).toBe("entra");
    // Ya emparejada, no se ofrece a otro.
    expect(transferCandidates(db, "lejos")).toEqual([]);
  });

  it("desmarcar una pata deshace las dos, vuelven a la cola y el par no se vuelve a proponer", () => {
    markTransfer(db, "recarga", NOW, "entra");
    unmarkTransfer(db, "entra", NOW);
    expect(getEntrySummary(db, "recarga").type).toBe("WITHDRAWAL");
    expect(getEntrySummary(db, "entra").type).toBe("DEPOSIT");
    expect(queue()).toEqual(expect.arrayContaining(["recarga", "entra"]));
    expect(
      db
        .prepare("SELECT status FROM transfer_candidates WHERE outgoing_entry_id = 'recarga'")
        .get(),
    ).toEqual({ status: "REJECTED" });
    // Y se puede volver a marcar (el par rechazado no estorba).
    expect(markTransfer(db, "recarga", NOW, "entra").type).toBe("TRANSFER");
  });

  it("la otra pata tiene que cuadrar", () => {
    expect(() => markTransfer(db, "recarga", NOW, "devolucion")).toThrow(/mismo importe/);
    expect(() => markTransfer(db, "recarga", NOW, "recarga")).toThrow(/otro movimiento/);
  });

  it("solo una pata sigue valiendo cuando la otra cuenta no está en el libro", () => {
    expect(markTransfer(db, "recarga", NOW).type).toBe("TRANSFER");
    expect(getEntryDetail(db, "recarga").transferPair).toBeUndefined();
    expect(unmarkTransfer(db, "recarga", NOW).type).toBe("WITHDRAWAL");
  });

  it("en una propuesta pendiente: la hoja la trae para decidirla; confirmada, se deshace igual", () => {
    db.prepare(
      `INSERT INTO transfer_candidates (id, outgoing_entry_id, incoming_entry_id, from_account_id,
         to_account_id, amount_cents, business_days_apart, status, created_at)
       VALUES ('tc_recarga', 'recarga', 'entra', ?, 'ahorro', 18000, 2, 'PROPOSED', ?)`,
    ).run(BANK, NOW);
    expect(getEntryDetail(db, "entra").pendingTransfer).toMatchObject({
      id: "tc_recarga",
      other: { id: "recarga", accountId: BANK },
    });
    expect(() => exclude2("entra")).toThrow(/traspaso propuesto/);
    confirmTransfer(db, "tc_recarga", NOW);
    expect(getEntryDetail(db, "entra").pendingTransfer).toBeUndefined();
    unmarkTransfer(db, "recarga", NOW);
    expect(getEntrySummary(db, "entra").type).toBe("DEPOSIT");
  });
});

const exclude2 = (entryId: string) => setExcluded(db, entryId, true, NOW);
