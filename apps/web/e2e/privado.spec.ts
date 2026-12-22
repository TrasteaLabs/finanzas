import { expect, type Page, test } from "@playwright/test";

// Encargo 010, P1 (H1, H3, H5): el modo privado en Inicio, con el libro inventado de 12 meses del
// servidor del panel. Con el modo puesto no queda ningún importe en la página, recargar lo
// conserva, y las tarjetas de Inicio no cambian de alto (±2 px) con y sin modo.

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const IMPORTE = /\d[\d.]*,\d{2}\s?€|\d\s?€/;

async function entrar(page: Page) {
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
}

/** El alto de cada pieza de cristal de Inicio (saldo, fichas, «Gasto de noviembre»), por su nombre, cuando las animaciones de entrada han acabado. */
async function altos(page: Page): Promise<Record<string, number>> {
  let anterior = "";
  for (let i = 0; i < 40; i++) {
    const ahora = JSON.stringify(await medir(page));
    if (ahora === anterior) break;
    anterior = ahora;
    await page.waitForTimeout(250);
  }
  return medir(page);
}

async function medir(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const out: Record<string, number> = {};
    Array.from(document.querySelectorAll(".inicio .cristal")).forEach((el, i) => {
      const nombre = el.getAttribute("data-testid") ?? el.getAttribute("aria-labelledby") ?? "";
      out[`${i}-${nombre}`] = el.getBoundingClientRect().height;
    });
    return out;
  });
}

test("el ojo tapa los importes, se recuerda al recargar y no mueve las tarjetas", async ({
  page,
}) => {
  await entrar(page);
  await expect(page.locator("body")).toContainText(IMPORTE);
  const antes = await altos(page);
  // Las tres zonas de Inicio (024): saldo con sus cuentas, gasto del mes y próximos recibos.
  expect(Object.keys(antes).length).toBeGreaterThanOrEqual(3);

  await page.getByRole("button", { name: "Ocultar importes" }).click();
  await expect(page.getByRole("button", { name: "Mostrar importes" })).toBeVisible();
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
  await expect(page.locator("body")).not.toContainText(IMPORTE);
  expect(await page.locator("body").innerText()).toContain("•••• €");

  // H5: cada tarjeta de cifras mide lo mismo (±2 px) con y sin modo. Las dos que llevan prosa del
  // servidor (la frase, los avisos y el resumen semanal) pueden recolocar el texto, porque «•••• €» es más corta que
  // «1.234,56 €»: se anota cuánto cambian, pero no se exige.
  const despues = await altos(page);
  const PROSA: string[] = [];
  for (const [area, alto] of Object.entries(antes)) {
    const diff = Math.abs((despues[area] ?? Number.NaN) - alto);
    if (PROSA.includes(area)) {
      test
        .info()
        .annotations.push({ type: "prosa", description: `${area}: ${alto} -> ${despues[area]}` });
    } else {
      expect(diff, `tarjeta ${area}: ${alto} -> ${despues[area]}`).toBeLessThanOrEqual(2);
    }
  }

  // H3: recargar lo conserva.
  await page.reload();
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
  await expect(page.getByRole("button", { name: "Mostrar importes" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(IMPORTE);

  // Y se quita.
  await page.getByRole("button", { name: "Mostrar importes" }).click();
  await expect(page.locator("body")).toContainText(IMPORTE);
});
