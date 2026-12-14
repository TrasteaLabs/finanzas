import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Encargo 009, P2 (H9, H13): la sección «Asistente» de #ajustes, solo con teclado y con datos
// inventados: se escribe un texto, se guarda y se ve en «Esto es lo que verá Claude» junto a la
// parte que genera el servidor. Al terminar lo deja vacío.

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const AUTH = { Authorization: `Bearer ${TOKEN}` };
const TEXTO = "Soy autónomo y cobro a final de mes. Quiero ahorrar para una reforma.";

test.afterAll(async ({ request }) => {
  await request.put("/api/assistant/profile", { headers: AUTH, data: { written: "" } });
});

/** Lleva el foco con el teclado (sin ratón) y pulsa. */
async function pulsar(page: Page, name: string | RegExp, role: "button" | "link" = "button") {
  const target = page.getByRole(role, { name });
  await target.focus();
  await expect(target).toBeFocused();
  await page.keyboard.press("Enter");
}

test("Ajustes: escribir lo del asistente, guardar y verlo en lo que verá Claude", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByLabel("Token de acceso").press("Enter");
  await pulsar(page, "Ajustes", "link");
  // La portada de Ajustes (021): el asistente tiene su página.
  await pulsar(page, /^Asistente/, "link");
  await expect(page.getByRole("heading", { name: "Asistente", level: 2 })).toBeVisible();

  const vista = page.getByRole("region", { name: "Esto es lo que verá Claude" });
  await expect(vista).toContainText("El usuario no ha escrito nada sobre sí mismo.");
  await expect(vista).toContainText("Lo que tiene (sin cifras");

  const caja = page.getByRole("textbox", { name: "Lo que quieres que sepa Claude" });
  await caja.focus();
  await page.keyboard.type(TEXTO);
  await expect(page.getByText(`${TEXTO.length} / 2.000`)).toBeVisible();
  await pulsar(page, "Guardar lo del asistente");
  await expect(page.getByText("Guardado")).toBeVisible();
  await expect(vista).toContainText(TEXTO);
  await expect(vista).toContainText("Lo que tiene (sin cifras");
  await expect(vista).not.toContainText("no ha escrito nada");

  // Sigue ahí al recargar, y sin fallos de accesibilidad.
  await page.reload();
  await expect(page.getByRole("region", { name: "Esto es lo que verá Claude" })).toContainText(
    TEXTO,
  );
  // Espera a que acabe el fundido de la pantalla: axe mediría los títulos de zona a medias.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
  );
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);

  // Lo deja vacío.
  const otra = page.getByRole("textbox", { name: "Lo que quieres que sepa Claude" });
  await otra.focus();
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await pulsar(page, "Guardar lo del asistente");
  await expect(page.getByRole("region", { name: "Esto es lo que verá Claude" })).toContainText(
    "El usuario no ha escrito nada sobre sí mismo.",
  );
});
