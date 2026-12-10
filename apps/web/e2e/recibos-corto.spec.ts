import { expect, type Page, test } from "@playwright/test";

// Encargo 011, P2 (H12): con poco historial (menos de 3 meses) Recibos enseña su estado vacío y
// «Ver movimientos» lleva a Movimientos. Corre en el proyecto `web`, el del servidor de
// `start-server.mjs`: arranca con el libro vacío (0 meses) y solo los specs que importan lo llenan.
// Para no depender del orden de los ficheros ni del día en que se corra (con los fixtures de
// octubre de 2026, desde enero de 2027 el libro tendría 3 meses o más), si el servidor dice que ya
// hay 3 meses o más, el mes se sirve vacío y con 1 mes de historial, el mismo estado que la API da
// con poco historial.

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";

async function entrar(page: Page) {
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("link", { name: "Recibos" })).toBeVisible();
}

test("Recibos con poco historial: el estado vacío y «Ver movimientos» lleva a Movimientos", async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname === "/api/bills",
    async (route) => {
      const response = await route.fetch();
      const month = await response.json();
      const short =
        month.historyMonths >= 3
          ? { ...month, historyMonths: 1, bills: [], loans: [], own: [], upcoming: [] }
          : month;
      await route.fulfill({ response, json: short });
    },
  );
  await entrar(page);
  await page.getByRole("link", { name: "Recibos" }).click();
  await expect(page.getByText(/Necesito al menos 3 meses de movimientos/)).toBeVisible();
  await page.getByRole("link", { name: "Ver movimientos" }).click();
  await expect(page).toHaveURL(/#\/movimientos/);
  await expect(page.getByRole("heading", { name: "Movimientos" })).toBeVisible();
});
