import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Encargo 002, P1 (H9, H10): cada pantalla vestida de Cristal carga y enseña sus datos, axe no da
// `violations` ni en claro ni en oscuro, y deja su captura para la PR. Datos inventados: los de
// fixtures/inventados que monta start-server.mjs.

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const MYINVESTOR = resolve(
  import.meta.dirname,
  "../../../fixtures/inventados/Movimientos Mi Cuenta MyInvestor ES0099990002000000000003.csv",
);
const CAPTURAS = resolve(import.meta.dirname, "capturas/panel");

const MODOS = [
  { scheme: "light", name: "claro" },
  { scheme: "dark", name: "oscuro" },
] as const;

test.use({ viewport: { width: 1280, height: 800 } });

/** Espera a que acaben los fundidos (el paso entre secciones, la píldora del raíl): axe mediría colores a medias. */
async function sinAnimacionesEnCurso(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/** axe sin `violations`; los `incomplete` (contraste sobre desenfoques) se listan en el informe. */
async function sinFallosDeAxe(page: Page, pantalla: string) {
  await sinAnimacionesEnCurso(page);
  const r = await new AxeBuilder({ page }).analyze();
  const resumen = r.violations.map((v) => ({
    id: v.id,
    impacto: v.impact,
    donde: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
  }));
  if (r.incomplete.length > 0)
    test.info().annotations.push({
      type: `axe incomplete (${pantalla})`,
      description: r.incomplete.map((i) => `${i.id}: ${i.nodes.length}`).join(", "),
    });
  expect(resumen, `axe en ${pantalla}`).toEqual([]);
}

async function captura(page: Page, nombre: string) {
  await page.screenshot({ path: resolve(CAPTURAS, `web-${nombre}.png`), animations: "disabled" });
}

for (const modo of MODOS) {
  test(`pantallas en Cristal, modo ${modo.name}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: modo.scheme, reducedMotion: "reduce" });

    // Entrada.
    await page.goto("/");
    await expect(page.getByLabel("Token de acceso")).toBeVisible();
    await sinFallosDeAxe(page, "entrada");
    await captura(page, `entrada-${modo.name}`);
    await page.getByLabel("Token de acceso").fill(TOKEN);
    await page.getByRole("button", { name: "Entrar" }).click();

    // Importar: el extracto inventado de MyInvestor (si ya estaba, entra con 0 nuevos).
    await expect(page.getByRole("link", { name: "Movimientos" })).toBeVisible();
    await page.goto("/#/importar");
    await expect(page.getByRole("heading", { name: "Importar" })).toBeVisible();
    await page.getByLabel("Fichero del extracto").setInputFiles(MYINVESTOR);
    await expect(page.getByTestId("report")).toContainText("nuevos");
    await sinFallosDeAxe(page, "importar");
    await captura(page, `importar-${modo.name}`);

    // Patrimonio, con sus cuentas (013: ya no hay pantalla «Cuentas» aparte).
    await page.goto("/#/patrimonio");
    await expect(page.getByTestId("cuenta-patrimonio").first()).toBeVisible();
    await sinFallosDeAxe(page, "patrimonio");
    await captura(page, `cuentas-${modo.name}`);

    // Movimientos: agrupados por días, con su fila.
    await page.goto("/#/movimientos");
    await expect(page.getByRole("heading", { name: "Movimientos" })).toBeVisible();
    // Agrupados por días: cada día con su encabezado (fecha y total) y filas botón.
    await expect(page.getByTestId("fila-mov").first()).toBeVisible();
    await expect(page.locator(".dia-cab").first()).toBeVisible();
    await sinFallosDeAxe(page, "movimientos");
    await captura(page, `movimientos-${modo.name}`);

    // «Por decidir», abierto en la misma pantalla.
    await page.getByRole("button", { name: /Por decidir/ }).click();
    const decision = page.locator(".decision-abrir").first();
    await expect(decision).toBeVisible();
    await sinFallosDeAxe(page, "por decidir");
    await captura(page, `por-decidir-${modo.name}`);
    await decision.click();
    await expect(page.getByTestId("group").first()).toBeVisible();
    await sinFallosDeAxe(page, "una decisión en su hoja");
    await page.keyboard.press("Escape");

    // Categorías y reglas.
    await page.goto("/#/categorias");
    await expect(page.getByRole("heading", { name: "Categorías y reglas" })).toBeVisible();
    await expect(page.locator(".tree li").first()).toBeVisible();
    await sinFallosDeAxe(page, "categorias");
    await captura(page, `categorias-${modo.name}`);

    // `#/dashboard` ya no existe (013) y lleva a Inicio. Inicio y el detalle del mes con sus datos
    // (y su axe y capturas) los prueba panel.spec.ts: este servidor no tiene todas las cuentas del
    // panel, así que aquí Inicio sale en su estado de error.
    await page.goto("/#/dashboard");
    await expect(page).toHaveURL(/#\/inicio$/);
    await expect(page.locator("main h1")).toBeVisible();

    // Banco (en las pruebas no está configurado: lo dice).
    await page.goto("/#/banco");
    await expect(page.getByRole("heading", { name: "Bancos", level: 2 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sincronizar ahora" })).toBeVisible();
    await sinFallosDeAxe(page, "banco");
    await captura(page, `banco-${modo.name}`);
  });
}

// Encargo 002, P8 (D23): los campos de texto de cada pantalla miden 16 px o más (diseno.md).
test("campos de texto a 16 px o más en cada pantalla", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByRole("button", { name: "Entrar" }).click();
  const rutas = [
    "inicio",
    "movimientos",
    "cola",
    "cuentas",
    "categorias",
    "importar",
    "banco",
    "mes",
  ];
  let campos = 0;
  for (const ruta of rutas) {
    await page.goto(`/#/${ruta}`);
    await expect(page.locator("main.vista")).toBeVisible();
    const tamanos = await page.locator("input, select, textarea").evaluateAll((els) =>
      els.map((el) => ({
        campo: `${el.tagName.toLowerCase()}${el.getAttribute("type") ? `[${el.getAttribute("type")}]` : ""}`,
        px: Number.parseFloat(getComputedStyle(el).fontSize),
      })),
    );
    campos += tamanos.length;
    for (const t of tamanos) expect(t.px, `${t.campo} en ${ruta}`).toBeGreaterThanOrEqual(16);
  }
  expect(campos).toBeGreaterThan(0);
});
