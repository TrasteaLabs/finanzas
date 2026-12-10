/** Fusión de categorías y paso de las de hoy a las 13 (encargo 014, bloque 1). Datos inventados. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, openDb } from "../db/db";
import { DEFAULT_CATEGORIES } from "../db/migrations";
import { createLoan } from "../loans/create";
import { addBank, addMovement, ctx, loanInput } from "../loans/test-support";
import { findCategory, mergeCategoryInto } from "./categories";
import { simplifyCategories } from "./simplify-categories";

let db: Db;
beforeEach(() => {
  db = openDb(":memory:");
  addBank(db);
});
afterEach(() => db.close());

function addCategory(id: string, name: string, parentId: string | null = null, kind = "EXPENSE") {
  db.prepare(
    "INSERT INTO categories (id, name, kind, parent_id, color, position) VALUES (?, ?, ?, ?, '#123456', 99)",
  ).run(id, name, kind, parentId);
}

let n = 0;
function addRule(categoryId: string): string {
  const id = `regla_${++n}`;
  db.prepare(
    "INSERT INTO rules (id, match_json, action_json, origin, created_at) VALUES (?, ?, ?, 'CORRECTION', '2026-10-01T00:00:00.000Z')",
  ).run(
    id,
    JSON.stringify({ field: "description", operator: "CONTAINS", value: id }),
    JSON.stringify({ categoryId }),
  );
  return id;
}

function addProposals(entryId: string, categoryId: string): void {
  db.prepare(
    "INSERT INTO category_proposals (id, entry_id, merchant_key, source, status, category_id, created_at) VALUES (?, ?, 'X', 'AI', 'PENDING', ?, '2026-10-01')",
  ).run(`cp_${entryId}`, entryId, categoryId);
  db.prepare(
    "INSERT INTO rule_proposals (id, match_json, category_id, reason, status, created_at) VALUES (?, '{}', ?, 'r', 'PENDING', '2026-10-01')",
  ).run(`rp_${entryId}`, categoryId);
}

function addBill(id: string, categoryId: string): void {
  db.prepare(
    "INSERT INTO bills (id, name, kind, account_id, period, anchor_on, amount_cents, origin, created_at, category_id) VALUES (?, 'Recibo', 'BILL', 'banco', 'MONTHLY', '2026-10-05', 1000, 'MANUAL', '2026-10-01', ?)",
  ).run(id, categoryId);
}

const value = (sql: string, ...params: string[]) =>
  Object.values(db.prepare(sql).get(...params) as Record<string, unknown>)[0];

/** Movimiento, regla, propuestas y recibo apuntando a la categoría. */
function useEverywhere(categoryId: string, tag: string): string {
  addMovement(db, {
    id: `e_${tag}`,
    date: "2026-10-10",
    cents: -1000,
    description: `COMERCIO ${tag}`,
    manualCategory: categoryId,
  });
  addProposals(`e_${tag}`, categoryId);
  addBill(`b_${tag}`, categoryId);
  return addRule(categoryId);
}

describe("fusionar una categoría en otra", () => {
  it("mueve asientos, reglas, propuestas y recibos, y borra la vieja", () => {
    addCategory("gasolina", "Gasolina", "transporte");
    const rule = useEverywhere("gasolina", "g");
    const counts = mergeCategoryInto(db, "gasolina", "transporte");
    expect(counts).toEqual({
      entries: 1,
      rules: 1,
      ruleProposals: 1,
      categoryProposals: 1,
      stagingEvents: 0,
      bills: 1,
      children: 0,
    });
    expect(findCategory(db, "gasolina")).toBeUndefined();
    expect(value("SELECT category_id FROM journal_entries WHERE id = 'e_g'")).toBe("transporte");
    expect(
      value("SELECT json_extract(action_json, '$.categoryId') FROM rules WHERE id = ?", rule),
    ).toBe("transporte");
    expect(value("SELECT category_id FROM category_proposals")).toBe("transporte");
    expect(value("SELECT category_id FROM rule_proposals")).toBe("transporte");
    expect(value("SELECT category_id FROM bills")).toBe("transporte");
  });

  it("no cambia importes: el total de splits es el mismo", () => {
    addCategory("gasolina", "Gasolina", "transporte");
    useEverywhere("gasolina", "g");
    const before = value("SELECT SUM(amount_cents) FROM splits WHERE account_id = 'banco'");
    mergeCategoryInto(db, "gasolina", "transporte");
    expect(value("SELECT SUM(amount_cents) FROM splits WHERE account_id = 'banco'")).toBe(before);
  });

  it("las hijas de un grupo pasan al destino; si el destino era una hija, sube al primer nivel", () => {
    addCategory("viajes", "Viajes");
    addCategory("trenes", "Trenes", "viajes");
    addCategory("hotel", "Hotel", "viajes");
    expect(mergeCategoryInto(db, "viajes", "trenes").children).toBe(1);
    expect(findCategory(db, "trenes")?.parentId).toBeUndefined();
    expect(findCategory(db, "hotel")?.parentId).toBe("trenes");
  });

  it("un grupo con hijas no se fusiona en una hija de otro grupo (dos niveles)", () => {
    addCategory("viajes", "Viajes");
    addCategory("trenes", "Trenes", "viajes");
    expect(() => mergeCategoryInto(db, "viajes", "supermercado")).toThrow(/dos niveles/);
    expect(findCategory(db, "viajes")).toBeDefined();
  });

  it("se niega con préstamos, consigo misma, entre tipos o hacia una inexistente", () => {
    createLoan(db, loanInput(), ctx());
    const loanCategory = value("SELECT category_id FROM loans") as string;
    expect(() => mergeCategoryInto(db, loanCategory, "casa")).toThrow(/préstamos/);
    expect(() => mergeCategoryInto(db, "casa", loanCategory)).toThrow(/préstamos/);
    expect(() => mergeCategoryInto(db, "prestamos", "casa")).toThrow(/préstamos/);
    expect(() => mergeCategoryInto(db, "casa", "casa")).toThrow(/consigo misma/);
    expect(() => mergeCategoryInto(db, "casa", "nomina")).toThrow(/gasto o dos de ingreso/);
    expect(() => mergeCategoryInto(db, "casa", "no-existe")).toThrow(/No existe/);
    expect(() => mergeCategoryInto(db, "no-existe", "casa")).toThrow(/No existe/);
  });

  it("no fusiona en una archivada", () => {
    db.prepare("UPDATE categories SET archived = 1 WHERE id = 'otros'").run();
    expect(() => mergeCategoryInto(db, "compras", "otros")).toThrow(/archivada/);
  });
});

/** Árbol parecido al de una base de antes del 014, con nombres del mapa y uno que no está. */
function oldTree(): void {
  db.exec(
    "DELETE FROM categories WHERE id NOT IN ('prestamos') AND parent_id IS NOT NULL; DELETE FROM categories WHERE id <> 'prestamos';",
  );
  addCategory("casa", "Casa");
  addCategory("vivienda", "Vivienda");
  addCategory("suministros", "Suministros", "vivienda");
  addCategory("hipoteca", "Hipoteca", "vivienda");
  addCategory("comida", "Comida");
  addCategory("supermercado", "Supermercado", "comida");
  addCategory("restaurantes", "Restaurantes", "comida");
  addCategory("transporte", "Transporte");
  addCategory("gasolina", "Gasolina", "transporte");
  addCategory("salud", "Salud");
  addCategory("farmacia", "Farmacia", "salud");
  addCategory("cuidado-personal", "Cuidado personal");
  addCategory("peluqueria", "Peluquería", "cuidado-personal");
  addCategory("compras", "Compras");
  addCategory("hogar", "Hogar", "compras");
  addCategory("ocio-suscripciones", "Ocio y suscripciones");
  addCategory("ocio", "Ocio", "ocio-suscripciones");
  addCategory("suscripciones", "Suscripciones", "ocio-suscripciones");
  addCategory("otros", "Otros");
  addCategory("seguros", "Seguros", "otros");
  addCategory("impuestos-comisiones", "Impuestos y comisiones", "otros");
  addCategory("otros-gastos", "Varios", "otros");
  addCategory("mascotas", "Mascotas"); // no está en el mapa
  addCategory("nomina", "Nómina", null, "INCOME");
  addCategory("otros-ingresos", "Otros ingresos", null, "INCOME");
  addCategory("intereses", "Intereses", "otros-ingresos", "INCOME");
  addCategory("reembolsos", "Reembolsos", null, "INCOME");
}

const tree = () =>
  (
    db
      .prepare(
        "SELECT c.name, p.name AS parent FROM categories c LEFT JOIN categories p ON p.id = c.parent_id ORDER BY c.parent_id IS NOT NULL, c.position, c.name",
      )
      .all() as Array<{ name: string; parent: string | null }>
  ).map((r) => (r.parent === null ? r.name : `${r.parent} › ${r.name}`));

describe("--simplify-categories", () => {
  it("deja las 13, conserva Comida › Supermercado y Restaurantes y lo que no conoce", () => {
    oldTree();
    createLoan(db, loanInput(), ctx());
    useEverywhere("suministros", "s");
    useEverywhere("peluqueria", "p");
    useEverywhere("intereses", "i");
    const report = simplifyCategories(db, { dryRun: false });

    const tops = DEFAULT_CATEGORIES.filter((c) => c.parentId === undefined).map((c) => c.name);
    expect(tree().slice(0, tops.length)).toEqual(tops);
    expect(tree()).toContain("Comida › Supermercado");
    expect(tree()).toContain("Comida › Restaurantes");
    expect(tree()).toContain("Mascotas");
    expect(tree().filter((t) => t.startsWith("Préstamos ›"))).toHaveLength(1);
    expect(report.untouched).toEqual(["Mascotas"]);
    expect(report.topLevel).toBe(tops.length + 1); // + Mascotas
    expect(report.renamed).toEqual(
      expect.arrayContaining([
        { from: "Salud", to: "Salud y cuidado" },
        { from: "Ocio y suscripciones", to: "Ocio y viajes" },
        { from: "Seguros", to: "Seguros e impuestos" },
      ]),
    );
    expect(report.created).toEqual(["Inversión"]);
    expect(value("SELECT category_id FROM journal_entries WHERE id = 'e_s'")).toBe("casa");
    expect(value("SELECT category_id FROM journal_entries WHERE id = 'e_p'")).toBe("salud");
    expect(value("SELECT category_id FROM journal_entries WHERE id = 'e_i'")).toBe(
      "otros-ingresos",
    );
    expect(findCategory(db, "suscripciones")?.parentId).toBeUndefined();
    expect(findCategory(db, "hipoteca")).toBeUndefined();
  });

  it("no cambia el número de movimientos clasificados ni el gasto por mes", () => {
    oldTree();
    useEverywhere("suministros", "s");
    useEverywhere("gasolina", "g");
    const classified = () =>
      value("SELECT COUNT(*) FROM journal_entries WHERE category_id IS NOT NULL");
    const spent = () => value("SELECT SUM(amount_cents) FROM splits WHERE account_id = 'banco'");
    const before = [classified(), spent()];
    simplifyCategories(db, { dryRun: false });
    expect([classified(), spent()]).toEqual(before);
  });

  it("es idempotente: la segunda pasada no cambia nada", () => {
    oldTree();
    simplifyCategories(db, { dryRun: false });
    const after = tree();
    const again = simplifyCategories(db, { dryRun: false });
    expect(again.merged).toEqual([]);
    expect(again.created).toEqual([]);
    expect(again.renamed).toEqual([]);
    expect(tree()).toEqual(after);
  });

  it("con --dry-run informa lo mismo y no guarda nada", () => {
    oldTree();
    const before = tree();
    const dry = simplifyCategories(db, { dryRun: true });
    expect(tree()).toEqual(before);
    expect(dry.dryRun).toBe(true);
    const real = simplifyCategories(db, { dryRun: false });
    expect({ ...dry, dryRun: false }).toEqual(real);
  });

  it("una base nueva ya está en orden", () => {
    const report = simplifyCategories(db, { dryRun: false });
    expect(report.merged).toEqual([]);
    expect(report.untouched).toEqual([]);
    expect(report.topLevel).toBe(DEFAULT_CATEGORIES.filter((c) => !c.parentId).length);
  });
});
