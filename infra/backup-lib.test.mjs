/**
 * Pruebas de las copias de seguridad. No entran en `pnpm check` (Vitest solo mira los paquetes):
 * las corre el trabajo `docker` de la CI con `node --test "infra/*.test.mjs"`.
 */
import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, test } from "node:test";
import {
  backupName,
  backupTime,
  createLocalBackup,
  integrityCheck,
  isDue,
  latestBackup,
  makeRclone,
  RESTORED_NAME,
  toPrune,
  upload,
} from "./backup-lib.mjs";
import { apply, restore } from "./restore.mjs";

const HOUR = 60 * 60 * 1000;

describe("nombres de las copias", () => {
  test("backupName usa la hora UTC y se lee de vuelta con backupTime", () => {
    const at = new Date("2026-11-02T07:05:09.123Z");
    assert.equal(backupName(at), "finanzas-20261102-070509.sqlite");
    assert.equal(backupTime(backupName(at)).toISOString(), "2026-11-02T07:05:09.000Z");
  });

  test("backupTime ignora lo que no es una copia", () => {
    assert.equal(backupTime(RESTORED_NAME), undefined);
    assert.equal(backupTime("finanzas-20261102-070509.sqlite.partial"), undefined);
  });

  test("latestBackup y toPrune ordenan por fecha e ignoran otros ficheros", () => {
    const names = [
      "finanzas-20261103-000000.sqlite",
      RESTORED_NAME,
      "finanzas-20261101-000000.sqlite",
      "finanzas-20261102-000000.sqlite.partial",
      "finanzas-20261102-000000.sqlite",
    ];
    assert.equal(latestBackup(names), "finanzas-20261103-000000.sqlite");
    assert.deepEqual(toPrune(names, 2), ["finanzas-20261101-000000.sqlite"]);
    assert.deepEqual(toPrune(names, 14), []);
    assert.equal(latestBackup([RESTORED_NAME]), undefined);
  });

  test("isDue: sin copias, o con la última de hace 23 h o más", () => {
    const now = new Date("2026-11-02T12:00:00Z");
    assert.equal(isDue([], now, 23 * HOUR), true);
    assert.equal(isDue(["finanzas-20261102-000000.sqlite"], now, 23 * HOUR), false);
    assert.equal(isDue(["finanzas-20261101-130000.sqlite"], now, 23 * HOUR), true);
  });
});

describe("copias en disco", () => {
  let dir;
  let config;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "finanzas-backup-test-"));
    config = {
      dbPath: join(dir, "data", "finanzas.sqlite"),
      backupDir: join(dir, "backups"),
      remote: "gdrive-crypt:finanzas",
      keepLocal: 3,
      keepRemoteDays: 90,
    };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const makeDb = (rows) => {
    rmSync(join(dir, "data"), { recursive: true, force: true });
    mkdirSync(join(dir, "data"));
    const db = new DatabaseSync(config.dbPath);
    db.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (n INTEGER)");
    for (let i = 0; i < rows; i++) db.prepare("INSERT INTO t VALUES (?)").run(i);
    return db;
  };
  const count = (path) => {
    const db = new DatabaseSync(path, { readOnly: true });
    const { c } = db.prepare("SELECT count(*) AS c FROM t").get();
    db.close();
    return c;
  };

  test("copia con la base abierta (lo escrito en el WAL entra) y pasa integrity_check", () => {
    const live = makeDb(5);
    const file = createLocalBackup(config, new Date("2026-11-02T10:00:00Z"));
    live.close();
    assert.equal(file, join(config.backupDir, "finanzas-20261102-100000.sqlite"));
    assert.equal(integrityCheck(file), "ok");
    assert.equal(count(file), 5);
  });

  test("se quedan solo las keepLocal más recientes", () => {
    makeDb(1).close();
    for (let day = 1; day <= 5; day++) {
      createLocalBackup(config, new Date(`2026-11-0${day}T10:00:00Z`));
    }
    assert.deepEqual(readdirSync(config.backupDir).sort(), [
      "finanzas-20261103-100000.sqlite",
      "finanzas-20261104-100000.sqlite",
      "finanzas-20261105-100000.sqlite",
    ]);
  });

  test("borra los .partial de copias cortadas a medias", () => {
    makeDb(1).close();
    mkdirSync(config.backupDir);
    writeFileSync(join(config.backupDir, "finanzas-20261101-100000.sqlite.partial"), "a medias");
    createLocalBackup(config, new Date("2026-11-02T10:00:00Z"));
    assert.deepEqual(readdirSync(config.backupDir), ["finanzas-20261102-100000.sqlite"]);
  });

  test("sin base no hay copia", () => {
    assert.throws(() => createLocalBackup(config, new Date()), /No existe la base/);
  });

  test("si rclone falla, upload da false y la copia local se queda", () => {
    makeDb(1).close();
    const file = createLocalBackup(config, new Date("2026-11-02T10:00:00Z"));
    const calls = [];
    const failing = (args) => {
      calls.push(args[0]);
      return { status: 1, stdout: "" };
    };
    assert.equal(upload(config, failing), false);
    assert.deepEqual(calls, ["copy"]);
    assert.equal(existsSync(file), true);
  });

  test("upload copia y luego borra lo de más de 90 días en el remoto", () => {
    const calls = [];
    const ok = (args) => {
      calls.push(args);
      return { status: 0, stdout: "" };
    };
    assert.equal(upload(config, ok), true);
    assert.deepEqual(calls[0].slice(0, 3), ["copy", config.backupDir, config.remote]);
    assert.ok(calls[0].includes("--max-age") && calls[0].includes("90d"));
    assert.deepEqual(calls[1].slice(0, 2), ["delete", config.remote]);
    assert.ok(calls[1].includes("--min-age") && calls[1].includes("90d"));
  });

  test("makeRclone sin rclone.conf no ejecuta nada y da error", () => {
    const rclone = makeRclone(join(dir, "no-existe.conf"), "rclone-que-no-existe");
    assert.equal(rclone(["lsf", "x:"]).status, 1);
  });

  test("restore baja la última copia, la comprueba y apply la pone en su sitio", () => {
    makeDb(7).close();
    const remoteDir = join(dir, "remoto");
    mkdirSync(remoteDir);
    const older = createLocalBackup(config, new Date("2026-11-01T10:00:00Z"));
    const newer = createLocalBackup(config, new Date("2026-11-02T10:00:00Z"));
    copyFileSync(older, join(remoteDir, "finanzas-20261101-100000.sqlite"));
    copyFileSync(newer, join(remoteDir, "finanzas-20261102-100000.sqlite"));
    // Un rclone de mentira que entiende lsf y copyto sobre una carpeta local.
    const fake = (args, opts = {}) => {
      if (args[0] === "lsf") {
        return { status: 0, stdout: opts.capture ? readdirSync(remoteDir).join("\n") : "" };
      }
      if (args[0] === "copyto") {
        copyFileSync(join(remoteDir, args[1].split("/").at(-1)), args[2]);
        return { status: 0, stdout: "" };
      }
      return { status: 1, stdout: "" };
    };
    const restored = restore(config, fake, undefined, () => {});
    assert.equal(restored, join(config.backupDir, RESTORED_NAME));
    assert.equal(count(restored), 7);

    makeDb(2).close();
    writeFileSync(`${config.dbPath}-wal`, "");
    assert.throws(() => apply(config, () => {}), /docker compose stop api/);
    rmSync(`${config.dbPath}-wal`);
    apply(config, () => {}, new Date("2026-11-03T10:00:00Z"));
    assert.equal(count(config.dbPath), 7);
    assert.equal(count(`${config.dbPath}.antes-de-restaurar-20261103-100000`), 2);
    // Un segundo apply no pisa la base guardada por el primero.
    apply(config, () => {}, new Date("2026-11-03T11:00:00Z"));
    assert.equal(count(`${config.dbPath}.antes-de-restaurar-20261103-100000`), 2);
    assert.equal(count(`${config.dbPath}.antes-de-restaurar-20261103-110000`), 7);
  });
});
