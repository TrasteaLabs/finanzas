import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

// Encargo 019, sin servidor: con la web abierta y recorrida, se para el servidor y se recarga. La
// web abre (service worker), enseña lo último con la banda y su hora, y apaga lo que escribe. Al
// volver el servidor, la banda se va sola. Este e2e arranca y para su propio servidor (la misma
// base de un arranque al otro), en un puerto aparte de los de `webServer`.

const PORT = 18796;
const BASE = `http://127.0.0.1:${PORT}`;
const TOKEN = "e2e-sin-servidor-0123456789abcdef0123456789";
const root = resolve(import.meta.dirname, "..", "..", "..");
const fixtures = join(root, "fixtures", "inventados");
const EXTRACTOS = [
  "Movimientos cuenta personal ES0099990001000000000001.xlsx",
  "Movimientos Mi Cuenta MyInvestor ES0099990002000000000003.csv",
];

const dir = mkdtempSync(join(tmpdir(), "finanzas-e2e-sin-servidor-"));
const manifestPath = join(dir, "manifest.json");
// Solo las dos cuentas cuyos extractos se importan: el panel pide todas las del manifiesto.
const base = JSON.parse(readFileSync(join(fixtures, "manifest.json"), "utf8"));
base.accounts = base.accounts.filter((a: { id: string }) =>
  ["bbva-personal", "myinvestor-cuenta"].includes(a.id),
);
writeFileSync(manifestPath, JSON.stringify(base));
let server: ChildProcess | null = null;

async function arrancar() {
  server = spawn(process.execPath, [join(root, "apps", "api", "dist", "server.js")], {
    cwd: root,
    stdio: "ignore",
    env: {
      ...process.env,
      FINANZAS_TOKEN: TOKEN,
      FINANZAS_PORT: String(PORT),
      FINANZAS_HOST: "127.0.0.1",
      FINANZAS_DB_PATH: join(dir, "e2e.sqlite"),
      FINANZAS_MANIFEST: manifestPath,
      FINANZAS_TEST_NOW: "2026-11-07T07:02:00+01:00",
      AI_PROVIDER: "none",
    },
  });
  for (let i = 0; i < 100; i++) {
    const ok = await fetch(`${BASE}/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("El servidor de este e2e no arranca");
}

async function parar() {
  const s = server;
  server = null;
  if (!s || s.exitCode !== null) return;
  await new Promise<void>((done) => {
    s.once("exit", () => done());
    s.kill();
  });
}

test.beforeAll(async () => {
  await arrancar();
  for (const name of EXTRACTOS) {
    const form = new FormData();
    form.append("file", new File([readFileSync(join(fixtures, name))], name));
    const r = await fetch(`${BASE}/api/imports`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}` },
      body: form,
    });
    expect(r.ok, name).toBe(true);
  }
});

test.afterAll(async () => {
  await parar();
  rmSync(dir, { recursive: true, force: true });
});

test("sin servidor la web abre con lo último, avisa y no deja escribir; al volver, se va la banda", async ({
  page,
}) => {
  await page.goto(`${BASE}/`);
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("link", { name: "Patrimonio" })).toBeVisible();
  // El service worker ya manda en la página (lo guarda todo delante en su instalación).
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null))
    .toBe(true);

  // Se recorre cada sección: cada lectura queda en la caja.
  for (const ruta of [
    "patrimonio",
    "recibos",
    "movimientos",
    "ajustes",
    "ajustes/plan",
    "inicio",
  ]) {
    await page.goto(`${BASE}/#/${ruta}`);
    await page.waitForLoadState("networkidle");
    // Ajustes carga sus apartados por separado: se espera a ellos antes de seguir.
    if (ruta === "ajustes") await expect(page.getByTestId("estado-avisos")).toBeVisible();
    if (ruta === "ajustes/plan")
      await expect(page.getByRole("region", { name: "Techo de gasto del mes" })).toBeVisible();
  }
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
  const saldo = await page.getByTestId("gasto-mes").innerText();
  await page.waitForTimeout(800); // la caja se escribe en IndexedDB cada medio segundo

  await parar();
  await page.reload();
  const banda = page.getByTestId("sin-conexion");
  await expect(banda).toHaveText(/^Sin conexión con el servidor\. Datos de hoy, \d\d:\d\d$/);
  // Lo de antes, tal cual: el mismo gasto del mes que con servidor.
  await expect.poll(() => page.getByTestId("gasto-mes").innerText()).toBe(saldo);

  // Ajustes, sin servidor: lo que escribe está apagado y dice por qué.
  await page.goto(`${BASE}/#/ajustes/plan`);
  const escribe = page.locator("button[title^='Sin conexión con el servidor']").first();
  await expect(escribe).toBeVisible();
  await expect(escribe).toBeDisabled();

  await arrancar();
  await page.getByRole("status").getByRole("button", { name: "Reintentar" }).click();
  await expect(banda).toHaveCount(0);
  await expect(page.locator("button[title^='Sin conexión con el servidor']")).toHaveCount(0);
});
