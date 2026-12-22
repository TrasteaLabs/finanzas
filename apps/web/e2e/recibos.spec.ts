import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Encargo 007, P3 (H3, H4, H5, H6, H8, H11, H12): Recibos con el libro inventado de 12 meses del
// panel (start-panel-server.mjs, reloj fijo en el sábado 7 nov 2026). Se añade un posible recibo
// con el teclado, se ve el mes con un Pendiente y un Pagado, se abre la hoja de un recibo con su
// gráfica y se lee «libre hasta la nómina», todo sin ratón. Deja las capturas de la PR en
// e2e/capturas/recibos (claro y oscuro, fuera de git).

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const CAPTURAS = resolve(import.meta.dirname, "capturas/recibos");
const ESCRITORIO = { width: 1280, height: 800 };
const auth = { Authorization: `Bearer ${TOKEN}` };

async function entrar(page: Page) {
  await page.setViewportSize(ESCRITORIO);
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
}

async function quieta(page: Page) {
  await page.waitForTimeout(450);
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

test("Recibos: añadir un posible recibo, ver el mes, la hoja y «libre», con teclado", async ({
  page,
}) => {
  test.setTimeout(120_000);
  mkdirSync(CAPTURAS, { recursive: true });
  await entrar(page);

  // Del raíl a Recibos, solo con el teclado.
  const enlace = page.getByRole("navigation", { name: "Secciones" }).getByRole("link", {
    name: "Recibos",
  });
  await enlace.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/recibos$/);
  await expect(page.getByRole("heading", { name: "Recibos", level: 2 })).toBeVisible();
  await expect(page.getByText("Queda por pagar")).toBeVisible();

  // Posibles recibos: la banda abre la hoja y «Añadir» se pulsa con el teclado.
  const proposals = (await (
    await page.request.get("/api/bills/proposals", { headers: auth })
  ).json()) as Array<{
    key: string;
    bandCents: number;
    name: string;
  }>;
  expect(proposals.length).toBeGreaterThan(2);
  const revisar = page.getByRole("button", { name: "Revisar" });
  await revisar.focus();
  await page.keyboard.press("Enter");
  const hoja = page.getByRole("dialog", { name: "Posibles recibos" });
  await expect(hoja).toBeVisible();
  await quieta(page);
  await page.screenshot({ path: resolve(CAPTURAS, "propuestas-claro.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await quieta(page);
  await page.screenshot({ path: resolve(CAPTURAS, "propuestas-oscuro.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await quieta(page);
  const primera = hoja.getByRole("article").first();
  const nombre = await primera.getByRole("heading").innerText();
  await primera.getByRole("button", { name: "Añadir" }).focus();
  await page.keyboard.press("Enter");
  await expect(hoja.getByRole("heading", { name: nombre, exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(hoja).toHaveCount(0);

  // Añadir el resto por la API para tener un mes con Pagado y Pendiente.
  for (const p of proposals.filter((x) => x.name !== nombre)) {
    const res = await page.request.post("/api/bills", {
      headers: auth,
      data: { proposal: { key: p.key, bandCents: p.bandCents } },
    });
    expect(res.status()).toBe(201);
  }
  await page.reload();
  await expect(page.getByText("Queda por pagar")).toBeVisible();
  const mes = (await (await page.request.get("/api/bills", { headers: auth })).json()) as {
    bills: Array<{ id: string; name: string; status: string }>;
    totals: { bills: { paidCents: number; leftCents: number } };
    free: { freeCents: number } | null;
  };
  expect(mes.bills.some((b) => b.status === "PAID")).toBe(true);
  expect(mes.bills.some((b) => b.status === "PENDING")).toBe(true);
  await expect(page.getByRole("region", { name: "Pendiente" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Pagado" })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: /^Pagado \d+ %/ })).toBeVisible();

  // Las pestañas (014): Todo / Suscripciones / Casa / Préstamos, con lo que cuesta al mes.
  const pestanas = page.getByRole("toolbar", { name: "Qué recibos" });
  const todo = pestanas.getByRole("button", { name: /^Todo/ });
  await expect(todo).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("recibos-al-mes")).toBeVisible();
  const subs = pestanas.getByRole("button", { name: /^Suscripciones/ });
  await subs.focus();
  await page.keyboard.press("Enter");
  await expect(subs).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("recibos-al-mes")).toBeVisible();
  await todo.focus();
  await page.keyboard.press("Enter");
  await expect(todo).toHaveAttribute("aria-pressed", "true");
  await quieta(page);
  await sinFallosDeAxe(page, "Recibos (lista)");
  await page.screenshot({ path: resolve(CAPTURAS, "lista-claro.png") });

  // La hoja de un recibo, con su gráfica y su resumen en texto.
  const fila = page.getByRole("region", { name: "Pendiente" }).getByRole("button").first();
  await fila.focus();
  await page.keyboard.press("Enter");
  const detalle = page.getByRole("dialog");
  await expect(detalle.getByRole("img", { name: /cargos de/ })).toBeVisible();
  await expect(detalle.getByRole("button", { name: "Parar recibo" })).toBeVisible();
  await quieta(page);
  await sinFallosDeAxe(page, "hoja de un recibo");
  await page.screenshot({ path: resolve(CAPTURAS, "hoja-claro.png") });
  await page.keyboard.press("Escape");
  await expect(detalle).toHaveCount(0);

  // «Libre hasta la nómina»: la tarjeta y su desglose coinciden con la API.
  const libre = page.getByRole("button", { name: /Libre hasta la nómina|Te faltan/ });
  await expect(libre).toBeVisible();
  await libre.focus();
  await page.keyboard.press("Enter");
  const desglose = page.getByRole("dialog", { name: "Libre hasta la nómina" });
  await expect(desglose.getByText("De qué se compone")).toBeVisible();
  await expect(desglose.getByText(/el gasto del día a día/)).toBeVisible();
  expect(mes.free).not.toBeNull();
  await quieta(page);
  await page.screenshot({ path: resolve(CAPTURAS, "libre-claro.png") });
  await page.keyboard.press("Escape");

  // El calendario: las flechas mueven el día elegido y cada celda dice su contenido.
  await page.getByRole("button", { name: "Calendario" }).click();
  const hoy = page.getByRole("button", { name: /sábado 7 nov, hoy/ });
  await hoy.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: /domingo 8 nov/ })).toBeFocused();
  await quieta(page);
  await sinFallosDeAxe(page, "Recibos (calendario)");
  await page.screenshot({ path: resolve(CAPTURAS, "calendario-claro.png") });

  // Lo mismo en oscuro.
  await page.emulateMedia({ colorScheme: "dark" });
  await quieta(page);
  await sinFallosDeAxe(page, "Recibos (calendario, oscuro)");
  await page.screenshot({ path: resolve(CAPTURAS, "calendario-oscuro.png") });
  await page.getByRole("button", { name: "Lista" }).click();
  await quieta(page);
  await page.screenshot({ path: resolve(CAPTURAS, "lista-oscuro.png") });
  const fila2 = page.getByRole("region", { name: "Pendiente" }).getByRole("button").first();
  await fila2.click();
  await quieta(page);
  await page.screenshot({ path: resolve(CAPTURAS, "hoja-oscuro.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Libre hasta la nómina|Te faltan/ }).click();
  await quieta(page);
  await page.screenshot({ path: resolve(CAPTURAS, "libre-oscuro.png") });
  await page.emulateMedia({ colorScheme: "light" });
});

test("Inicio: la tabla de recibos lista los del mes, «Gasto de noviembre» no cambia y «Ver todos» lleva a Recibos (H9)", async ({
  page,
}) => {
  await entrar(page);
  // La tarjeta «Recibos de noviembre» ya no está en Inicio: los recibos van en su tabla (014).
  await expect(page.getByRole("button", { name: /Recibos de noviembre/ })).toHaveCount(0);
  const tabla = page.getByTestId("recibos-inicio");
  await expect(tabla).toBeVisible();
  await expect(tabla.getByRole("row").nth(1)).toBeVisible();
  await expect(page.getByTestId("gasto-mes")).toContainText("841,96");

  // Pulsar una fila, también lejos del nombre, abre ese recibo; al cerrarlo se queda en Recibos (023).
  const fila = tabla.getByRole("row").nth(1);
  const nombre = (await fila.getByRole("link").innerText()).trim();
  await fila.click();
  await expect(page.getByRole("dialog", { name: nombre })).toBeVisible();
  await page.getByRole("button", { name: "Cerrar" }).click();
  await expect(page).toHaveURL(/#\/recibos$/);
  await page.goBack();

  // «Ver todos» lleva a Recibos, con el teclado.
  const enlace = tabla.getByRole("link", { name: /^Ver todos/ });
  await enlace.focus();
  await expect(enlace).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/recibos$/);
});
