/**
 * Piezas de las copias de seguridad (fase 2, paquete 2e) que comparten `backup.mjs` y
 * `restore.mjs`. Corren en el contenedor `backup` (Node + rclone). Pruebas: `node --test "infra/*.test.mjs"`.
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** `finanzas-AAAAMMDD-HHMMSS.sqlite` (UTC): ordenar por nombre es ordenar por fecha. */
export const BACKUP_PATTERN = /^finanzas-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.sqlite$/;
/** Filtro de rclone equivalente a `BACKUP_PATTERN` (solo en la raíz del remoto). */
export const RCLONE_FILTER = ["--include", "/finanzas-*.sqlite"];
/** Nombre de la copia bajada por `restore`, dentro de la carpeta de copias. */
export const RESTORED_NAME = "restaurada.sqlite";

export const DEFAULTS = {
  dbPath: "/data/finanzas.sqlite",
  backupDir: "/backups",
  remote: "gdrive-crypt:finanzas",
  rcloneConfigSrc: "/config/rclone/rclone.conf",
  keepLocal: 14,
  keepRemoteDays: 90,
};

/** Configuración desde variables de entorno (las pone la imagen; se pueden cambiar). */
export function configFromEnv(env) {
  return {
    dbPath: env.FINANZAS_DB_PATH || DEFAULTS.dbPath,
    backupDir: env.BACKUP_DIR || DEFAULTS.backupDir,
    remote: env.RCLONE_REMOTE || DEFAULTS.remote,
    rcloneConfigSrc: env.RCLONE_CONFIG_SRC || DEFAULTS.rcloneConfigSrc,
    keepLocal: DEFAULTS.keepLocal,
    keepRemoteDays: DEFAULTS.keepRemoteDays,
  };
}

export function backupName(date) {
  const stamp = date.toISOString().replace(/[-:]/g, "").slice(0, 15).replace("T", "-");
  return `finanzas-${stamp}.sqlite`;
}

/** Instante de una copia según su nombre; `undefined` si el nombre no es de una copia. */
export function backupTime(name) {
  const m = BACKUP_PATTERN.exec(name);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m.map(Number);
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s));
}

/** Las copias de una lista de nombres, de la más antigua a la más reciente. */
export function backupsOf(names) {
  return names.filter((n) => BACKUP_PATTERN.test(n)).sort();
}

export function latestBackup(names) {
  return backupsOf(names).at(-1);
}

/** Las copias que sobran para quedarse con las `keep` más recientes. */
export function toPrune(names, keep) {
  const backups = backupsOf(names);
  return backups.slice(0, Math.max(0, backups.length - keep));
}

/** ¿Toca copia? Sí si no hay ninguna o la última tiene al menos `maxAgeMs`. */
export function isDue(names, now, maxAgeMs) {
  const latest = latestBackup(names);
  if (latest === undefined) return true;
  return now.getTime() - backupTime(latest).getTime() >= maxAgeMs;
}

export function listDir(dir) {
  return existsSync(dir) ? readdirSync(dir) : [];
}

/** Resultado de `PRAGMA integrity_check` en una línea: `"ok"` si la base está sana. */
export function integrityCheck(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = db.prepare("PRAGMA integrity_check").all();
    return rows.map((r) => r.integrity_check).join("; ");
  } finally {
    db.close();
  }
}

/**
 * Copia coherente de la base con `VACUUM INTO` (vale aunque la API esté escribiendo: copia una
 * instantánea de una transacción de lectura), la comprueba con `integrity_check` y deja solo las
 * `keepLocal` copias más recientes. Devuelve la ruta de la copia nueva. Si algo falla, lanza y no
 * deja copia a medias.
 */
export function createLocalBackup({ dbPath, backupDir, keepLocal }, now) {
  if (!existsSync(dbPath)) throw new Error(`No existe la base ${dbPath}: no hay nada que copiar.`);
  mkdirSync(backupDir, { recursive: true });
  // Restos de una copia cortada a medias (un `docker stop` durante el VACUUM): no se podan solos.
  for (const name of listDir(backupDir)) {
    if (name.endsWith(".partial")) rmSync(join(backupDir, name), { force: true });
  }
  const target = join(backupDir, backupName(now));
  const partial = `${target}.partial`;

  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("VACUUM INTO ?").run(partial);
  } finally {
    db.close();
  }

  const check = integrityCheck(partial);
  if (check !== "ok") {
    rmSync(partial, { force: true });
    throw new Error(`La copia no pasa integrity_check: ${check}`);
  }
  renameSync(partial, target);
  for (const old of toPrune(listDir(backupDir), keepLocal)) rmSync(join(backupDir, old));
  return target;
}

/**
 * Ejecuta rclone con una copia de `rclone.conf`: el original se monta de solo lectura y rclone
 * quiere reescribirlo cuando renueva el acceso a Google Drive. Devuelve `{ status, stdout }`;
 * `stdout` solo si `capture`, si no la salida va a la consola.
 */
export function makeRclone(configSrc, bin = "rclone") {
  return (args, { capture = false } = {}) => {
    if (!existsSync(configSrc)) {
      console.error(
        `No existe ${configSrc}: configura rclone (infra/README.md, "Copias de seguridad").`,
      );
      return { status: 1, stdout: "" };
    }
    const config = join(tmpdir(), "rclone.conf");
    copyFileSync(configSrc, config);
    chmodSync(config, 0o600);
    const result = spawnSync(bin, ["--config", config, ...args], {
      stdio: ["ignore", capture ? "pipe" : "inherit", "inherit"],
      encoding: "utf8",
    });
    rmSync(config, { force: true });
    if (result.error) console.error(`No se pudo ejecutar rclone: ${result.error.message}`);
    return { status: result.status ?? 1, stdout: result.stdout ?? "" };
  };
}

/**
 * Sube a Drive las copias locales que falten (cifradas por el remoto `crypt`) y borra allí las de
 * más de `keepRemoteDays` días. `true` si las dos cosas fueron bien.
 */
export function upload({ backupDir, remote, keepRemoteDays }, rclone) {
  const maxAge = `${keepRemoteDays}d`;
  const copied = rclone(["copy", backupDir, remote, ...RCLONE_FILTER, "--max-age", maxAge]);
  if (copied.status !== 0) return false;
  const pruned = rclone(["delete", remote, ...RCLONE_FILTER, "--min-age", maxAge]);
  return pruned.status === 0;
}
