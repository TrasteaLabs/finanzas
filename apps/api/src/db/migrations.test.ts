/**
 * Migración 6 (encargo 001, H15): las categorías pasan a dos niveles sin que ningún asiento ni
 * regla cambie de categoría y sin tocar lo que el usuario ya cambió.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { importStatement } from "../import/importer";
import { loadManifest } from "../import/manifest";
import { migrate, openDb, schemaVersion } from "./db";
import { DEFAULT_CATEGORIES, MIGRATIONS, SCHEMA_VERSION } from "./migrations";

interface Row {
  id: string;
  name: string;
  kind: string;
  parent_id: string | null;
  color: string;
  archived: number;
  position: number;
}

const categories = (db: DatabaseSync) =>
  db.prepare("SELECT * FROM categories ORDER BY position, id").all() as unknown as Row[];
const byId = (db: DatabaseSync) => new Map(categories(db).map((r) => [r.id, r]));
const entryCategories = (db: DatabaseSync) =>
  db.prepare("SELECT id, category_id, category_source FROM journal_entries ORDER BY id").all();
const ruleActions = (db: DatabaseSync) =>
  db.prepare("SELECT id, match_json, action_json FROM rules ORDER BY id").all();

/** Base en la versión 5 (la de producción hoy). */
function v5(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  migrate(
    db,
    MIGRATIONS.filter((m) => m.version <= 5),
  );
  expect(schemaVersion(db)).toBe(5);
  return db;
}

/** Aplica hasta la 6, para que las migraciones siguientes no cambien lo que se prueba aquí. */
const to6 = (db: DatabaseSync) =>
  migrate(
    db,
    MIGRATIONS.filter((m) => m.version <= 6),
  );

/** Un asiento y una regla en cada categoría que haya en la base. */
function seedEverywhere(db: DatabaseSync): void {
  const ids = categories(db).map((r) => r.id);
  const entry = db.prepare(
    `INSERT INTO journal_entries (id, type, status, occurred_at, description, category_id, category_source)
     VALUES (?, 'WITHDRAWAL', 'POSTED', '2026-10-01T10:00:00.000Z', 'X', ?, ?)`,
  );
  const rule = db.prepare(
    `INSERT INTO rules (id, match_json, action_json, origin, created_at)
     VALUES (?, ?, ?, 'CORRECTION', '2026-10-01T10:00:00.000Z')`,
  );
  ids.forEach((id, i) => {
    entry.run(`je_${id}`, id, i % 2 === 0 ? "RULE" : "MANUAL");
    rule.run(
      `rule_${id}`,
      JSON.stringify({ field: "description", contains: id }),
      JSON.stringify({ categoryId: id }),
    );
  });
  // Y uno sin categoría.
  entry.run("je_none", null, null);
}

describe("migración 6: categorías en dos niveles", () => {
  it("la migración 6 existe y una base nueva llega a la última versión", () => {
    expect(MIGRATIONS.some((m) => m.version === 6)).toBe(true);
    const db = openDb(":memory:");
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    db.close();
  });

  it("una base nueva queda exactamente con el árbol por defecto, en su orden", () => {
    const db = openDb(":memory:");
    expect(
      categories(db).map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        color: r.color,
        ...(r.parent_id === null ? {} : { parentId: r.parent_id }),
      })),
    ).toEqual(DEFAULT_CATEGORIES);
    db.close();
  });

  it("v5 sin cambios del usuario → el árbol de H15; mismos asientos y reglas", () => {
    const db = v5();
    seedEverywhere(db);
    const before = { entries: entryCategories(db), rules: ruleActions(db) };

    to6(db);
    expect(schemaVersion(db)).toBe(6);

    const tree = categories(db);
    const groups = (kind: string) =>
      tree.filter((r) => r.kind === kind && r.parent_id === null).map((r) => r.name);
    const detail = (id: string) => tree.filter((r) => r.parent_id === id).map((r) => r.name);
    expect(groups("EXPENSE")).toEqual([
      "Casa",
      "Comida",
      "Transporte",
      "Salud",
      "Compras",
      "Ocio y suscripciones",
      "Otros",
    ]);
    expect(detail("casa")).toEqual(["Vivienda", "Suministros"]);
    expect(detail("comida")).toEqual(["Supermercado", "Restaurantes"]);
    expect(detail("ocio-suscripciones")).toEqual(["Ocio", "Suscripciones"]);
    expect(detail("otros")).toEqual(["Seguros", "Impuestos y comisiones", "Varios"]);
    for (const id of ["transporte", "salud", "compras"]) expect(detail(id)).toEqual([]);
    expect(groups("INCOME")).toEqual(["Nómina", "Otros ingresos"]);
    expect(detail("otros-ingresos")).toEqual(["Intereses"]);

    expect(entryCategories(db)).toEqual(before.entries);
    expect(ruleActions(db)).toEqual(before.rules);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    db.close();
  });

  it("respeta lo que el usuario creó, movió, renombró o archivó", () => {
    const db = v5();
    db.exec(`
      INSERT INTO categories (id, name, kind, parent_id, color, position)
        VALUES ('mascotas', 'Mascotas', 'EXPENSE', NULL, '#123456', 16);
      INSERT INTO categories (id, name, kind, parent_id, color, position)
        VALUES ('veterinario', 'Veterinario', 'EXPENSE', 'mascotas', '#654321', 17);
      -- Movidas por el usuario: Seguros dentro de Mascotas; Suscripciones dentro de Ocio.
      UPDATE categories SET parent_id = 'mascotas' WHERE id = 'seguros';
      UPDATE categories SET parent_id = 'ocio' WHERE id = 'suscripciones';
      -- Hijas propias dentro de una categoría por defecto: Vivienda ya es un grupo suyo.
      INSERT INTO categories (id, name, kind, parent_id, color, position)
        VALUES ('alquiler', 'Alquiler', 'EXPENSE', 'vivienda', '#111111', 18);
      UPDATE categories SET name = 'Cajón de sastre' WHERE id = 'otros-gastos';
      UPDATE categories SET archived = 1 WHERE id = 'salud';
    `);
    seedEverywhere(db);
    const before = { entries: entryCategories(db), rules: ruleActions(db), cats: byId(db) };

    to6(db);
    const after = byId(db);

    // Las del usuario, intactas.
    for (const id of ["mascotas", "veterinario", "alquiler"]) {
      expect(after.get(id)).toEqual(before.cats.get(id));
    }
    // Lo movido sigue donde estaba (Ocio, con una hija, no baja a tercer nivel).
    expect(after.get("seguros")?.parent_id).toBe("mascotas");
    expect(after.get("suscripciones")?.parent_id).toBe("ocio");
    expect(after.get("ocio")?.parent_id).toBeNull();
    expect(after.get("vivienda")?.parent_id).toBeNull();
    // Lo que no tocó el usuario sí se cuelga de su grupo.
    expect(after.get("suministros")?.parent_id).toBe("casa");
    expect(after.get("impuestos-comisiones")?.parent_id).toBe("otros");
    // El nombre que puso el usuario se conserva; el archivo, también.
    expect(after.get("otros-gastos")).toMatchObject({
      name: "Cajón de sastre",
      parent_id: "otros",
    });
    expect(after.get("salud")?.archived).toBe(1);

    // Nunca más de dos niveles.
    for (const r of after.values()) {
      const parent = r.parent_id === null ? undefined : after.get(r.parent_id);
      expect(parent?.parent_id ?? null).toBeNull();
    }
    expect(entryCategories(db)).toEqual(before.entries);
    expect(ruleActions(db)).toEqual(before.rules);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    db.close();
  });

  it("un grupo que ya existía con ese id no se sobrescribe y solo recibe hijas de su tipo", () => {
    const db = v5();
    db.exec(`
      INSERT INTO categories (id, name, kind, parent_id, color, position)
        VALUES ('casa', 'Mi casa', 'EXPENSE', NULL, '#222222', 16);
      INSERT INTO categories (id, name, kind, parent_id, color, position)
        VALUES ('otros', 'Otros', 'INCOME', NULL, '#333333', 17);
      INSERT INTO categories (id, name, kind, parent_id, color, position, archived)
        VALUES ('ocio-suscripciones', 'Viejo', 'EXPENSE', NULL, '#444444', 18, 1);
    `);
    to6(db);
    const after = byId(db);
    expect(after.get("casa")).toMatchObject({ name: "Mi casa", color: "#222222" });
    expect(after.get("vivienda")?.parent_id).toBe("casa");
    // Otros es de ingreso: los gastos no se cuelgan de él.
    expect(after.get("otros")?.kind).toBe("INCOME");
    expect(after.get("seguros")?.parent_id).toBeNull();
    // Un grupo archivado no recibe hijas.
    expect(after.get("ocio")?.parent_id).toBeNull();
    db.close();
  });
});

// ---------------------------------------------------------------------------
// Migración 7 (encargo 001, P1): `category_source` admite 'AI'; propuestas y gasto de la IA.
// ---------------------------------------------------------------------------

const FIXTURES = fileURLToPath(new URL("../../../../fixtures/inventados/", import.meta.url));

/** Base en la versión 6 con datos de todas las clases: extractos, transferencias, reglas, parejas. */
function v6WithData(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  to6(db);
  const manifest = loadManifest(`${FIXTURES}manifest.json`);
  for (const fileName of manifest.accounts.flatMap((a) => a.files)) {
    importStatement(db, {
      bytes: new Uint8Array(readFileSync(FIXTURES + fileName)),
      fileName,
      manifest,
      now: "2026-11-05T10:00:00.000Z",
    });
  }
  const [a, b] = db
    .prepare(
      "SELECT e.id, s.account_id FROM journal_entries e JOIN splits s ON s.entry_id = e.id AND s.position = 0 ORDER BY e.id LIMIT 2",
    )
    .all() as Array<{ id: string; account_id: string }>;
  if (!a || !b) throw new Error("los fixtures no dejaron asientos");
  db.prepare(
    `INSERT INTO rules (id, match_json, action_json, origin, created_at)
     VALUES ('rule_x', '{"field":"description","operator":"EQUALS","value":"X"}', '{"categoryId":"salud"}', 'CORRECTION', '2026-10-01T10:00:00.000Z')`,
  ).run();
  db.prepare(
    "UPDATE journal_entries SET category_id = 'salud', category_source = 'RULE', rule_id = 'rule_x' WHERE id = ?",
  ).run(a.id);
  db.prepare(
    "UPDATE journal_entries SET category_id = 'ocio', category_source = 'MANUAL' WHERE id = ?",
  ).run(b.id);
  db.prepare(
    `INSERT INTO reconcile_candidates (id, draft_entry_id, bank_entry_id, account_id, amount_cents,
       days_apart, similarity, explanation, status, created_at)
     VALUES ('rc_1', 'je_borrador', ?, ?, -100, 1, 0.5, 'x', 'REJECTED', '2026-10-01T10:00:00.000Z')`,
  ).run(a.id, a.account_id);
  return db;
}

const TABLES = [
  "journal_entries",
  "splits",
  "entry_staging_events",
  "transfer_candidates",
  "reconcile_candidates",
  "staging_events",
  "rules",
  "categories",
  "accounts",
];
// La columna `inferred_from_entry_id` (V10) y las dos filas que siembra la V11 (el grupo
// «Préstamos» y la cuenta `loan-equity`) no existían cuando se escribieron estas comparaciones: se
// dejan fuera para que sigan comparando lo que ya había (la V10 y la V11 se comprueban aparte).
const V11_SEEDS = new Set(["categories:prestamos", "accounts:loan-equity"]);
const snapshot = (db: DatabaseSync) =>
  Object.fromEntries(
    TABLES.map((t) => [
      t,
      (db.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all() as Array<Record<string, unknown>>)
        .filter((row) => !V11_SEEDS.has(`${t}:${row.id}`))
        // Columnas que añaden migraciones posteriores (020: fuera del análisis y orden de cuentas).
        .map(({ inferred_from_entry_id: _inferred, excluded_at: _excluded, ...row }) => {
          if (t === "accounts") delete row.position;
          return row;
        }),
    ]),
  );
const indexes = (db: DatabaseSync, table: string) =>
  (
    db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL ORDER BY name",
      )
      .all(table) as Array<{ name: string }>
  ).map((r) => r.name);

describe("migración 7: origen AI, propuestas y gasto de la IA", () => {
  it("v6 con datos → v7: mismas filas, mismos índices y claves foráneas sanas", () => {
    const db = v6WithData();
    const before = snapshot(db);
    const transfers = db.prepare("SELECT COUNT(*) AS n FROM transfer_candidates").get() as {
      n: number;
    };
    expect(transfers.n).toBeGreaterThan(0);
    const beforeIndexes = indexes(db, "journal_entries");

    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 7),
    );
    expect(schemaVersion(db)).toBe(7);

    expect(snapshot(db)).toEqual(before);
    expect(indexes(db, "journal_entries")).toEqual(beforeIndexes);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    // Las tablas hijas siguen apuntando a journal_entries (no a la copia vieja).
    const children = db
      .prepare("SELECT name FROM sqlite_schema WHERE sql LIKE '%journal_entries_v%'")
      .all();
    expect(children).toEqual([]);
    db.close();
  });

  it("category_source admite 'AI' y sigue rechazando lo demás", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 7),
    );
    const id = (db.prepare("SELECT id FROM journal_entries LIMIT 1").get() as { id: string }).id;
    db.prepare("UPDATE journal_entries SET category_source = 'AI' WHERE id = ?").run(id);
    expect(() =>
      db.prepare("UPDATE journal_entries SET category_source = 'IA' WHERE id = ?").run(id),
    ).toThrow(/CHECK/);
    db.close();
  });

  it("las claves foráneas siguen actuando: borrar un asiento borra sus apuntes y sus propuestas", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 7),
    );
    const id = (
      db
        .prepare(
          "SELECT id FROM journal_entries e WHERE NOT EXISTS (SELECT 1 FROM transfer_candidates t WHERE t.outgoing_entry_id = e.id OR t.incoming_entry_id = e.id) AND NOT EXISTS (SELECT 1 FROM reconcile_candidates r WHERE r.bank_entry_id = e.id) LIMIT 1",
        )
        .get() as { id: string }
    ).id;
    db.prepare(
      `INSERT INTO category_proposals (id, entry_id, merchant_key, source, status, created_at)
       VALUES ('cp_1', ?, 'X', 'AI', 'PENDING', '2026-11-05T10:00:00.000Z')`,
    ).run(id);
    db.prepare("DELETE FROM journal_entries WHERE id = ?").run(id);
    const left = (t: string) =>
      (db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE entry_id = ?`).get(id) as { n: number }).n;
    expect(left("splits")).toBe(0);
    expect(left("category_proposals")).toBe(0);
    db.close();
  });

  it("propuestas y gasto: estados y orígenes cerrados; un mes por fila", () => {
    const db = openDb(":memory:");
    const insert = (status: string, source = "AI") =>
      db
        .prepare(
          `INSERT INTO category_proposals (id, entry_id, merchant_key, source, status, created_at)
           VALUES (?, 'no-existe', 'X', ?, ?, '2026-11-05T10:00:00.000Z')`,
        )
        .run(`cp_${status}_${source}`, source, status);
    // Sin asiento no entra (clave ajena).
    expect(() => insert("PENDING")).toThrow(/FOREIGN KEY/);
    db.exec("PRAGMA foreign_keys = OFF");
    for (const s of ["AUTO", "PENDING", "ACCEPTED", "REJECTED", "ERROR"]) insert(s);
    insert("PENDING", "MCP");
    expect(() => insert("OTRO")).toThrow(/CHECK/);
    expect(() => insert("PENDING", "OTRO")).toThrow(/CHECK/);
    const searches = db.prepare("SELECT DISTINCT searches_json FROM category_proposals").all();
    expect(searches).toEqual([{ searches_json: "[]" }]);
    db.exec(
      "INSERT INTO ai_usage (month, calls, searches, cost_micro_eur) VALUES ('2026-11', 1, 0, 10)",
    );
    expect(() =>
      db.exec(
        "INSERT INTO ai_usage (month, calls, searches, cost_micro_eur) VALUES ('2026-11', 1, 0, 10)",
      ),
    ).toThrow(/UNIQUE|PRIMARY/);
    db.close();
  });
});

describe("migración 8: propuestas de reglas de Claude (MCP)", () => {
  it("v7 con datos → v8: mismas filas, claves foráneas sanas y la tabla nueva vacía", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 7),
    );
    const before = snapshot(db);
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(snapshot(db)).toEqual(before);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM rule_proposals").get()).toEqual({ n: 0 });
    db.close();
  });

  it("rule_proposals: estados cerrados y campos obligatorios", () => {
    const db = openDb(":memory:");
    const insert = (id: string, status: string) =>
      db
        .prepare(
          `INSERT INTO rule_proposals (id, match_json, category_id, reason, status, created_at)
           VALUES (?, '{}', 'salud', 'x', ?, '2026-11-05T10:00:00.000Z')`,
        )
        .run(id, status);
    for (const s of ["PENDING", "ACCEPTED", "REJECTED"]) insert(`rp_${s}`, s);
    expect(() => insert("rp_otro", "AUTO")).toThrow(/CHECK/);
    expect(() =>
      db.exec(
        "INSERT INTO rule_proposals (id, match_json, category_id, status, created_at) VALUES ('rp_x', '{}', 'salud', 'PENDING', 'x')",
      ),
    ).toThrow(/NOT NULL/);
    db.close();
  });
});

describe("migración 9: frase del mes (panel_sentences)", () => {
  it("v8 con datos → v10: mismas filas, claves foráneas sanas y la tabla nueva vacía", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 8),
    );
    expect(schemaVersion(db)).toBe(8);
    const before = snapshot(db);
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(snapshot(db)).toEqual(before);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM panel_sentences").get()).toEqual({ n: 0 });
    db.close();
  });

  it("una base nueva ya la trae, en la última versión", () => {
    const db = openDb(":memory:");
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(db.prepare("SELECT COUNT(*) AS n FROM panel_sentences").get()).toEqual({ n: 0 });
    db.close();
  });

  it("una frase por día, origen cerrado y campos obligatorios", () => {
    const db = openDb(":memory:");
    const insert = (id: string, day: string, source = "AI") =>
      db
        .prepare(
          `INSERT INTO panel_sentences (id, day, month, text, source, facts_json, created_at)
           VALUES (?, ?, ?, 'Frase.', ?, '{}', '2026-11-07T06:02:00.000Z')`,
        )
        .run(id, day, day.slice(0, 7), source);
    insert("ps_1", "2026-11-07");
    insert("ps_2", "2026-11-08", "RULES");
    expect(() => insert("ps_3", "2026-11-07")).toThrow(/UNIQUE/);
    expect(() => insert("ps_4", "2026-11-09", "IA")).toThrow(/CHECK/);
    expect(() =>
      db.exec(
        "INSERT INTO panel_sentences (id, day, month, source, facts_json, created_at) VALUES ('ps_5', '2026-11-10', '2026-11', 'AI', '{}', 'x')",
      ),
    ).toThrow(/NOT NULL/);
    db.close();
  });

  it("hay índice por mes para leer la frase del mes", () => {
    const db = openDb(":memory:");
    expect(indexes(db, "panel_sentences")).toContain("panel_sentences_month");
    db.close();
  });
});

describe("migración 10: fondo de MyInvestor", () => {
  const TABLES = [
    "funds",
    "fund_prices",
    "fund_price_runs",
    "fund_contribution_rules",
    "fund_planned_buys",
    "fund_unit_adjustments",
    "fund_reclass_proposals",
    "data_steps",
  ];

  it("v9 con datos → v10: mismas filas, claves foráneas sanas y las tablas nuevas vacías", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 9),
    );
    expect(schemaVersion(db)).toBe(9);
    const before = snapshot(db);
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(snapshot(db)).toEqual(before);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    for (const table of TABLES) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    db.close();
  });

  it("journal_entries gana inferred_from_entry_id, vacía en lo que ya había", () => {
    const db = v6WithData();
    migrate(db, MIGRATIONS);
    const columns = db.prepare("PRAGMA table_info(journal_entries)").all() as Array<{
      name: string;
    }>;
    expect(columns.map((c) => c.name)).toContain("inferred_from_entry_id");
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM journal_entries WHERE inferred_from_entry_id IS NOT NULL",
        )
        .get(),
    ).toEqual({ n: 0 });
    db.close();
  });

  it("los precios: uno por fondo y día, fuente cerrada y precio positivo", () => {
    const db = openDb(":memory:");
    db.exec(
      `INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date)
         VALUES ('a', 'A', 'ASSET', 'EUR', 0, '2025-01-01');
       INSERT INTO funds (id, isin, name, account_id, cash_account_id)
         VALUES ('f', 'IE0000000000', 'Fondo', 'a', 'a')`,
    );
    const insert = (date: string, nav: number, source = "YAHOO") =>
      db
        .prepare(
          "INSERT INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES ('f', ?, ?, ?, 'x')",
        )
        .run(date, nav, source);
    insert("2026-11-10", 143_854);
    expect(() => insert("2026-11-10", 143_900, "FT")).toThrow(/UNIQUE|PRIMARY/);
    expect(() => insert("2026-11-11", 0)).toThrow(/CHECK/);
    expect(() => insert("2026-11-11", 143_854, "BING")).toThrow(/CHECK/);
    db.close();
  });

  it("las ejecuciones del precio y las previstas tienen estados cerrados", () => {
    const db = openDb(":memory:");
    const run = (result: string) =>
      db
        .prepare(
          "INSERT INTO fund_price_runs (id, fund_id, run_date, started_at, result) VALUES (?, 'f', '2026-11-12', 'x', ?)",
        )
        .run(`r_${result}`, result);
    run("OK");
    run("NO_NEW");
    run("ERROR");
    expect(() => run("RUNNING")).toThrow(/CHECK/);
    expect(() =>
      db.exec(
        "INSERT INTO fund_contribution_rules (id, fund_id, amount_cents, weekday, valid_from, created_at) VALUES ('c', 'f', 100, 8, '2026-01-01', 'x')",
      ),
    ).toThrow(/CHECK/);
    db.close();
  });
});

describe("migración 11: deudas y patrimonio", () => {
  const NEW_TABLES = [
    "loans",
    "loan_fee_tiers",
    "loan_events",
    "loan_payments",
    "loan_review_items",
    "valuations",
  ];
  const rules = (db: DatabaseSync) =>
    db
      .prepare("SELECT pattern, to_account_id AS toAccount, active FROM transfer_rules ORDER BY id")
      .all();

  it("v10 con datos → v11: mismas filas, claves foráneas sanas y las tablas nuevas vacías", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 10),
    );
    expect(schemaVersion(db)).toBe(10);
    const before = snapshot(db);
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 11),
    );
    expect(schemaVersion(db)).toBe(11);
    expect(snapshot(db)).toEqual(before);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    for (const table of NEW_TABLES) {
      expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    db.close();
  });

  it("siembra el grupo «Préstamos» (en el árbol por defecto) y la cuenta interna archivada", () => {
    const db = openDb(":memory:");
    expect(categories(db).find((r) => r.id === "prestamos")).toMatchObject({
      id: "prestamos",
      name: "Préstamos",
      kind: "EXPENSE",
      parent_id: null,
      archived: 0,
    });
    expect(
      db
        .prepare(
          "SELECT type, archived, opening_balance_cents AS opening FROM accounts WHERE id = ?",
        )
        .get("loan-equity"),
    ).toEqual({ type: "REVENUE", archived: 1, opening: 0 });
    db.close();
  });

  it("si el usuario ya tenía una categoría «prestamos», no se pisa", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 10),
    );
    db.prepare(
      "INSERT INTO categories (id, name, kind, parent_id, color, position) VALUES ('prestamos', 'Mis préstamos', 'EXPENSE', NULL, '#112233', 99)",
    ).run();
    migrate(db, MIGRATIONS);
    expect(byId(db).get("prestamos")).toMatchObject({ name: "Mis préstamos", color: "#112233" });
    db.close();
  });

  it("siembra las dos reglas de transferencia: la de inversión activa y la de los PIAS inactiva sin su cuenta", () => {
    const db = openDb(":memory:");
    expect(rules(db)).toEqual([
      { pattern: "inversion", toAccount: "myinvestor-cuenta", active: 1 },
      { pattern: "cuotas sucesivas", toAccount: "bbva-pias", active: 0 },
    ]);
    db.close();
  });

  it("la regla de los PIAS nace activa si la cuenta ya existe", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 10),
    );
    // La base de datos de prueba ya trae la cuenta de los PIAS (viene del manifiesto inventado).
    expect(db.prepare("SELECT 1 FROM accounts WHERE id = 'bbva-pias'").get()).toBeDefined();
    migrate(db, MIGRATIONS);
    expect(rules(db)).toContainEqual({
      pattern: "cuotas sucesivas",
      toAccount: "bbva-pias",
      active: 1,
    });
    db.close();
  });

  it("las reglas no se repiten y los checks cierran los valores", () => {
    const db = openDb(":memory:");
    expect(() =>
      db
        .prepare(
          "INSERT INTO transfer_rules (id, pattern, to_account_id, created_at) VALUES ('x', 'inversion', 'myinvestor-cuenta', 'now')",
        )
        .run(),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db
        .prepare(
          "INSERT INTO valuations (id, target, value_cents, as_of, created_at) VALUES ('v', 'home', -1, 'd', 'n')",
        )
        .run(),
    ).toThrow(/CHECK/);
    expect(indexes(db, "loan_events")).toContain("loan_events_loan");
    db.close();
  });
});

describe("migración 12: lo invertido real en el ajuste de participaciones (003 P5)", () => {
  const adjustments = (db: DatabaseSync) =>
    db.prepare("SELECT * FROM fund_unit_adjustments ORDER BY id").all();
  const insertOld = (db: DatabaseSync) =>
    db
      .prepare(
        `INSERT INTO fund_unit_adjustments (id, fund_id, as_of, units_e6, computed_units_e6, created_at)
         VALUES ('a1', 'f', '2026-11-10', 1000000, 900000, '2026-11-12T08:00:00Z')`,
      )
      .run();

  it("v11 con un ajuste → v12: el ajuste queda igual y sin dato de lo invertido", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 11),
    );
    insertOld(db);
    const before = snapshot(db);
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 12),
    );
    expect(schemaVersion(db)).toBe(12);
    expect(snapshot(db)).toEqual(before);
    expect(adjustments(db)).toEqual([
      {
        id: "a1",
        fund_id: "f",
        as_of: "2026-11-10",
        units_e6: 1_000_000,
        computed_units_e6: 900_000,
        created_at: "2026-11-12T08:00:00Z",
        invested_cents: null,
      },
    ]);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    db.close();
  });

  it("el dato nuevo no admite negativos", () => {
    const db = openDb(":memory:");
    const insert = (cents: number | null) =>
      db
        .prepare(
          `INSERT INTO fund_unit_adjustments (id, fund_id, as_of, units_e6, computed_units_e6, created_at, invested_cents)
           VALUES (?, 'f', '2026-11-10', 1, 1, 'n', ?)`,
        )
        .run(`a${cents}`, cents);
    insert(0);
    insert(null);
    expect(() => insert(-1)).toThrow(/CHECK/);
    db.close();
  });

  it("dos arranques seguidos sobre el mismo fichero no cambian nada", () => {
    const dir = mkdtempSync(join(tmpdir(), "finanzas-mig12-"));
    try {
      const file = join(dir, "finanzas.sqlite");
      const dump = (db: DatabaseSync) =>
        db.prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY type, name").all();
      const first = openDb(file);
      const schema1 = dump(first);
      const version1 = schemaVersion(first);
      first.close();
      const second = openDb(file);
      expect(schemaVersion(second)).toBe(version1);
      expect(dump(second)).toEqual(schema1);
      expect(adjustments(second)).toEqual([]);
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("migración 13: Recibos y recurrentes (007 P2)", () => {
  const tables = (db: DatabaseSync) =>
    (
      db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'bill%' ORDER BY name",
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

  it("v12 → v13: crea las cuatro tablas sin tocar ningún asiento", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 12),
    );
    expect(tables(db)).toEqual([]);
    const before = snapshot(db);
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 13),
    );
    expect(schemaVersion(db)).toBe(13);
    expect(tables(db)).toEqual(["bill_dismissals", "bill_keys", "bill_payday", "bills"]);
    expect(snapshot(db)).toEqual(before);
    migrate(db, MIGRATIONS);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(14);
    db.close();
  });

  it("los checks cierran los valores y borrar un recibo borra sus claves", () => {
    const db = openDb(":memory:");
    db.exec(
      "INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date) VALUES ('a', 'A', 'ASSET', 'EUR', 0, '2025-01-01')",
    );
    const insert = (id: string, over: { kind?: string; period?: string; cents?: number } = {}) =>
      db
        .prepare(
          "INSERT INTO bills (id, name, kind, account_id, period, anchor_on, amount_cents, origin, created_at) VALUES (?, 'x', ?, 'a', ?, '2026-01-01', ?, 'MANUAL', 'now')",
        )
        .run(id, over.kind ?? "BILL", over.period ?? "MONTHLY", over.cents ?? 100);
    insert("ok");
    expect(() => insert("k", { kind: "LOAN" })).toThrow(/CHECK/);
    expect(() => insert("p", { period: "WEEKLY" })).toThrow(/CHECK/);
    expect(() => insert("c", { cents: 0 })).toThrow(/CHECK/);
    db.prepare("INSERT INTO bill_keys (bill_id, key) VALUES ('ok', 'LUZ')").run();
    expect(() =>
      db.prepare("INSERT INTO bill_keys (bill_id, key) VALUES ('ok', 'LUZ')").run(),
    ).toThrow(/UNIQUE/);
    expect(() =>
      db.prepare("INSERT INTO bill_payday (id, key, chosen_at) VALUES (2, 'x', 'n')").run(),
    ).toThrow(/CHECK/);
    db.prepare("DELETE FROM bills WHERE id = 'ok'").run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM bill_keys").get()).toEqual({ n: 0 });
    db.close();
  });
});

describe("migración 14: la deuda de la vivienda (006 P9)", () => {
  const insertLoan = (db: DatabaseSync, id: string) => {
    db.exec(
      `INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date) VALUES ('banco', 'Banco', 'ASSET', 'EUR', 0, '2025-01-01'), ('loan-${id}', 'Deuda', 'LIABILITY', 'EUR', 0, '2025-01-01')`,
    );
    const category = (db.prepare("SELECT id FROM categories LIMIT 1").get() as { id: string }).id;
    db.prepare(
      `INSERT INTO loans (id, name, lender, account_id, pay_account_id, category_id, principal_cents, signed_on, first_due_on, term_months, rate_e6, due_rule, due_day, business_day, day_count, adjustment, concept_pattern, created_at)
       VALUES (?, 'Hipoteca de prueba', 'Banco de prueba', ?, 'banco', ?, 1000000, '2025-01-01', '2025-02-01', 12, 23500, 'EOM', NULL, 'NONE', '30_360', 'NONE', 'cuota', 'ahora')`,
    ).run(id, `loan-${id}`, category);
  };

  it("v13 → v14: añade la columna a 0 en los préstamos que ya había y no toca ningún asiento", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 13),
    );
    insertLoan(db, "h1");
    const before = snapshot(db);
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(db.prepare("SELECT id, secures_home FROM loans").all()).toEqual([
      { id: "h1", secures_home: 0 },
    ]);
    expect(snapshot(db)).toEqual(before);
    db.close();
  });

  it("la columna solo admite 0 o 1", () => {
    const db = openDb(":memory:");
    insertLoan(db, "h2");
    db.prepare("UPDATE loans SET secures_home = 1 WHERE id = 'h2'").run();
    expect(() => db.prepare("UPDATE loans SET secures_home = 2 WHERE id = 'h2'").run()).toThrow(
      /CHECK/,
    );
    db.close();
  });
});

describe("migración 15: avisos y resumen (008 P2)", () => {
  const ALERT_TABLES = [
    "alert_notifications",
    "alert_runs",
    "alert_settings",
    "alerts",
    "weekly_summaries",
  ];
  const alertTables = (db: DatabaseSync) =>
    (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'alert%' OR name = 'weekly_summaries') ORDER BY name",
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
  const insert = (db: DatabaseSync, key: string, over: Record<string, string> = {}) => {
    const v = { type: "PACE", level: "IMPORTANT", state: "OPEN", ...over };
    db.prepare(
      "INSERT INTO alerts (key, type, level, state, facts_json, created_on, created_at) VALUES (?, ?, ?, ?, '{}', '2026-11-05', 'ahora')",
    ).run(key, v.type, v.level, v.state);
  };

  it("v14 → v15: crea las cinco tablas sin tocar ningún asiento", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 14),
    );
    expect(alertTables(db)).toEqual([]);
    const before = snapshot(db);
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(alertTables(db)).toEqual(ALERT_TABLES);
    expect(snapshot(db)).toEqual(before);
    db.close();
  });

  it("la clave es única y el tipo, el nivel y el estado solo admiten sus valores", () => {
    const db = openDb(":memory:");
    insert(db, "ritmo:2026-11:125");
    expect(() => insert(db, "ritmo:2026-11:125")).toThrow(/UNIQUE/);
    expect(() => insert(db, "otra", { type: "NADA" })).toThrow(/CHECK/);
    expect(() => insert(db, "otra", { level: "ALTO" })).toThrow(/CHECK/);
    expect(() => insert(db, "otra", { state: "BORRADO" })).toThrow(/CHECK/);
    db.close();
  });

  it("los ajustes son una sola fila y las notificaciones solo de avisos o de resumen", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO alert_settings (id, json, updated_at) VALUES (1, '{}', 'ahora')").run();
    expect(() =>
      db
        .prepare("INSERT INTO alert_settings (id, json, updated_at) VALUES (2, '{}', 'ahora')")
        .run(),
    ).toThrow(/CHECK/);
    expect(() =>
      db
        .prepare(
          "INSERT INTO alert_notifications (day, kind, sent_at, alert_ids) VALUES ('2026-11-05', 'OTRO', 'ahora', '[]')",
        )
        .run(),
    ).toThrow(/CHECK/);
    db.close();
  });
});

describe("migración 16: perfil del asistente (009 P2)", () => {
  const profileTables = (db: DatabaseSync) =>
    (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'assistant_profile'",
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

  it("v15 → v16: crea la tabla sin tocar ningún asiento", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 15),
    );
    expect(profileTables(db)).toEqual([]);
    const before = snapshot(db);
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(16);
    expect(profileTables(db)).toEqual(["assistant_profile"]);
    expect(snapshot(db)).toEqual(before);
    db.close();
  });

  it("es una sola fila: el id tiene que ser 1", () => {
    const db = openDb(":memory:");
    db.prepare(
      "INSERT INTO assistant_profile (id, written, updated_at) VALUES (1, 'hola', 'ahora')",
    ).run();
    expect(() =>
      db
        .prepare("INSERT INTO assistant_profile (id, written, updated_at) VALUES (2, 'x', 'ahora')")
        .run(),
    ).toThrow(/CHECK/);
    db.close();
  });
});

describe("migración 17: ajustes de la app, objetivos y avisos nuevos (010 P2)", () => {
  const TYPES = [
    "PACE",
    "BILL_LATE",
    "BILL_UP",
    "PAYDAY_SHORT",
    "SAVINGS_RATE",
    "IDLE_MONEY",
    "MILESTONE",
  ];
  const STATES = ["OPEN", "RESOLVED", "DISMISSED"];
  const tables = (db: DatabaseSync) =>
    (
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('app_settings', 'goals') ORDER BY name",
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);
  const insertAlert = (db: DatabaseSync, key: string, type: string, state = "OPEN") =>
    db
      .prepare(
        "INSERT INTO alerts (key, type, level, state, facts_json, created_on, created_at, notified_at) VALUES (?, ?, 'INFO', ?, '{}', '2026-11-05', 'ahora', ?)",
      )
      .run(key, type, state, state === "OPEN" ? "ayer" : null);
  const goal = (db: DatabaseSync, over: Record<string, string | number> = {}) => {
    const v = { id: "g1", name: "Vacaciones", target: 100_000, saved: 0, ...over };
    db.prepare(
      "INSERT INTO goals (id, name, target_cents, saved_cents, created_at, updated_at) VALUES (?, ?, ?, ?, 'ahora', 'ahora')",
    ).run(v.id, v.name, v.target, v.saved);
  };

  it("v16 → v17: crea las dos tablas sin tocar ningún asiento", () => {
    const db = v6WithData();
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 16),
    );
    expect(tables(db)).toEqual([]);
    const before = snapshot(db);
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(17);
    expect(tables(db)).toEqual(["app_settings", "goals"]);
    expect(snapshot(db)).toEqual(before);
    db.close();
  });

  it("los avisos de una base v16 siguen todos con su id, estado y notified_at, y el índice existe", () => {
    const db = new DatabaseSync(":memory:");
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 16),
    );
    for (const [i, t] of TYPES.entries()) insertAlert(db, `k${i}`, t, STATES[i % 3]);
    const before = db.prepare("SELECT * FROM alerts ORDER BY id").all();
    expect(before).toHaveLength(7);
    migrate(db, MIGRATIONS);
    expect(db.prepare("SELECT * FROM alerts ORDER BY id").all()).toEqual(before);
    const index = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'alerts_state'")
      .all();
    expect(index).toHaveLength(1);
    // Siguen valiendo la clave única y el siguiente id.
    expect(() => insertAlert(db, "k0", "PACE")).toThrow(/UNIQUE/);
    insertAlert(db, "nuevo", "PACE");
    expect((db.prepare("SELECT max(id) AS m FROM alerts").get() as { m: number }).m).toBe(8);
    db.close();
  });

  it("alerts acepta SPEND_CAP y GOALS_OVERUSED y sigue rechazando un tipo inventado", () => {
    const db = openDb(":memory:");
    insertAlert(db, "techo:2026-11:90", "SPEND_CAP");
    insertAlert(db, "comun:c1:2026-11", "GOALS_OVERUSED");
    expect(() => insertAlert(db, "otra", "NADA")).toThrow(/CHECK/);
    db.close();
  });

  it("los ajustes son una sola fila: el id tiene que ser 1", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO app_settings (id, json, updated_at) VALUES (1, '{}', 'ahora')").run();
    expect(() =>
      db.prepare("INSERT INTO app_settings (id, json, updated_at) VALUES (2, '{}', 'ahora')").run(),
    ).toThrow(/CHECK/);
    db.close();
  });

  it("goals: nombre de 1 a 60, meta mayor que 0 y lo apartado nunca negativo", () => {
    const db = openDb(":memory:");
    goal(db);
    expect(() => goal(db, { id: "g2", name: "" })).toThrow(/CHECK/);
    expect(() => goal(db, { id: "g3", name: "x".repeat(61) })).toThrow(/CHECK/);
    goal(db, { id: "g4", name: "x".repeat(60) });
    expect(() => goal(db, { id: "g5", target: 0 })).toThrow(/CHECK/);
    expect(() => goal(db, { id: "g6", saved: -1 })).toThrow(/CHECK/);
    expect(() => goal(db)).toThrow(/UNIQUE|PRIMARY/);
    db.close();
  });

  it("sobre una base vacía migra sin error hasta la versión actual", () => {
    const db = new DatabaseSync(":memory:");
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect((db.prepare("SELECT count(*) AS n FROM alerts").get() as { n: number }).n).toBe(0);
    db.close();
  });
});

/** Migraciones 18 y 19 (encargo 011): «Otros préstamos» dentro del grupo y nombres de recibo sin repetir. */
describe("v18: un solo grupo «Préstamos»", () => {
  /** Base inventada en la versión 17, con el grupo `prestamos` y la categoría antigua `prestamo`. */
  function v17(over: { prestamo?: boolean; group?: boolean } = {}): DatabaseSync {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 17),
    );
    if (over.group === false) {
      db.exec("DELETE FROM categories WHERE id = 'prestamos'");
    }
    if (over.prestamo !== false) {
      db.exec(
        "INSERT INTO categories (id, name, kind, parent_id, color, archived, position) VALUES ('prestamo', 'Préstamos', 'EXPENSE', NULL, '#111111', 0, 90)",
      );
    }
    return db;
  }
  const prestamo = (db: DatabaseSync) =>
    db.prepare("SELECT parent_id, name, position FROM categories WHERE id = 'prestamo'").get();
  const all = (db: DatabaseSync) =>
    db.prepare("SELECT * FROM categories ORDER BY id").all() as unknown[];
  /** Una base con datos (una regla): la migración 20 solo rehace el árbol en una base vacía. */
  const withData = (db: DatabaseSync) =>
    db.exec(
      `INSERT INTO rules (id, match_json, action_json, origin, created_at)
       VALUES ('r0', '{}', '{"categoryId":"compras"}', 'MANUAL', 'a')`,
    );

  it("con la guarda cumplida: pasa a «Otros préstamos» dentro del grupo y nada que apunte a ella cambia", () => {
    const db = v17();
    db.exec(
      "INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date) VALUES ('a', 'A', 'ASSET', 'EUR', 0, '2026-01-01')",
    );
    db.exec(
      `INSERT INTO journal_entries (id, type, status, occurred_at, description, category_id, category_source)
       VALUES ('e1', 'WITHDRAWAL', 'POSTED', '2026-01-02T10:00:00.000Z', 'X', 'prestamo', 'RULE')`,
    );
    db.exec(
      `INSERT INTO rules (id, match_json, action_json, origin, created_at)
       VALUES ('r1', '{}', '{"categoryId":"prestamo"}', 'MANUAL', 'a')`,
    );
    const entries = db.prepare("SELECT * FROM journal_entries").all();
    const rules = db.prepare("SELECT * FROM rules").all();
    const groupBefore = db.prepare("SELECT * FROM categories WHERE id = 'prestamos'").get();
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(prestamo(db)).toMatchObject({ parent_id: "prestamos", name: "Otros préstamos" });
    const siblings = db
      .prepare("SELECT position FROM categories WHERE parent_id = 'prestamos' AND id <> 'prestamo'")
      .all() as Array<{ position: number }>;
    const pos = (prestamo(db) as { position: number }).position;
    for (const s of siblings) expect(pos).toBeGreaterThan(s.position);
    // La migración 23 añade `excluded_at` (vacío): lo demás, igual.
    expect(
      (db.prepare("SELECT * FROM journal_entries").all() as Array<Record<string, unknown>>).map(
        ({ excluded_at: _excluded, ...row }) => row,
      ),
    ).toEqual(entries);
    expect(db.prepare("SELECT * FROM rules").all()).toEqual(rules);
    expect(db.prepare("SELECT * FROM categories WHERE id = 'prestamos'").get()).toEqual(
      groupBefore,
    );
    db.close();
  });

  it("sin `prestamo`: no cambia nada", () => {
    const db = v17({ prestamo: false });
    withData(db);
    const before = all(db);
    migrate(db, MIGRATIONS);
    expect(all(db)).toEqual(before);
    db.close();
  });

  it("con `prestamo` renombrada por el usuario: no cambia nada", () => {
    const db = v17();
    withData(db);
    db.exec("UPDATE categories SET name = 'Mis cuotas' WHERE id = 'prestamo'");
    const before = all(db);
    migrate(db, MIGRATIONS);
    expect(all(db)).toEqual(before);
    db.close();
  });

  it("sin el grupo `prestamos`: no cambia nada", () => {
    const db = v17({ group: false });
    withData(db);
    const before = all(db);
    migrate(db, MIGRATIONS);
    expect(all(db)).toEqual(before);
    expect(prestamo(db)).toMatchObject({ parent_id: null, name: "Préstamos" });
    db.close();
  });

  it("con `prestamo` con una hija: no cambia nada", () => {
    const db = v17();
    withData(db);
    db.exec(
      "INSERT INTO categories (id, name, kind, parent_id, color, archived, position) VALUES ('hija', 'Hija', 'EXPENSE', 'prestamo', '#222222', 0, 91)",
    );
    const before = all(db);
    migrate(db, MIGRATIONS);
    expect(all(db)).toEqual(before);
    db.close();
  });
});

describe("v19: nombres de recibo sin palabras repetidas", () => {
  it("«Seguro hogar seguro hogar» pasa a «Seguro hogar»; uno limpio y uno escrito a mano no cambian", () => {
    const db = new DatabaseSync(":memory:");
    migrate(
      db,
      MIGRATIONS.filter((m) => m.version <= 18),
    );
    db.exec(
      "INSERT INTO accounts (id, name, type, currency, opening_balance_cents, opening_date) VALUES ('a', 'A', 'ASSET', 'EUR', 0, '2026-01-01')",
    );
    const insert = (id: string, name: string) =>
      db
        .prepare(
          "INSERT INTO bills (id, name, kind, account_id, period, anchor_on, amount_cents, origin, created_at) VALUES (?, ?, 'BILL', 'a', 'MONTHLY', '2026-01-01', 100, 'DETECTED', 'now')",
        )
        .run(id, name);
    insert("b1", "Seguro hogar seguro hogar");
    insert("b2", "Luz sur");
    insert("b3", "Mi LUZ de CASA");
    migrate(db, MIGRATIONS);
    const names = db.prepare("SELECT id, name FROM bills ORDER BY id").all();
    expect(names).toEqual([
      { id: "b1", name: "Seguro hogar" },
      { id: "b2", name: "Luz sur" },
      { id: "b3", name: "Mi LUZ de CASA" },
    ]);
    db.close();
  });

  it("una base vacía migra hasta SCHEMA_VERSION sin error, también con la función ya registrada", () => {
    const db = new DatabaseSync(":memory:");
    migrate(db, MIGRATIONS);
    expect(schemaVersion(db)).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(19);
    expect((db.prepare("SELECT count(*) AS n FROM bills").get() as { n: number }).n).toBe(0);
    db.close();
  });
});
