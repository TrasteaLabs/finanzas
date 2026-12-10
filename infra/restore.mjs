/**
 * Restaurar una copia de seguridad (fase 2, paquete 2e). Corre en el contenedor `backup`:
 *
 *   docker compose run --rm backup restore [nombre]   baja de Drive la copia (la última si no se
 *                                                     dice), la descifra y la comprueba
 *   docker compose stop api
 *   docker compose run --rm backup apply              pone la copia restaurada en lugar de la base
 *   docker compose start api
 *
 * `restore` deja la copia en /backups/restaurada.sqlite sin tocar la base viva e imprime su
 * `--stats` para compararlo. `apply` guarda la base anterior como
 * `finanzas.sqlite.antes-de-restaurar-AAAAMMDD-HHMMSS` (con fecha: un segundo `apply` no la pisa).
 * Código de salida: 0 bien; 1 fallo.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  backupName,
  integrityCheck,
  latestBackup,
  RCLONE_FILTER,
  RESTORED_NAME,
} from "./backup-lib.mjs";

const CLI = "/app/apps/api/dist/cli.js";

/** Baja y comprueba una copia. Devuelve la ruta local de la copia restaurada. */
export function restore({ backupDir, remote }, rclone, name, log) {
  let chosen = name;
  if (chosen === undefined) {
    const listing = rclone(["lsf", remote, "--files-only", ...RCLONE_FILTER], { capture: true });
    if (listing.status !== 0) throw new Error(`No se pudo listar ${remote}.`);
    chosen = latestBackup(listing.stdout.split("\n").map((l) => l.trim()));
    if (chosen === undefined) throw new Error(`No hay copias en ${remote}.`);
  }
  const target = join(backupDir, RESTORED_NAME);
  rmSync(target, { force: true });
  log(`Bajando ${remote}/${chosen}…`);
  if (rclone(["copyto", `${remote}/${chosen}`, target]).status !== 0) {
    throw new Error(`No se pudo bajar ${chosen}.`);
  }
  const check = integrityCheck(target);
  if (check !== "ok") {
    rmSync(target, { force: true });
    throw new Error(`La copia ${chosen} no pasa integrity_check: ${check}`);
  }
  log(`integrity_check: ok`);
  log(`Copia restaurada en ${target}`);
  return target;
}

/** `--stats` de una base con la CLI de la API (para compararlo con el de la base viva). */
export function printStats(dbPath) {
  const result = spawnSync(
    process.execPath,
    ["--disable-warning=ExperimentalWarning", CLI, "--stats", "--db", dbPath],
    { stdio: "inherit" },
  );
  return result.status ?? 1;
}

/** Pone la copia restaurada en lugar de la base. La API tiene que estar parada. */
export function apply({ backupDir, dbPath }, log, now = new Date()) {
  const source = join(backupDir, RESTORED_NAME);
  if (!existsSync(source)) {
    throw new Error(`No hay copia restaurada en ${source}: ejecuta antes "restore".`);
  }
  // Con la API en marcha la base tiene su fichero -wal; al pararla bien desaparece.
  if (existsSync(`${dbPath}-wal`)) {
    throw new Error(
      "La base parece abierta (existe su fichero -wal). Para antes la API: docker compose stop api. " +
        "Si sigue, arráncala y párala otra vez para que cierre bien.",
    );
  }
  const check = integrityCheck(source);
  if (check !== "ok") throw new Error(`La copia restaurada no pasa integrity_check: ${check}`);

  const incoming = `${dbPath}.restaurando`;
  copyFileSync(source, incoming);
  if (existsSync(dbPath)) {
    const stamp = backupName(now).replace(/^finanzas-|\.sqlite$/g, "");
    const previous = `${dbPath}.antes-de-restaurar-${stamp}`;
    renameSync(dbPath, previous);
    log(`Base anterior guardada como ${previous}`);
  }
  rmSync(`${dbPath}-shm`, { force: true });
  renameSync(incoming, dbPath);
  log(`Base sustituida por la copia restaurada. Arranca la API: docker compose start api`);
}
