import { mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Medidas de fluidez (encargo 005, P6). Fuera de `pnpm e2e` y de la CI: se lanzan a mano con
// `pnpm --filter @finanzas/web medir`. Dos fuentes de datos:
//  - por defecto, el servidor de pruebas del panel (datos inventados de 12 meses, token de prueba);
//  - con `MEDIR_REAL=1`, el servidor de casa en 127.0.0.1:8787 y un perfil de Chrome persistente
//    donde el usuario pega su token una vez (ver procedimiento-pc.md).
const real = process.env.MEDIR_REAL === "1";
const apiPort = real ? 8787 : 18788;
const previewPort = 14173;

process.env.E2E_PANEL_PORT = String(apiPort);
process.env.E2E_TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
process.env.MEDIR_API = `http://127.0.0.1:${apiPort}`;
process.env.MEDIR_PERFIL = real
  ? join(homedir(), ".finanzas", "medidas-web", "perfil")
  : mkdtempSync(join(tmpdir(), "finanzas-medir-"));
process.env.MEDIR_URL = `http://127.0.0.1:${previewPort}`;

export default defineConfig({
  testDir: "e2e/medidas",
  testMatch: "*.medida.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 15 * 60_000,
  reporter: "list",
  use: { baseURL: process.env.MEDIR_URL },
  webServer: [
    ...(real
      ? []
      : [
          {
            command: "node e2e/start-panel-server.mjs",
            url: `http://127.0.0.1:${apiPort}/health`,
            reuseExistingServer: false,
            timeout: 60_000,
          },
        ]),
    {
      command: `vite preview --host 127.0.0.1 --port ${previewPort} --strictPort`,
      url: `http://127.0.0.1:${previewPort}/`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
