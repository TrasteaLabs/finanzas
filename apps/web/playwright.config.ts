import { defineConfig } from "@playwright/test";

const port = 18787;
// El panel (encargo 002, P2) tiene su propio servidor: datos de 12 meses y reloj fijo.
const panelPort = 18788;
const token = "e2e-token-de-prueba-0123456789abcdef0123456789";
process.env.E2E_PORT = String(port);
process.env.E2E_PANEL_PORT = String(panelPort);
process.env.E2E_TOKEN = token;

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    {
      name: "web",
      testIgnore: [
        "avisos.spec.ts",
        "panel.spec.ts",
        "patrimonio.spec.ts",
        "recibos.spec.ts",
        "privado.spec.ts",
        "periodo.spec.ts",
        "objetivos.spec.ts",
        "flujo-csv.spec.ts",
        "recorrido-010.spec.ts",
      ],
      use: { baseURL: `http://127.0.0.1:${port}` },
    },
    {
      name: "panel",
      testMatch: [
        "avisos.spec.ts",
        "panel.spec.ts",
        "patrimonio.spec.ts",
        "recibos.spec.ts",
        "privado.spec.ts",
        "periodo.spec.ts",
        "objetivos.spec.ts",
        "flujo-csv.spec.ts",
        "recorrido-010.spec.ts",
      ],
      use: { baseURL: `http://127.0.0.1:${panelPort}` },
    },
  ],
  webServer: [
    {
      command: "node e2e/start-server.mjs",
      url: `http://127.0.0.1:${port}/health`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: "node e2e/start-panel-server.mjs",
      url: `http://127.0.0.1:${panelPort}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
