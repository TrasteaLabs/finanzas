/** `pnpm run avisos --ensayo` (encargo 008, P2; H15): solo recuentos, la base no cambia. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openAlertsDb } from "../alerts/test-support";
import { main } from "./alerts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "avisos-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(args: string[], env: Record<string, string | undefined> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => "2026-11-15T12:00:00.000Z",
    env,
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("avisos --ensayo", () => {
  it("sin --ensayo explica el uso y sale con 2", () => {
    const r = run([]);
    expect(r.code).toBe(2);
    expect(r.err).toMatch(/Solo hay modo ensayo/);
    expect(r.err).toMatch(/Uso:/);
  });

  it("una opción desconocida o --meses fuera de rango salen con 2", () => {
    expect(run(["--ensayo", "--nada"]).code).toBe(2);
    for (const meses of ["0", "13", "x", "1.5"]) {
      const r = run(["--ensayo", "--meses", meses, "--db", join(dir, "a.sqlite")]);
      expect(r.code).toBe(2);
      expect(r.err).toMatch(/--meses/);
    }
  });

  it("sobre una base con libro imprime un recuento por mes y la media, sin importes ni nombres", () => {
    const { db } = openAlertsDb();
    const path = join(dir, "copia.sqlite");
    db.exec(`VACUUM INTO '${path.replaceAll("\\", "/")}'`);
    db.close();
    const r = run(["--ensayo", "--meses", "3", "--db", path]);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Ensayo de 3 meses hasta 2026-11-15/);
    expect(r.out).toMatch(/2026-09/);
    expect(r.out).toMatch(/2026-11/);
    expect(r.out).toMatch(/Notificaciones al mes \(de media\): \d+\.\d/);
    expect(r.out).toMatch(/No recorre: MILESTONE/);
    expect(r.out).not.toMatch(/MOVITEL|LUZ|GIMNASIO|€/i);
    // No apunta nada: la base queda sin avisos.
    const check = new DatabaseSync(path);
    expect(check.prepare("SELECT COUNT(*) AS n FROM alerts").get()).toEqual({ n: 0 });
    check.close();
  });

  it("la ruta de la base sale de FINANZAS_DB_PATH si no se da --db", () => {
    const r = run(["--ensayo", "--meses", "1"], { FINANZAS_DB_PATH: join(dir, "vacia.sqlite") });
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Notificaciones al mes \(de media\): 0\.0/);
  });

  it("si la base no se puede abrir, sale con 1 y lo dice", () => {
    const r = run(["--ensayo", "--db", dir]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^Error: /);
  });
});
