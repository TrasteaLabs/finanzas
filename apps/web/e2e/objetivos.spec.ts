import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Encargo 010, P3 (H11-H14; 013: todo esto vive en Ajustes): la cuenta común, un objetivo con apartado y el techo de gasto, solo con
// teclado, sobre el servidor del panel (libro inventado, reloj fijo en el sábado 7 nov 2026). Al
// terminar deja los ajustes y los objetivos como estaban.

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const AUTH = { Authorization: `Bearer ${TOKEN}` };

test.describe.configure({ mode: "serial" });

async function entrar(page: Page) {
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByLabel("Token de acceso").press("Enter");
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
}

/** Entra y va a Ajustes con el teclado: la cuenta común y el techo ya no están en Inicio. */
async function entrarEnAjustes(page: Page) {
  await entrar(page);
  await expect(page.getByTestId("cuenta-comun")).toHaveCount(0);
  await expect(page.getByTestId("techo")).toHaveCount(0);
  await pulsar(page, "Ajustes", "link");
  await expect(page.getByRole("heading", { name: "Ajustes" })).toBeVisible();
  // La portada de Ajustes (021): el techo y la cuenta común están en «El mes y el techo».
  await pulsar(page, /^El mes y el techo/, "link");
  await expect(page.getByRole("heading", { name: "El mes y el techo" })).toBeVisible();
}

/** Lleva el foco con el teclado (sin ratón) y pulsa. */
async function pulsar(page: Page, name: string | RegExp, role: "button" | "link" = "button") {
  const target = page.getByRole(role, { name });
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
    data: { sharedAccountId: null, spendCap: { on: false, cents: null } },
  });
});

test("elegir cuenta común, crear un objetivo y apartar, solo con teclado (H11, H13)", async ({
  page,
}) => {
  await entrarEnAjustes(page);
  const comun = page.getByTestId("cuenta-comun");
  await expect(comun).toContainText("No sé cuál es tu cuenta común");

  await pulsar(page, "Elegir mi cuenta común");
  const elegir = page.getByRole("dialog", { name: "Elegir mi cuenta común" });
  await expect(elegir).toBeVisible();
  await pulsar(page, "Usar esta cuenta");
  await expect(comun).toContainText("Saldo");
  await expect(comun).toContainText("Aún no tienes objetivos");

  await pulsar(page, "Nuevo objetivo");
  const nuevo = page.getByRole("dialog", { name: "Nuevo objetivo" });
  await nuevo.getByLabel("Nombre").fill("Viaje");
  await nuevo.getByLabel("Meta (€)").fill("1000");
  await pulsar(page, "Crear objetivo");
  await expect(comun.getByRole("button", { name: /Viaje/ })).toBeVisible();

  await comun.getByRole("button", { name: /Viaje/ }).focus();
  await page.keyboard.press("Enter");
  const hoja = page.getByRole("dialog", { name: "Viaje" });
  await hoja.getByLabel("Importe (€)").fill("20");
  await pulsar(page, "Apartar");
  await page.keyboard.press("Escape");
  // La hoja acaba de cerrarse del todo antes de reabrirla (mientras se cierra, lo de debajo no responde).
  await expect(hoja).toHaveCount(0);
  await expect(comun.getByRole("button", { name: /Viaje.*20,00/ })).toBeVisible();

  // Más de lo libre: el servidor dice cuánto hay y no se aparta nada.
  await comun.getByRole("button", { name: /Viaje/ }).press("Enter");
  await hoja.getByLabel("Importe (€)").fill("99999999");
  await pulsar(page, "Apartar");
  await expect(hoja.getByRole("alert")).toContainText("Solo hay");
});

test("Ajustes: poner el techo con un importe, y Ajustes enseña su línea (H14)", async ({
  page,
}) => {
  await entrarEnAjustes(page);
  const importe = page.getByLabel("Importe del techo (€)");
  await importe.fill("3000");
  await pulsar(page, "Guardar techo");
  await expect(page.getByRole("switch", { name: /Techo de gasto del mes/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  const settings = await (await page.request.get("/api/settings/app", { headers: AUTH })).json();
  expect(settings.spendCap).toEqual({ on: true, cents: 300_000 });

  const techo = page.getByTestId("techo");
  await expect(techo).toContainText("3.000,00");
  // La palabra del estado va delante: nada se entiende solo por la barra.
  await expect(techo).toContainText(
    /^(Vas bien|Al límite|Te has pasado) · Llevas .* de .* · (quedan|queda|hoy es el último día)/,
  );

  // Y Inicio no lo repite: el techo vive solo en Ajustes.
  await pulsar(page, "Inicio", "link");
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
  await expect(page.getByTestId("techo")).toHaveCount(0);
});

test("Ajustes con techo y objetivos: axe no ve fallos", async ({ page }) => {
  await entrarEnAjustes(page);
  await expect(page.getByTestId("techo")).toBeVisible();
  // Espera a que acabe el fundido de la pantalla: axe mediría los títulos de zona a medias.
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
  );
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target) })),
  ).toEqual([]);
});
