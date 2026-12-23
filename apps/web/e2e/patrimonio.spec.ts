import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Encargo 006, P5 (H5, H9, H10, H13, H15, H16): Patrimonio, la ficha de un préstamo, el simulador y
// los enlaces de Inicio a «Debo» y a las cuentas (014), todo con el teclado. Los datos los monta start-panel-server.mjs
// (cifras inventadas): una hipoteca con interés, una reforma al 50 % sin interés y el valor de una
// vivienda. Deja las capturas en e2e/capturas/patrimonio (fuera de git).

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const CAPTURAS = resolve(import.meta.dirname, "capturas/patrimonio");
const ESCRITORIO = { width: 1280, height: 800 };

async function entrar(page: Page) {
  await page.setViewportSize(ESCRITORIO);
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
}

async function api<T>(page: Page, path: string): Promise<T> {
  const res = await page.request.get(path, { headers: { Authorization: `Bearer ${TOKEN}` } });
  expect(res.ok()).toBe(true);
  return (await res.json()) as T;
}

/** Espera a que acaben los fundidos: axe mediría colores a medias. */
async function quieta(page: Page) {
  await page.waitForTimeout(600);
}

async function sinFallosDeAxe(page: Page, donde: string) {
  const r = await new AxeBuilder({ page }).analyze();
  const resumen = r.violations.map((v) => ({
    id: v.id,
    impacto: v.impact,
    donde: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
  }));
  expect(resumen, `axe en ${donde}`).toEqual([]);
}

test("Patrimonio y la ficha de un préstamo, con teclado (H9, H13, H15)", async ({ page }) => {
  mkdirSync(CAPTURAS, { recursive: true });
  await entrar(page);

  // Del raíl a Patrimonio, solo con el teclado.
  const enlace = page.getByRole("navigation", { name: "Secciones" }).getByRole("link", {
    name: "Patrimonio",
  });
  await enlace.focus();
  await expect(enlace).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/patrimonio$/);
  await expect(page.getByRole("heading", { name: "Debo" })).toBeVisible();

  // El neto es Tengo − Debo (mi parte): la hipoteca entera y la mitad de la reforma.
  const worth = await api<{ netCents: number; debtsCents: number; assetsCents: number }>(
    page,
    "/api/net-worth",
  );
  expect(worth.debtsCents).toBe(15_000_000 + 150_000);
  expect(worth.netCents).toBe(worth.assetsCents - worth.debtsCents);
  await expect(page.locator(".hero .sr-only").first()).toContainText(
    String(Math.abs(Math.trunc(worth.netCents / 100))).replace(/\B(?=(\d{3})+(?!\d))/g, "."),
  );

  const debo = page.getByRole("heading", { name: "Debo" }).locator("xpath=ancestor::section[1]");
  await expect(debo).toContainText("−");
  await expect(debo.getByRole("link", { name: /Hipoteca de prueba/ })).toBeVisible();
  await expect(debo.getByRole("link", { name: /Reforma de prueba/ })).toContainText("tu parte: 50");
  await expect(debo.getByRole("progressbar").first()).toHaveAttribute("aria-valuenow", "0");
  const inv = page
    .getByRole("heading", { name: /^Inversiones/ })
    .locator("xpath=ancestor::section[1]");
  await expect(inv).toContainText("+");
  await expect(inv).toContainText("valor del 14 mar");
  // Cada cuenta lleva a sus movimientos (013).
  const cuenta = page.getByTestId("cuenta-patrimonio").first();
  await expect(cuenta).toHaveAttribute("href", /^#\/movimientos\?cuenta=/);
  await quieta(page);
  await sinFallosDeAxe(page, "Patrimonio");
  await page.screenshot({ path: resolve(CAPTURAS, "patrimonio.png") });

  // «De dónde sale» (022): con el teclado, sus partes suman la cifra y Esc devuelve el foco.
  const porque = page.getByRole("button", { name: "De dónde sale: Debo" });
  await porque.focus();
  await page.keyboard.press("Enter");
  const explica = page.getByRole("dialog", { name: "Debo" });
  await expect(explica.getByRole("link")).toHaveCount(2);
  await quieta(page);
  await sinFallosDeAxe(page, "hoja de dónde sale");
  await page.screenshot({ path: resolve(CAPTURAS, "de-donde-sale.png") });
  await page.keyboard.press("Escape");
  await expect(explica).toHaveCount(0);
  await expect(porque).toBeFocused();

  // La fila de la hipoteca se abre con el teclado y lleva a su ficha.
  const tarjeta = debo.getByRole("link", { name: /Hipoteca de prueba/ });
  await tarjeta.focus();
  await expect(tarjeta).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/prestamo\/hipoteca-de-prueba$/);
  await expect(page.getByRole("heading", { name: "Hipoteca de prueba" })).toBeVisible();
  await expect(page.getByText("Lo que debes", { exact: true })).toBeVisible();
  await expect(page.getByText(/Quedan 300 cuotas/).first()).toBeVisible();
  await expect(page.getByRole("img", { name: /Quedan .* hasta .* de 20/ })).toBeVisible();
  await quieta(page);
  await sinFallosDeAxe(page, "ficha del préstamo");
  await page.screenshot({ path: resolve(CAPTURAS, "ficha.png"), fullPage: true });

  // Las cuotas, en su hoja (024): Esc la cierra y el foco vuelve a su botón.
  const cuotas = page.getByRole("button", { name: "Todas las cuotas" });
  await cuotas.focus();
  await page.keyboard.press("Enter");
  const hoja = page.getByRole("dialog", { name: "Todas las cuotas" });
  await expect(hoja.getByText("Próxima", { exact: true })).toBeVisible();
  await quieta(page);
  await sinFallosDeAxe(page, "hoja de las cuotas");
  await page.keyboard.press("Escape");
  await expect(hoja).toHaveCount(0);
  await expect(cuotas).toBeFocused();
});

test("El simulador calcula con el teclado y no apunta nada (H10, H16)", async ({ page }) => {
  mkdirSync(CAPTURAS, { recursive: true });
  await entrar(page);
  await page.goto("/#/prestamo/hipoteca-de-prueba");
  await page.getByRole("button", { name: "¿Y si amortizo?" }).click();
  await expect(page.getByRole("dialog", { name: "¿Y si amortizo?" })).toBeVisible();
  const antes = await api<{ entries: unknown[] }>(page, "/api/entries?limit=200");
  const importe = page.getByLabel("Importe a amortizar (€)");

  await expect(page.getByText("Escribe un importe para ver qué pasaría.")).toBeVisible();
  await importe.focus();
  await page.keyboard.type("5000");
  await expect(page.getByText(/Te ahorras .* en intereses/)).toBeVisible();
  await expect(page.getByText(/como mucho/)).toBeVisible();
  const ahorro = await page.getByText(/Te ahorras .* en intereses/).textContent();

  // Cambiar el importe y el modo vuelve a calcular.
  await page.keyboard.press("Control+A");
  await page.keyboard.type("20000");
  await expect(page.getByText(/Te ahorras .* en intereses/)).not.toHaveText(ahorro ?? "");
  const reducir = page.getByRole("radio", { name: "Bajar la cuota" });
  await reducir.focus();
  await page.keyboard.press("Space");
  await expect(reducir).toBeChecked();
  await expect(page.getByRole("columnheader", { name: "Amortizando" })).toBeVisible();

  // Más que lo que debes: «queda pagado».
  await importe.focus();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("999999");
  await expect(page.getByText("Si pagas todo, el préstamo queda pagado.")).toBeVisible();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("5000");
  await expect(page.getByText(/Te ahorras/)).toBeVisible();
  await expect(page.getByText("Solo es un cálculo: no apunto nada.")).toBeVisible();
  await quieta(page);
  await sinFallosDeAxe(page, "simulador");
  await page.screenshot({ path: resolve(CAPTURAS, "simulador.png") });

  // Calcular no apunta nada: ni asientos ni nada en el libro.
  const despues = await api<{ entries: unknown[] }>(page, "/api/entries?limit=200");
  expect(despues.entries.length).toBe(antes.entries.length);
});

test("Inicio: la ficha de préstamos lleva a las cuotas del mes y las cuentas a sus movimientos (H5, H13; 014)", async ({
  page,
}) => {
  await entrar(page);
  // Inicio no lleva ni el gasto por grupos ni el detalle de cuotas: resume y enlaza.
  await expect(page.locator('[data-area="gasto"]')).toHaveCount(0);
  await expect(page.locator('[data-area="pat"]')).toHaveCount(0);
  await expect(page.getByTestId("gasto-mes")).toContainText("841,96");
  await expect(page.getByTestId("gasto-mes").getByTestId("ficha-LOANS")).toBeVisible();

  // La ficha de préstamos lleva a las cuotas, no a la deuda (022): aún no se ha cobrado ninguna,
  // así que a las pendientes de Recibos.
  await page.getByTestId("ficha-LOANS").click();
  await expect(page).toHaveURL(/#\/recibos\?ver=prestamos$/);
  await expect(
    page.getByRole("toolbar", { name: "Qué recibos" }).getByRole("button", { name: /^Préstamos/ }),
  ).toHaveAttribute("aria-pressed", "true");

  // Tocar una ficha de cuenta en Inicio lleva a los movimientos de esa cuenta.
  await page.goto("/#/inicio");
  await page.getByTestId("ficha-cuenta").first().click();
  await expect(page).toHaveURL(/#\/movimientos\?cuenta=/);
  await expect(page.getByRole("heading", { name: "Movimientos" })).toBeVisible();
});

test("La vivienda enseña lo que ya es tuyo al vincular la hipoteca, con teclado (P9)", async ({
  page,
}) => {
  mkdirSync(CAPTURAS, { recursive: true });
  await entrar(page);

  // Sin vincular, la tarjeta de la vivienda dice qué falta (nunca 0 €).
  await page.goto("/#/patrimonio");
  const tengo = page
    .getByRole("heading", { name: /^Inversiones/ })
    .locator("xpath=ancestor::section[1]");
  await expect(tengo).toContainText("Marca cuál de tus deudas es la hipoteca de la vivienda");

  // En «Configurar» de la ficha, el interruptor se mueve con el teclado.
  await page.goto("/#/prestamo/hipoteca-de-prueba");
  await page.getByRole("button", { name: "Configurar" }).click();
  const interruptor = page.getByRole("switch", { name: "Esta deuda es de la vivienda" });
  await interruptor.focus();
  await expect(interruptor).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByText("Apuntado: esta deuda es de la vivienda.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver la vivienda" })).toBeVisible();
  await quieta(page);
  await sinFallosDeAxe(page, "ficha con la vivienda vinculada");

  // El neto no se mueve por vincularla; la vivienda enseña lo que ya es tuyo, sin repetir la deuda.
  await page.getByRole("link", { name: "Ver la vivienda" }).click();
  await expect(page).toHaveURL(/#\/vivienda$/);
  await page.getByRole("link", { name: "Volver a Patrimonio" }).click();
  await expect(page).toHaveURL(/#\/patrimonio$/);
  const vivienda = page.locator(".fila-tengo", { hasText: "Vivienda" });
  await expect(vivienda).not.toContainText("Queda de hipoteca");
  await expect(vivienda).toContainText("Ya es tuyo");
  await expect(vivienda.getByRole("progressbar", { name: /^ya es tuyo el \d+\s%$/ })).toBeVisible();
  await expect(vivienda.getByText(/^ya es tuyo el \d+\s%$/)).toBeVisible();
  const worth = await api<{ assets: Array<{ kind: string; ownedPct: number | null }> }>(
    page,
    "/api/net-worth",
  );
  expect(worth.assets.find((a) => a.kind === "HOME")?.ownedPct).toBeGreaterThan(0);
  await quieta(page);
  await sinFallosDeAxe(page, "Patrimonio con la vivienda vinculada");
  await page.screenshot({ path: resolve(CAPTURAS, "vivienda.png") });

  // Deja el estado como estaba.
  await page.goto("/#/prestamo/hipoteca-de-prueba");
  await page.getByRole("button", { name: "Configurar" }).click();
  const otra = page.getByRole("switch", { name: "Esta deuda es de la vivienda" });
  await otra.focus();
  await expect(otra).toBeChecked();
  await page.keyboard.press("Space");
  await expect(page.getByText("Esta deuda ya no es de la vivienda.")).toBeVisible();
});

test("Configurar un préstamo mal dado de alta: el día de cobro se ve antes de guardarlo (024)", async ({
  page,
}) => {
  await entrar(page);
  await page.goto("/#/prestamo/reforma-de-prueba");
  await page.getByRole("button", { name: "Configurar" }).click();
  const hoja = page.getByRole("dialog", { name: "Configurar" });
  await hoja.getByLabel("Cobro").selectOption({ label: "Un día fijo" });
  await hoja.getByLabel("Día de cobro").fill("12");
  await hoja.getByRole("button", { name: "Guardar los datos" }).click();
  await expect(hoja.getByText(/La próxima cuota pasa del/)).toBeVisible();
  await quieta(page);
  await sinFallosDeAxe(page, "hoja de configurar");
  // Sin confirmar no cambia nada.
  await hoja.getByRole("button", { name: "Cancelar" }).click();
  await page.keyboard.press("Escape");
  await expect(hoja).toHaveCount(0);
});
