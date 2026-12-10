/**
 * Arranca el servidor empaquetado para el E2E: base temporal, token de prueba y el manifiesto
 * de los fixtures inventados. Lo lanza Playwright (`webServer`); al terminar borra la base.
 * Requiere `apps/api/dist/server.js` y `apps/web/dist` ya construidos (script `pnpm e2e`).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..", "..", "..");
const serverJs = join(root, "apps", "api", "dist", "server.js");
if (!existsSync(serverJs) || !existsSync(join(root, "apps", "web", "dist", "index.html"))) {
  console.error("Falta construir api y web: usa `pnpm e2e` desde la raíz.");
  process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), "finanzas-e2e-"));

// Manifiesto inventado que además acepta `sintetico.csv` (formato MyInvestor, sin `parsers`) en
// `bbva-personal`: con él el recorrido produce una pareja dudosa borrador ↔ banco (fase 3g).
const manifest = JSON.parse(
  readFileSync(join(root, "fixtures", "inventados", "manifest.json"), "utf8"),
);
manifest.accounts = manifest.accounts.map((a) => {
  if (a.id !== "bbva-personal") return a;
  const { parsers: _parsers, ...rest } = a;
  return { ...rest, files: [...a.files, "sintetico.csv"] };
});
const manifestPath = join(dir, "manifest.json");
writeFileSync(manifestPath, JSON.stringify(manifest));
const child = spawn(process.execPath, [serverJs], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    FINANZAS_TOKEN: process.env.E2E_TOKEN,
    FINANZAS_PORT: process.env.E2E_PORT,
    FINANZAS_HOST: "127.0.0.1",
    FINANZAS_DB_PATH: join(dir, "e2e.sqlite"),
    FINANZAS_MANIFEST: manifestPath,
    // Reloj fijo, cerca de las notificaciones inventadas (2 y 3 nov): sin él, el aviso de
    // «contenido oculto en los últimos 30 días» deja de salir con el paso del tiempo.
    FINANZAS_TEST_NOW: "2026-11-07T07:02:00+01:00",
  },
});

const stop = () => {
  child.kill();
  rmSync(dir, { recursive: true, force: true });
};
child.on("exit", (code) => {
  rmSync(dir, { recursive: true, force: true });
  process.exit(code ?? 0);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, stop);
