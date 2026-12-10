/**
 * Copias de seguridad de la base (fase 2, paquete 2e). Es el programa del contenedor `backup`:
 *
 *   daemon            (por defecto) cada hora mira si la última copia tiene más de 23 h y, si
 *                     es así, hace otra: el PC no está siempre encendido a la misma hora
 *   run-once          hace una copia ahora y sale
 *   restore [nombre]  baja una copia de Drive y la comprueba (ver restore.mjs)
 *   apply             sustituye la base por la copia restaurada, con la API parada
 *
 * Cada copia: `VACUUM INTO` + `integrity_check`, se guardan las 14 últimas en /backups y se suben
 * con `rclone copy` a gdrive-crypt:finanzas (se cifran antes de salir de casa); en Drive se borran
 * las de más de 90 días. Si rclone falla, la copia local se queda y `run-once` sale con código 1;
 * `daemon` vuelve a intentar la subida cada hora.
 */
import {
  configFromEnv,
  createLocalBackup,
  isDue,
  listDir,
  makeRclone,
  upload,
} from "./backup-lib.mjs";
import { apply, printStats, restore } from "./restore.mjs";

const CHECK_EVERY_MS = 60 * 60 * 1000;
const MAX_AGE_MS = 23 * 60 * 60 * 1000;

const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
const fail = (line) => console.error(`${new Date().toISOString()} ERROR ${line}`);

const config = configFromEnv(process.env);
const rclone = makeRclone(config.rcloneConfigSrc);

/** Copia local y subida. 0 si todo fue bien; 1 si falló algo (la copia local, si se hizo, queda). */
function runOnce() {
  let file;
  try {
    file = createLocalBackup(config, new Date());
  } catch (error) {
    fail(error.message);
    return 1;
  }
  log(`Copia local: ${file} (integrity_check ok)`);
  if (!upload(config, rclone)) {
    fail(`No se pudo subir a ${config.remote}. La copia local se queda en ${file}.`);
    return 1;
  }
  log(`Subida a ${config.remote}`);
  return 0;
}

async function daemon() {
  process.once("SIGTERM", () => process.exit(0));
  log(`Copias cada día; se comprueba cada hora. Destino: ${config.remote}`);
  // Al arrancar se intenta subir siempre: la última subida pudo fallar antes de un reinicio.
  let pendingUpload = true;
  for (;;) {
    try {
      if (isDue(listDir(config.backupDir), new Date(), MAX_AGE_MS)) {
        const file = createLocalBackup(config, new Date());
        log(`Copia local: ${file} (integrity_check ok)`);
        pendingUpload = true;
      }
      if (pendingUpload) {
        pendingUpload = !upload(config, rclone);
        if (pendingUpload) fail(`No se pudo subir a ${config.remote}; se reintenta en una hora.`);
        else log(`Subida a ${config.remote}`);
      }
    } catch (error) {
      fail(error.message);
    }
    await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
  }
}

const [command = "daemon", arg] = process.argv.slice(2);
switch (command) {
  case "daemon":
    await daemon();
    break;
  case "run-once":
    process.exitCode = runOnce();
    break;
  case "restore":
    try {
      const restored = restore(config, rclone, arg, log);
      log("--stats de la copia restaurada:");
      process.exitCode = printStats(restored);
    } catch (error) {
      fail(error.message);
      process.exitCode = 1;
    }
    break;
  case "apply":
    try {
      apply(config, log);
    } catch (error) {
      fail(error.message);
      process.exitCode = 1;
    }
    break;
  default:
    console.error(`Orden desconocida: ${command}. Usa daemon, run-once, restore [nombre] o apply.`);
    process.exitCode = 2;
}
