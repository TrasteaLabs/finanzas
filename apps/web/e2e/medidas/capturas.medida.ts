import { resolve } from "node:path";
import { chromium, expect, type Page, test } from "@playwright/test";

// Encargo 005, P8 (H9): capturas de Inicio, «Por decidir» y el panel de un grupo a 450 × 900, en claro y
// en oscuro, con los datos inventados del servidor de pruebas. `CAPTURA=antes|despues` pone el
// sufijo del nombre. Se lanzan con `pnpm --filter @finanzas/web capturas`.

const FASE = process.env.CAPTURA;
const TOKEN = process.env.E2E_TOKEN ?? "";
const canal = process.env.MEDIR_CANAL ?? "chrome";
const CARPETA = resolve(import.meta.dirname, "../capturas/medidas");

const MODOS = [
  { scheme: "light", nombre: "claro" },
  { scheme: "dark", nombre: "oscuro" },
] as const;

async function quieta(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

test("capturas de la web a 450 × 900", async () => {
  test.skip(FASE !== "antes" && FASE !== "despues", "Usa CAPTURA=antes o CAPTURA=despues");
  const navegador = await chromium.launch({
    ...(canal === "chromium" ? {} : { channel: canal }),
  });
  try {
    for (const modo of MODOS) {
      const contexto = await navegador.newContext({
        viewport: { width: 450, height: 900 },
        colorScheme: modo.scheme,
        ...(process.env.MEDIR_URL ? { baseURL: process.env.MEDIR_URL } : {}),
      });
      const page = await contexto.newPage();
      const guardar = async (pantalla: string) => {
        await quieta(page);
        await page.screenshot({
          path: resolve(CARPETA, `web-${pantalla}-${modo.nombre}-${FASE}.png`),
          animations: "disabled",
        });
      };
      await page.goto("/");
      await page.getByLabel("Token de acceso").fill(TOKEN);
      await page.getByRole("button", { name: "Entrar" }).click();
      await expect(page.getByRole("region", { name: "Saldo total" })).toBeVisible({
        timeout: 30_000,
      });
      await page.waitForTimeout(800);
      await guardar("inicio");

      await page.goto("/#/movimientos?decidir=1");
      await expect(page.getByRole("region", { name: "Por decidir" })).toBeVisible();
      await page.waitForTimeout(800);
      await guardar("por-decidir");

      await page.goto("/#/inicio");
      await expect(page.locator(".grupos button").first()).toBeVisible();
      await page.locator(".grupos button").first().click();
      await page.getByRole("dialog").waitFor();
      await page.waitForTimeout(600);
      await guardar("panel-grupo");
      await contexto.close();
    }
  } finally {
    await navegador.close();
  }
});
