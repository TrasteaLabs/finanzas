import { expect, type Page, test } from "@playwright/test";

// Encargo 010, P2 (H9, H22; 013): «El mes empieza» solo con teclado, sobre el servidor del panel
// (libro inventado, reloj fijo en el sábado 7 nov 2026, nómina inventada el día 1 de cada mes). El
// chip de Inicio ya no existe (013): el ajuste vive en Ajustes, y cambiar a «El día que cobro» pone
// el rango en «Ahora: …», en el detalle del mes (`#/mes`) y en el periodo de la API, y Movimientos
// abre con ese rango. Al terminar deja el ajuste como estaba (día 1).

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const AUTH = { Authorization: `Bearer ${TOKEN}` };

test.describe.configure({ mode: "serial" });

async function entrar(page: Page) {
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByLabel("Token de acceso").press("Enter");
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
}

test.afterAll(async ({ request }) => {
  await request.put("/api/settings/app", { headers: AUTH, data: { monthStart: "DAY_1" } });
});

test("cambiar a «El día que cobro» pone el rango en Ajustes y en el detalle del mes; Movimientos abre con ese rango (H9, H22)", async ({
  page,
}) => {
  await entrar(page);
  // Inicio ya no lleva el chip del mes ni su hoja.
  await expect(page.getByRole("button", { name: /^Noviembre/ })).toHaveCount(0);

  // «El mes empieza» está en Ajustes: con el día 1 solo dice el mes.
  const ajustes = page.getByRole("navigation", { name: "Secciones" }).getByRole("link", {
    name: "Ajustes",
  });
  await ajustes.focus();
  await expect(ajustes).toBeFocused();
  await page.keyboard.press("Enter");
  // La portada de Ajustes (021): «El mes empieza» está en «El mes y el techo».
  const plan = page.getByRole("link", { name: /^El mes y el techo/ });
  await plan.focus();
  await expect(plan).toBeFocused();
  await page.keyboard.press("Enter");
  const grupo = page.getByRole("region", { name: "El mes empieza" });
  await expect(grupo).toBeVisible();
  await expect(grupo.getByTestId("mes-resultante")).toHaveText("Ahora: Noviembre");
  const cobro = grupo.getByRole("radio", { name: "El día que cobro" });
  await cobro.focus();
  await expect(cobro).toBeFocused();
  await page.keyboard.press("Space");
  await expect(cobro).toBeChecked();
  await expect(grupo.getByTestId("mes-resultante")).toContainText("Noviembre · 1 nov – 30 nov");

  // El servidor lo guardó y el periodo sale de la API.
  const settings = await page.request.get("/api/settings/app", { headers: AUTH });
  expect((await settings.json()).monthStart).toBe("PAYDAY");
  const period = await (await page.request.get("/api/period", { headers: AUTH })).json();
  expect(period).toMatchObject({ kind: "PAYDAY", from: "2026-11-01", to: "2026-11-30" });

  // El detalle del mes (a donde lleva la ficha del mes de «Gasto de noviembre») cuenta desde el día de la nómina.
  await page
    .getByRole("navigation", { name: "Secciones" })
    .getByRole("link", { name: "Inicio" })
    .click();
  await page.getByTestId("ficha-MONTH").click();
  await expect(page).toHaveURL(/#\/mes$/);
  await expect(page.locator(".mes-cifra .que")).toContainText("del 1 al 30 nov");

  // Movimientos abre con el rango del periodo.
  await page.goto(`/#/movimientos?desde=${period.from}&hasta=${period.to}`);
  await expect(page.getByLabel("Desde")).toHaveValue("2026-11-01");
  await expect(page.getByLabel("Hasta")).toHaveValue("2026-11-30");
});

test("el periodo de la URL se conserva al recargar y al cambiar un filtro (H9)", async ({
  page,
}) => {
  await page.goto("/#/movimientos?desde=2026-10-01&hasta=2026-10-31");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByLabel("Token de acceso").press("Enter");
  await page.getByText("Más filtros").click();
  await expect(page.getByLabel("Desde")).toHaveValue("2026-10-01");
  await page.getByLabel("Hasta").fill("2026-10-15");
  await expect(page).toHaveURL(/#\/movimientos\?desde=2026-10-01&hasta=2026-10-15$/);
  await page.reload();
  await expect(page.getByLabel("Hasta")).toHaveValue("2026-10-15");
});
