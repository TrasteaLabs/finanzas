/**
 * Libro nuevo (encargo 018): copia categorías, reglas y ajustes a una base vacía y no toca la anterior.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountSummary } from "@finanzas/schema/api";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../cli/libro-nuevo";
import { type Db, openDb } from "../db/db";
import { computeBalances, loadEntries } from "../import/ledger";
import { getAppSettings } from "../plan/settings";
import { apiClient, myInvestorCsv } from "../server/test-support";
import { stamp } from "./new-book";

const NOW = "2026-11-20T09:00:00.000Z";

let dir: string;
let oldPath: string;

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

function run(argv: string[], env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(argv, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => NOW,
    env,
  });
  return { code, out, err };
}

/** Un libro usado: una cuenta con movimientos, una corrección (y su regla) y ajustes propios. */
async function usedBook(path: string): Promise<{ category: string; ruleCount: number }> {
  const db = open(path);
  const api = apiClient(db, undefined, () => NOW);
  await api.put("/api/setup", { mode: "FROM_ZERO", cutoffDate: "2026-10-31" });
  await api.post<AccountSummary>("/api/accounts", {
    template: "myinvestor",
    name: "MyInvestor",
    opening: { kind: "CUTOFF", balanceAsOf: "2026-10-31", balanceCents: 10000 },
  });
  await api.post("/api/setup/finish");
  await api.upload(
    "uno.csv",
    myInvestorCsv([["03/11/2026", "PANADERIA LA ESPIGA MADRID", "-3,20"]]),
    "myinvestor-cuenta",
  );
  const [entry] = loadEntries(db);
  if (entry === undefined) throw new Error("falta el movimiento");
  // Una categoría propia, para ver que se trae la de la base y no la de serie.
  db.prepare(
    "INSERT INTO categories (id, name, kind, parent_id, color, position) VALUES ('cat_panes', 'Panes', 'EXPENSE', NULL, '#aa5500', 99)",
  ).run();
  const fix = await api.post(`/api/review/${entry.id}/correct`, { categoryId: "cat_panes" });
  expect(fix.status).toBe(200);
  db.prepare(
    "UPDATE transfer_rules SET pattern = 'aportacion fondo' WHERE id = 'tr_inversion'",
  ).run();
  const settings = await api.put("/api/settings/app", {
    monthStart: "PAYDAY",
    sharedAccountId: "myinvestor-cuenta",
  });
  expect(settings.status).toBe(200);
  db.prepare(
    "INSERT INTO assistant_profile (id, written, updated_at) VALUES (1, 'Texto mío', ?)",
  ).run(NOW);
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM rules").get() as { n: number };
  db.close();
  return { category: "cat_panes", ruleCount: n };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "finanzas-libro-nuevo-"));
  oldPath = join(dir, "finanzas.sqlite");
});

/** Bases abiertas en un test: se cierran antes de borrar la carpeta (Windows no borra un fichero abierto). */
const opened: Db[] = [];
const open = (path: string) => {
  const db = openDb(path);
  opened.push(db);
  return db;
};

afterEach(() => {
  for (const db of opened.splice(0)) if (db.isOpen) db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("libro-nuevo --nueva", () => {
  it("trae categorías, reglas y ajustes; nada de cuentas ni movimientos; la anterior, intacta", async () => {
    const { ruleCount } = await usedBook(oldPath);
    expect(ruleCount).toBeGreaterThan(0);
    const before = sha(oldPath);
    const newPath = join(dir, "nuevo.sqlite");

    const { code, out, err } = run(["--db", oldPath, "--nueva", newPath]);
    expect(err).toEqual([]);
    expect(code).toBe(0);
    expect(out.join("\n")).toMatch(/1 reglas de categoría y 2 de traspasos/);
    expect(out.join("\n")).toMatch(/La cuenta común no se trae/);
    expect(sha(oldPath)).toBe(before);

    const old = open(oldPath);
    const fresh = open(newPath);
    const all = (db: Db, sql: string) => db.prepare(sql).all();
    expect(all(fresh, "SELECT * FROM categories ORDER BY id")).toEqual(
      all(old, "SELECT * FROM categories ORDER BY id"),
    );
    expect(all(fresh, "SELECT * FROM rules ORDER BY id")).toEqual(
      all(old, "SELECT * FROM rules ORDER BY id"),
    );
    expect(all(fresh, "SELECT id, pattern FROM transfer_rules ORDER BY id")).toEqual(
      all(old, "SELECT id, pattern FROM transfer_rules ORDER BY id"),
    );
    expect(getAppSettings(fresh)).toMatchObject({
      monthStart: "PAYDAY",
      sharedAccountId: null,
      start: null,
    });
    expect(all(fresh, "SELECT written FROM assistant_profile")).toEqual([{ written: "Texto mío" }]);
    // Vacío de verdad: ni asientos, ni cuentas propias, ni extractos; el asistente sale otra vez.
    expect(loadEntries(fresh)).toEqual([]);
    expect(all(fresh, "SELECT * FROM account_setup")).toEqual([]);
    expect(all(fresh, "SELECT * FROM import_batches")).toEqual([]);
    expect(computeBalances(fresh).has("myinvestor-cuenta")).toBe(false);
    const api = apiClient(fresh, undefined, () => NOW);
    expect((await api.get<{ state: string }>("/api/setup")).body.state).toBe("NEEDED");

    // Y lo aprendido funciona: la misma compra se clasifica sola en el libro nuevo.
    await api.put("/api/setup", { mode: "FROM_ZERO", cutoffDate: "2026-10-31" });
    await api.post("/api/accounts", {
      template: "myinvestor",
      name: "MyInvestor",
      opening: { kind: "CUTOFF", balanceAsOf: "2026-10-31", balanceCents: 0 },
    });
    await api.upload(
      "dos.csv",
      myInvestorCsv([["04/11/2026", "PANADERIA LA ESPIGA MADRID", "-2,80"]]),
      "myinvestor-cuenta",
    );
    expect(loadEntries(fresh)[0]).toMatchObject({
      categoryId: "cat_panes",
      categorySource: "RULE",
    });
    old.close();
    fresh.close();
  });

  it("no pisa un fichero que ya existe, ni sale de una base que no existe", () => {
    const taken = join(dir, "ya.sqlite");
    writeFileSync(taken, "algo");
    openDb(oldPath).close();
    expect(run(["--db", oldPath, "--nueva", taken])).toMatchObject({
      code: 1,
      err: [`Ya existe ${taken} y no lo piso.`],
    });
    expect(readFileSync(taken, "utf8")).toBe("algo");
    const missing = join(dir, "no-esta.sqlite");
    expect(run(["--db", missing, "--nueva", join(dir, "b.sqlite")])).toMatchObject({
      code: 1,
      err: [`No existe la base anterior: ${missing}`],
    });
  });

  it("lee la base de FINANZAS_DB_PATH si no se dice --db", async () => {
    await usedBook(oldPath);
    const newPath = join(dir, "nuevo.sqlite");
    expect(run(["--nueva", newPath], { FINANZAS_DB_PATH: oldPath }).code).toBe(0);
    expect(existsSync(newPath)).toBe(true);
  });

  it("uso incorrecto: ni --nueva ni --cambiar, o los dos", () => {
    expect(run([]).code).toBe(2);
    expect(run(["--cambiar", "--nueva", "x"]).code).toBe(2);
    expect(run(["--otra"]).code).toBe(2);
  });
});

describe("libro-nuevo --cambiar", () => {
  it("el nuevo ocupa el sitio y la anterior queda al lado, byte a byte", async () => {
    await usedBook(oldPath);
    const before = sha(oldPath);
    const { code, out } = run(["--db", oldPath, "--cambiar"]);
    expect(code).toBe(0);
    const kept = `${oldPath}.antes-de-libro-nuevo-${stamp(NOW)}`;
    expect(out[0]).toBe(
      `Libro nuevo en ${oldPath}. La base anterior está, sin cambios, en ${kept}.`,
    );
    expect(sha(kept)).toBe(before);
    const db = open(oldPath);
    expect(loadEntries(db)).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM rules").get()).toEqual({ n: 1 });
    db.close();
    // Una segunda vez en el mismo segundo no pisa la copia.
    expect(run(["--db", oldPath, "--cambiar"]).code).toBe(1);
    expect(sha(kept)).toBe(before);
  });

  it("con cambios a medio guardar (-wal) no hace nada", async () => {
    await usedBook(oldPath);
    writeFileSync(`${oldPath}-wal`, "x");
    const before = sha(oldPath);
    const { code, err } = run(["--db", oldPath, "--cambiar"]);
    expect(code).toBe(1);
    expect(err[0]).toMatch(/Para antes el servidor/);
    expect(sha(oldPath)).toBe(before);
  });
});
