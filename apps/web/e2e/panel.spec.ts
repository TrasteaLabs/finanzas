import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Encargo 002, P2 (H5, H7, H9, H11; 013): Inicio con un libro inventado de 12 meses y el reloj fijo
// en el sábado 7 nov 2026 a las 07:02 (los monta start-panel-server.mjs). Salen el saldo, las
// fichas de cuentas y «Gasto de noviembre» con su gráfica anual y los recibos; el gasto por categorías está en `#/mes`; la fila de
// revisión, en la hoja de avisos; axe no da `violations` ni en claro ni en oscuro, y deja las 4
// capturas de la PR (escritorio y estrecha, claro y oscuro).

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const CAPTURAS = resolve(import.meta.dirname, "capturas/panel");
const NB = " ";

const MODOS = [
  { scheme: "light", name: "claro" },
  { scheme: "dark", name: "oscuro" },
] as const;
const VENTANAS = [
  { name: "escritorio", viewport: { width: 1280, height: 800 } },
  { name: "estrecha", viewport: { width: 390, height: 844 } },
] as const;

/** «17.078,46 €» desde céntimos (con el espacio fino de la web). */
function eur(cents: number): string {
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${cents < 0 ? "−" : ""}${whole},${String(abs % 100).padStart(2, "0")} €`;
}

/** El panel tal como lo da el servidor, para comparar el saldo total con la pantalla. */
async function panelDeLaApi(page: Page) {
  const res = await page.request.get("/api/panel", {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  expect(res.ok()).toBe(true);
  return (await res.json()) as {
    balance: { totalCents: number; excludesInvestments: boolean; investmentsPriceDate: string };
    investments: { valueCents: number; contributedCents: number; gainCents: number };
  };
}

async function entrar(page: Page) {
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
}

/** axe sin `violations`; los `incomplete` (contraste sobre desenfoques) se listan en el informe. */
async function sinFallosDeAxe(page: Page, donde: string) {
  const r = await new AxeBuilder({ page }).analyze();
  const resumen = r.violations.map((v) => ({
    id: v.id,
    impacto: v.impact,
    donde: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
  }));
  if (r.incomplete.length > 0)
    test.info().annotations.push({
      type: `axe incomplete (${donde})`,
      description: r.incomplete.map((i) => `${i.id}: ${i.nodes.length}`).join(", "),
    });
  expect(resumen, `axe en ${donde}`).toEqual([]);
}

test("Inicio: saldo total, una ficha por cuenta y «Gasto de noviembre» (H5, H7; 014)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page);

  // Abre en Inicio, con la fecha del reloj fijo.
  await expect(page).toHaveURL(/\/(#\/inicio)?$/);
  await expect(page.getByRole("heading", { name: "Noviembre", exact: true })).toBeVisible();
  await expect(page.getByText("sábado 7 nov")).toBeVisible();

  // 1. Saldo total con su referencia, «sin contar inversiones» y «datos de las 07:02».
  const hero = page.getByRole("region", { name: "Saldo total" });
  const api = await panelDeLaApi(page);
  await expect(hero.locator(".cifra .sr-only")).toHaveText(eur(api.balance.totalCents));
  await expect(hero).toContainText("con el fondo a precio del 5 nov");
  await expect(hero).toContainText("datos de las 07:02");
  // 2. Evolución de 12 meses, del cierre de diciembre a hoy.
  await expect(hero.getByRole("img", { name: /Saldo total al cierre de cada mes/ })).toBeVisible();
  await expect(hero.locator("[data-mes]")).toHaveCount(12);

  // 3. Cuentas: una ficha por cuenta, con su origen y hora, que lleva a sus movimientos.
  const cuentas = page.getByRole("region", { name: "Cuentas" });
  const fichas = cuentas.getByTestId("ficha-cuenta");
  await expect(fichas.first()).toBeVisible();
  await expect(fichas.first()).toHaveAttribute("href", /^#\/movimientos\?cuenta=/);
  await expect(cuentas).toContainText("Cuenta corriente");
  await expect(cuentas).toContainText(`14.724,04${NB}€`);
  await expect(cuentas).toContainText("MyInvestor cuenta");
  await expect(cuentas).toContainText("extracto · 07:02");
  await expect(cuentas).toContainText("a precio del fondo");

  // 4. Gasto de noviembre (014): la cifra del mes frente a lo normal y tres fichas que llevan a su página.
  const gastoMes = page.getByTestId("gasto-mes");
  await expect(gastoMes.getByRole("heading", { name: "Gasto de noviembre" })).toBeVisible();
  await expect(gastoMes).toContainText(`841,96${NB}€`);
  await expect(gastoMes).toContainText("Lo normal");
  // Este mes aún no se ha cobrado ninguna cuota: a las pendientes, en Recibos (022).
  await expect(gastoMes.getByTestId("ficha-LOANS")).toHaveAttribute(
    "href",
    "#/recibos?ver=prestamos",
  );
  await expect(gastoMes.getByTestId("ficha-SUBSCRIPTIONS")).toHaveAttribute(
    "href",
    "#/recibos?ver=suscripciones",
  );
  await expect(gastoMes.getByTestId("ficha-MONTH")).toHaveAttribute("href", "#/mes");

  // La gráfica del año (cada mes es un botón que lleva a su detalle) y la tabla de recibos.
  const anual = page.getByTestId("gasto-anual");
  await expect(anual).toBeVisible();
  await expect(anual.getByRole("button").first()).toBeVisible();
  const recibos = page.getByTestId("recibos-inicio");
  await expect(recibos).toBeVisible();
  await expect(recibos.getByRole("link", { name: /^Ver todos/ })).toHaveAttribute(
    "href",
    "#/recibos",
  );

  // Lo que se quitó de Inicio (013): frase de la IA, chip del mes, banda de revisión y tarjetas
  // que ahora viven en su página.
  for (const area of ["frase", "gasto", "ingr", "movs", "inv", "pat", "bills", "comun"]) {
    await expect(page.locator(`.inicio [data-area="${area}"]`)).toHaveCount(0);
  }
  await expect(page.locator(".banda")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Noviembre/ })).toHaveCount(0);

  // El raíl tiene cinco entradas; «Movimientos» lleva lo que hay por decidir y «Dashboard» no sale.
  const rail = page.getByRole("navigation", { name: "Secciones" });
  await expect(rail.getByRole("link")).toHaveCount(5);
  await expect(rail.getByRole("link", { name: /^Movimientos ?, \d+ por decidir/ })).toBeVisible();
  await expect(rail.getByRole("link", { name: /Dashboard/ })).toHaveCount(0);
});

test("el detalle del mes (#/mes): categorías que se abren, un movimiento que abre su hoja y volver (H5, H7; 014)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page);
  await page.getByTestId("ficha-MONTH").click();
  await expect(page).toHaveURL(/#\/mes$/);
  await expect(page.getByRole("heading", { name: "Gasto de noviembre" })).toBeVisible();
  await expect(page.getByTestId("mes-total")).toContainText(`841,96${NB}€`);

  // «En qué se ha ido»: cada categoría es una fila que se abre en su sitio.
  await expect(page.getByRole("heading", { name: "En qué se ha ido" })).toBeVisible();
  const casa = page.getByTestId("mes-categoria").filter({ hasText: "Casa" });
  await expect(casa).toContainText(`750,00${NB}€`);
  await expect(casa).toHaveAttribute("aria-expanded", "false");
  await casa.click();
  await expect(casa).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("heading", { name: "Comercios" })).toBeVisible();
  const movimiento = page.locator(".mc-mov").first();
  await expect(movimiento).toBeVisible();

  // Un movimiento abre la hoja editable y Esc la cierra.
  await movimiento.click();
  const hoja = page.getByTestId("hoja-movimiento");
  await expect(hoja).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hoja).toHaveCount(0);
  await casa.click();
  await expect(casa).toHaveAttribute("aria-expanded", "false");

  // Debajo sigue «Adónde fue el dinero».
  await expect(page.getByTestId("flujo")).toBeVisible();

  // Volver a Inicio.
  await page.getByRole("link", { name: "Volver a Inicio" }).click();
  await expect(page).toHaveURL(/#\/inicio$/);
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
});

test("el selector de mes del detalle y la gráfica anual de Inicio llevan a otro mes (014)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page);
  await page.goto("/#/mes");
  await expect(page.getByRole("heading", { name: "Gasto de noviembre" })).toBeVisible();
  await page.getByRole("button", { name: "Mes anterior" }).click();
  await expect(page).toHaveURL(/#\/mes\?mes=2026-10$/);
  await expect(page.getByRole("heading", { name: "Gasto de octubre" })).toBeVisible();

  // Desde Inicio, un mes de la gráfica lleva a su detalle.
  await page.goto("/#/inicio");
  const anual = page.getByTestId("gasto-anual");
  await expect(anual).toBeVisible();
  await anual.getByRole("button").nth(-2).click();
  await expect(page).toHaveURL(/#\/mes\?mes=\d{4}-\d{2}$/);
});

test("Inversiones: el fondo a precio en el saldo y en su cuenta, y su página con la ganancia (003, H7-H9)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page);
  const api = await panelDeLaApi(page);
  expect(api.balance.excludesInvestments).toBe(false);
  expect(api.balance.investmentsPriceDate).toBe("2026-11-05");

  // El saldo total cuenta el fondo a precio y lo dice; la tarjeta de Inversiones ya no está en Inicio.
  const hero = page.getByRole("region", { name: "Saldo total" });
  await expect(hero.locator(".cifra .sr-only")).toHaveText(eur(api.balance.totalCents));
  await expect(hero).toContainText("con el fondo a precio del 5 nov");
  await expect(hero).not.toContainText("sin contar inversiones");
  await expect(page.getByRole("region", { name: "Inversiones" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Cuentas" })).toContainText("a precio del fondo");
  expect(api.investments.gainCents).toBeGreaterThan(0);

  // La página de Inversión (por su ruta, ya no está en el raíl): aportado y compras previstas.
  await page.goto("/#/inversion");
  await expect(page).toHaveURL(/#\/patrimonio\/inversion$/);
  await expect(page.getByRole("heading", { name: "Inversión" })).toBeVisible();
  await expect(page.getByText("Aportado:").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Compras previstas" })).toBeVisible();

  // Las cuentas viven en Patrimonio (013): #/cuentas lleva allí; la de efectivo lleva lo previsto.
  await page.goto("/#/cuentas");
  await expect(page).toHaveURL(/#\/patrimonio$/);
  const cuentas = page
    .getByRole("heading", { name: "Cuentas" })
    .locator("xpath=ancestor::section[1]");
  await expect(cuentas.getByText(/aportaciones? previstas?/).first()).toBeVisible();
});

test("«Tienes N cosas por decidir» está en la hoja de avisos y las abre en Movimientos, con el mismo número", async ({
  page,
}) => {
  await entrar(page);
  // La banda de Inicio ya no existe: la fila vive dentro de la hoja de la burbuja.
  await expect(page.locator(".banda")).toHaveCount(0);
  await page.getByRole("button", { name: /^Avisos/ }).click();
  const hoja = page.getByRole("dialog", { name: "Avisos" });
  const fila = hoja.getByRole("link", { name: /por decidir/ });
  const texto = (await fila.textContent()) ?? "";
  const n = /Tienes (\d+) cosas por decidir\./.exec(texto)?.[1];
  expect(n).toBeTruthy();
  await fila.click();
  await expect(page).toHaveURL(/#\/movimientos\?decidir=1$/);
  await expect(page.getByTestId("review-count")).toHaveText(n as string);
  await expect(
    page.getByRole("link", { name: new RegExp(`^Movimientos ?, ${n} por decidir`) }),
  ).toBeVisible();
  await expect(page.getByTestId("group").first()).toBeVisible();
});

for (const modo of MODOS) {
  for (const ventana of VENTANAS) {
    test(`Inicio en ${modo.name}, ventana ${ventana.name}: axe y captura`, async ({ page }) => {
      await page.setViewportSize(ventana.viewport);
      await page.emulateMedia({ colorScheme: modo.scheme, reducedMotion: "reduce" });
      await entrar(page);
      await expect(page.getByTestId("ficha-cuenta").first()).toBeVisible();
      await expect(page.getByTestId("gasto-mes")).toBeVisible();
      await sinFallosDeAxe(page, `inicio ${modo.name} ${ventana.name}`);
      await page.screenshot({
        path: resolve(CAPTURAS, `web-inicio-${ventana.name}-${modo.name}.png`),
        fullPage: true,
        animations: "disabled",
      });
    });
  }
}

// Encargo 005, P7 (H4): la capa de estado. Una fila de categoría (en el detalle del mes, 014) cambia de fondo al pasar el
// ratón y al pulsar, sin transición, y con Tab el foco se ve.
test("una fila de categoría cambia de fondo al pasar el ratón y al pulsar, y el foco se ve con Tab", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page);
  await page.goto("/#/mes");
  const fila = page.getByTestId("mes-categoria").first();
  await expect(fila).toBeVisible();
  const fondo = () => fila.evaluate((el) => getComputedStyle(el).backgroundImage);
  const alfa = async () => /\/\s*(0?\.\d+|\d+)\s*\)/.exec(await fondo())?.[1];

  await page.mouse.move(2, 2);
  await expect.poll(alfa).toBe("0");
  // El fondo cambia sin transición; desde Cristal 1.6 (016) solo el hundido (`transform`) la lleva.
  expect(await fila.evaluate((el) => getComputedStyle(el).transitionProperty)).not.toMatch(
    /background|all/,
  );

  await fila.hover();
  await expect.poll(alfa).toBe("0.08");

  await page.mouse.down();
  await expect.poll(alfa).toBe("0.1");
  // Cristal 1.6 (016): lo que se pulsa se hunde a 0,97.
  await expect(fila).toHaveCSS("transform", "matrix(0.97, 0, 0, 0.97, 0, 0)");
  await page.mouse.move(2, 2);
  await page.mouse.up();

  await fila.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(fila).toBeFocused();
  expect(await fila.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  expect(await fila.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe("2px");
});
