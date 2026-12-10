/**
 * Prueba de humo del servidor empaquetado (criterio de salida de 2a, también en CI):
 *
 *   pnpm --filter @finanzas/api build && node scripts/smoke-api.mjs
 *
 * Arranca `apps/api/dist/server.js` con un token de prueba, una base temporal y un puerto libre;
 * comprueba `/health` 200 y `/api/accounts` 401 sin token y 200 con él. Código 0 si todo va bien.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const serverJs = join(root, "apps", "api", "dist", "server.js");
if (!existsSync(serverJs)) {
  console.error(`No existe ${serverJs}: ejecuta antes pnpm --filter @finanzas/api build`);
  process.exit(1);
}

const freePort = () =>
  new Promise((ok, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => ok(port));
    });
  });

const port = await freePort();
const token = randomBytes(32).toString("hex");
const dir = mkdtempSync(join(tmpdir(), "finanzas-smoke-"));
const base = `http://127.0.0.1:${port}`;

const child = spawn(process.execPath, [serverJs], {
  cwd: root,
  env: {
    ...process.env,
    FINANZAS_TOKEN: token,
    FINANZAS_PORT: String(port),
    FINANZAS_HOST: "127.0.0.1",
    FINANZAS_DB_PATH: join(dir, "smoke.sqlite"),
  },
  stdio: ["ignore", "inherit", "inherit"],
});

const failures = [];
const expectStatus = async (path, status, headers = {}) => {
  const res = await fetch(base + path, { headers });
  const ok = res.status === status;
  console.log(`${ok ? "OK " : "MAL"} ${path} → ${res.status} (esperado ${status})`);
  if (!ok) failures.push(path);
  return res;
};

try {
  const deadline = Date.now() + 15_000;
  let up = false;
  while (!up && Date.now() < deadline) {
    if (child.exitCode !== null)
      throw new Error(`el servidor terminó con código ${child.exitCode}`);
    try {
      up = (await fetch(`${base}/health`)).ok;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  if (!up) throw new Error("el servidor no respondió a /health en 15 s");

  const health = await (await expectStatus("/health", 200)).json();
  if (health.ok !== true || typeof health.schemaVersion !== "number") {
    failures.push("/health (cuerpo)");
  }
  await expectStatus("/api/accounts", 401);
  await expectStatus("/api/accounts", 200, { authorization: `Bearer ${token}` });
  await expectStatus("/api/no-existe", 404, { authorization: `Bearer ${token}` });
} catch (error) {
  failures.push(error.message);
  console.error(`Error: ${error.message}`);
} finally {
  child.kill();
  await new Promise((r) => (child.exitCode !== null ? r() : child.once("exit", r)));
  rmSync(dir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`Smoke del servidor: ${failures.length} fallo(s)`);
  process.exit(1);
}
console.log("Smoke del servidor: todo bien");
