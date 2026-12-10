// Ejecuta un comando con el JDK 17 y el SDK de Android sin tocar el JAVA_HOME global.
// Uso: node scripts/with-jdk17.mjs <comando...>   ("gradlew ..." se ejecuta dentro de android/)
// JDK: FINANZAS_JDK17_HOME o el primer jdk-17* de %LOCALAPPDATA%\Programs\Java.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const appDir = resolve(import.meta.dirname, "..");
const localAppData = process.env.LOCALAPPDATA ?? "";

function findJdk17() {
  if (process.env.FINANZAS_JDK17_HOME) return process.env.FINANZAS_JDK17_HOME;
  const javaDir = join(localAppData, "Programs", "Java");
  if (!existsSync(javaDir)) return undefined;
  const jdk = readdirSync(javaDir).find((name) => name.startsWith("jdk-17"));
  return jdk ? join(javaDir, jdk) : undefined;
}

const jdk = findJdk17();
if (!jdk) {
  console.error("No encuentro el JDK 17. Define FINANZAS_JDK17_HOME con su ruta.");
  process.exit(1);
}

const env = { ...process.env, JAVA_HOME: jdk };
env.ANDROID_HOME ??= join(localAppData, "Android", "Sdk");

let [command, ...args] = process.argv.slice(2);
let cwd = appDir;
if (command === "gradlew") {
  cwd = join(appDir, "android");
  command = `"${join(cwd, process.platform === "win32" ? "gradlew.bat" : "gradlew")}"`;
}
if (!command) {
  console.error("Falta el comando a ejecutar.");
  process.exit(1);
}

const result = spawnSync(command, args, { cwd, env, stdio: "inherit", shell: true });
process.exit(result.status ?? 1);
