import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";

// Encargo 010, P4 (H22): el recorrido completo, solo con teclado y en una pasada, sobre el servidor
// del panel (libro inventado, reloj fijo en el sábado 7 nov 2026): modo privado → mes de nómina →
// objetivo y apartar → techo → CSV (013: mes, cuenta común y techo viven en Ajustes; el flujo, en `#/mes`). Al terminar deja ajustes y objetivos como estaban.

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const IMPORTE = /\d[\d.]*,\d{2}\s?€|\d\s?€/;

async function pulsar(
  page: Page,
  name: string | RegExp,
  role: "button" | "link" = "button",
  exact = false,
) {
  const target = page.getByRole(role, { name, exact });
  if (role === "link") {
    // Un enlace del raíl puede re-pintarse (insignia de avisos) entre el foco y el Enter cuando la
    // máquina va cargada: se repite hasta que la dirección cambia de verdad.
    const href = (await target.getAttribute("href")) ?? "";
    await expect(async () => {
      await target.focus();
      await expect(target).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`${href.replace(/[/#?]/gu, "\\$&")}$`), {
        timeout: 1000,
      });
    }).toPass();
    return;
  }
  await target.focus();
  await expect(target).toBeFocused();
  await page.keyboard.press("Enter");
}

test.afterAll(async ({ request }) => {
  const plan = await (await request.get("/api/plan", { headers: AUTH })).json();
  for (const g of plan.goals as { id: string }[]) {
    await request.delete(`/api/goals/${g.id}`, { headers: AUTH });
  }
  await request.put("/api/settings/app", {
    headers: AUTH,
    data: { monthStart: "DAY_1", sharedAccountId: null, spendCap: { on: false, cents: null } },
  });
});

test("modo privado, mes de nómina, objetivo, techo y CSV en una pasada", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByLabel("Token de acceso").press("Enter");
  await expect(page.getByTestId("gasto-mes")).toBeVisible();

  // 1. Modo privado: ningún importe a la vista; se quita para seguir.
  await pulsar(page, "Ocultar importes");
  await expect(page.locator("body")).not.toContainText(IMPORTE);
  await expect(page.getByTestId("gasto-mes")).toContainText("•••• €");
  await pulsar(page, "Mostrar importes");
  await expect(page.locator("body")).toContainText(IMPORTE);

  // 2. Mes de nómina, en Ajustes: «Ahora» pasa a llevar el rango.
  await pulsar(page, "Ajustes", "link");
  await pulsar(page, /^El mes y el techo/, "link");
  const grupo = page.getByRole("region", { name: "El mes empieza" });
  const cobro = grupo.getByRole("radio", { name: "El día que cobro" });
  await expect(grupo).toBeVisible();
  await cobro.focus();
  await expect(cobro).toBeFocused();
  await page.keyboard.press("Space");
  await expect(cobro).toBeChecked();
  await expect(grupo.getByTestId("mes-resultante")).toContainText(/^Ahora: Noviembre · .* – /);

  // 3. Cuenta común, un objetivo y apartar (también en Ajustes).
  const comun = page.getByTestId("cuenta-comun");
  await pulsar(page, "Elegir mi cuenta común");
  await expect(page.getByRole("dialog", { name: "Elegir mi cuenta común" })).toBeVisible();
  await pulsar(page, "Usar esta cuenta");
  await pulsar(page, "Nuevo objetivo");
  const nuevo = page.getByRole("dialog", { name: "Nuevo objetivo" });
  await nuevo.getByLabel("Nombre").fill("Viaje");
  await nuevo.getByLabel("Meta (€)").fill("1000");
  await pulsar(page, "Crear objetivo");
  await comun.getByRole("button", { name: /Viaje/ }).press("Enter");
  const objetivo = page.getByRole("dialog", { name: "Viaje" });
  await pulsar(page, "50 €", "button", true);
  await expect(objetivo.getByLabel("Importe (€)")).toHaveValue("50");
  await pulsar(page, "Apartar");
  await page.keyboard.press("Escape");
  await expect(comun.getByRole("button", { name: /Viaje.*50,00/ })).toBeVisible();

  // 4. Techo de gasto, en Ajustes: su línea sale con su palabra.
  await page.getByLabel("Importe del techo (€)").fill("3000");
  await pulsar(page, "Guardar techo");
  await expect(page.getByRole("switch", { name: /Techo de gasto del mes/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.getByTestId("techo")).toContainText(
    /^(Vas bien|Al límite|Te has pasado) · Llevas .* de .* · (quedan|queda|hoy es el último día)/,
  );

  // Inicio → ficha del mes de «Gasto de noviembre» → el flujo del dinero en el detalle del mes.
  await pulsar(page, "Inicio", "link");
  await expect(page.getByTestId("techo")).toHaveCount(0);
  const fichaMes = page.getByTestId("ficha-MONTH");
  await fichaMes.focus();
  await expect(fichaMes).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/mes$/);
  await expect(page.getByTestId("flujo")).toBeVisible();

  // 5. CSV del mes de nómina: Movimientos con el rango del periodo.
  const period = await (await page.request.get("/api/period", { headers: AUTH })).json();
  await page.goto(`/#/movimientos?desde=${period.from}&hasta=${period.to}`);
  await expect(page).toHaveURL(/#\/movimientos\?desde=\d{4}-\d{2}-\d{2}&hasta=\d{4}-\d{2}-\d{2}$/);
  await page.getByText("Más filtros").click();
  const descarga = page.waitForEvent("download");
  await pulsar(page, "Descargar CSV");
  const file = await descarga;
  const bytes = await readFile(await file.path());
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(bytes.toString("utf8").slice(1)).toMatch(
    /^Fecha;Cuenta;Concepto;Categoría;Importe;Estado\r\n/,
  );
});
