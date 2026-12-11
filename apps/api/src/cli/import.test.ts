import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../db/db";
import { createAccount } from "../setup/accounts";
import { type Io, main } from "./import";

let dir: string;
let out: string[];
let err: string[];

const io = (env: Record<string, string | undefined> = {}): Io => ({
  out: (l) => out.push(l),
  err: (l) => err.push(l),
  now: () => "2026-11-01T10:00:00.000Z",
  env,
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "finanzas-cli-"));
  out = [];
  err = [];
  writeFileSync(
    join(dir, "manifest.json"),
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: "inv",
          name: "Inversión",
          openingDate: "2026-01-01",
          openingBalanceCents: 10000,
          openingSource: { kind: "independent", note: "prueba" },
          files: ["inv.csv"],
        },
      ],
    }),
  );
  writeFileSync(
    join(dir, "inv.csv"),
    "Fecha de operación;Fecha de valor;Concepto;Importe;Divisa\r\n10/01/2026;10/01/2026;X;-5;EUR\r\n",
  );
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const common = () => ["--db", join(dir, "f.sqlite"), "--manifest", join(dir, "manifest.json")];
const saldos = (cents: number) => {
  writeFileSync(
    join(dir, "saldos.json"),
    JSON.stringify({ "inv.csv": { fecha: "2026-01-31", saldoCents: cents } }),
  );
  return join(dir, "saldos.json");
};

describe("CLI de importación", () => {
  it("importa un fichero, muestra el saldo y --stats cuenta los asientos", () => {
    expect(main([join(dir, "inv.csv"), "--account", "inv", ...common()], io())).toBe(0);
    expect(out).toContain("  inv: 1 nuevos, 0 repetidos, 0 ignorados");
    expect(out).toContain("  inv: 95,00 €");

    out = [];
    expect(main(["--stats", ...common()], io())).toBe(0);
    expect(out).toContain("asientos: 1");
    expect(out).toContain("  inv: 1 asientos");
  });

  it("repetir la importación lo avisa y no cambia --stats", () => {
    const run = () => main([join(dir, "inv.csv"), ...common()], io());
    expect(run()).toBe(0);
    out = [];
    expect(run()).toBe(0);
    expect(out[0]).toMatch(/ya importado antes/);
    expect(out).toContain("  inv: 0 nuevos, 1 repetidos, 0 ignorados");
    out = [];
    main(["--stats", ...common()], io());
    expect(out).toContain("asientos: 1");
  });

  it("--verify sale con 0 si cuadra y con 1 si no", () => {
    main([join(dir, "inv.csv"), ...common()], io());
    out = [];
    expect(main(["--verify", saldos(9500), ...common()], io())).toBe(0);
    expect(out).toContain("OK        inv: 95,00 € a 2026-01-31");
    expect(out.at(-1)).toBe("Todos los saldos coinciden.");

    out = [];
    expect(main(["--verify", saldos(9499), ...common()], io())).toBe(1);
    expect(out.join("\n")).toMatch(
      /DESCUADRE inv: calculado 95,00 €, real 94,99 €.*diferencia 0,01 €/,
    );
    expect(out.at(-1)).toBe("Hay saldos que no cuadran.");
  });

  it("--verify avisa de lo que falta: cuenta sin importar y cuenta sin saldo real", () => {
    expect(main(["--verify", saldos(9500), ...common()], io())).toBe(1);
    expect(out.join("\n")).toMatch(/sin importar/);
    writeFileSync(join(dir, "vacio.json"), "{}");
    out = [];
    expect(main(["--verify", join(dir, "vacio.json"), ...common()], io())).toBe(1);
    expect(out.join("\n")).toMatch(/SIN SALDO REAL inv/);
  });

  it("--verify enseña las cuentas excluidas con su motivo", () => {
    const path = join(dir, "manifest.json");
    const m = JSON.parse(readFileSync(path, "utf8"));
    m.accounts.push({
      id: "pias",
      name: "PIAS",
      openingDate: "2026-01-01",
      openingBalanceCents: 0,
      openingSource: { kind: "unknown", note: "no se conoce" },
      excludeFromVerify: { reason: "es una valoración" },
      files: ["pias.xlsx"],
    });
    writeFileSync(path, JSON.stringify(m));
    main([join(dir, "inv.csv"), ...common()], io());
    out = [];
    expect(main(["--verify", saldos(9500), ...common()], io())).toBe(0);
    expect(out).toContain("EXCLUIDA  pias: es una valoración");
  });

  it("usa FINANZAS_DB_PATH y FINANZAS_MANIFEST si no hay --db ni --manifest, y falla con código 1 ante un error", () => {
    const env = {
      FINANZAS_DB_PATH: join(dir, "env.sqlite"),
      FINANZAS_MANIFEST: join(dir, "manifest.json"),
    };
    expect(main([join(dir, "inv.csv")], io(env))).toBe(0);
    expect(out).toContain("  inv: 1 nuevos, 0 repetidos, 0 ignorados");
    out = [];
    expect(main(["--stats"], io(env))).toBe(0);
    expect(out).toContain("asientos: 1");
    expect(main([join(dir, "no-existe.csv")], io(env))).toBe(1);
    expect(err.join("\n")).toMatch(/^Error: /m);
  });

  it("con FINANZAS_MANIFEST apuntando a un fichero que no existe, importa a las cuentas de la web (019)", () => {
    const dbPath = join(dir, "web.sqlite");
    const db = openDb(dbPath);
    createAccount(
      db,
      {
        template: "myinvestor",
        name: "MyInvestor",
        type: "ASSET",
        opening: { kind: "CUTOFF", balanceAsOf: "2025-12-31", balanceCents: 0 },
      },
      { now: "2026-11-01T10:00:00.000Z", today: "2026-11-01" },
    );
    db.close();
    const env = { FINANZAS_DB_PATH: dbPath, FINANZAS_MANIFEST: join(dir, "apartado.json") };
    expect(main([join(dir, "inv.csv"), "--account", "myinvestor-cuenta"], io(env))).toBe(0);
    expect(out).toContain("  myinvestor-cuenta: 1 nuevos, 0 repetidos, 0 ignorados");
    expect(err.join("\n")).toContain("se sigue sin manifiesto");
  });

  it("--db y --manifest mandan sobre las variables de entorno", () => {
    const env = {
      FINANZAS_DB_PATH: join(dir, "otra.sqlite"),
      FINANZAS_MANIFEST: join(dir, "no-existe.json"),
    };
    expect(main([join(dir, "inv.csv"), ...common()], io(env))).toBe(0);
    out = [];
    expect(main(["--stats", "--db", join(dir, "f.sqlite")], io(env))).toBe(0);
    expect(out).toContain("asientos: 1");
  });

  it("una base de la fase 1 da un error que pide borrarla y reimportar", () => {
    const path = join(dir, "v1.sqlite");
    const old = new DatabaseSync(path);
    old.exec("PRAGMA user_version = 1");
    old.close();
    expect(main(["--stats", "--db", path], io())).toBe(1);
    expect(err.join("\n")).toMatch(/fase 1.*Bórrala y vuelve a importar/);
  });

  it("devuelve 2 ante un uso incorrecto", () => {
    expect(main([], io())).toBe(2);
    expect(main(["a.csv", "--stats"], io())).toBe(2);
    expect(main(["a.csv", "b.csv"], io())).toBe(2);
    expect(main(["--no-existe"], io())).toBe(2);
    expect(err.join("\n")).toMatch(/Uso:/);
  });

  it("--simplify-categories ensaya con --dry-run sin guardar y después aplica", () => {
    const db = ["--db", join(dir, "f.sqlite")];
    expect(main(["--stats", ...db], io())).toBe(0);
    const raw = new DatabaseSync(join(dir, "f.sqlite"));
    raw.exec(
      "INSERT INTO categories (id, name, kind, parent_id, color) VALUES ('gasolina', 'Gasolina', 'EXPENSE', 'transporte', '#123456')",
    );
    raw.close();
    out = [];
    expect(main(["--simplify-categories", "--dry-run", ...db], io())).toBe(0);
    expect(out.join("\n")).toMatch(
      /Ensayo[\s\S]*fusionada {2}Gasolina → Transporte: 0 movimientos/,
    );
    out = [];
    expect(main(["--simplify-categories", ...db], io())).toBe(0);
    expect(out.join("\n")).toMatch(/fusionada {2}Gasolina → Transporte/);
    out = [];
    expect(main(["--simplify-categories", ...db], io())).toBe(0);
    expect(out.join("\n")).toMatch(/Nada que cambiar/);
    expect(main(["--dry-run", ...db], io())).toBe(2);
  });
});
