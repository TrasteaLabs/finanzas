import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const MYINVESTOR = resolve(
  import.meta.dirname,
  "../../../fixtures/inventados/Movimientos Mi Cuenta MyInvestor ES0099990002000000000003.csv",
);

test("importar → revisar → ver", async ({ page }) => {
  // Token erróneo: no entra y lo explica.
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill("token-equivocado");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("alert")).toContainText("token no es válido");

  // Token bueno.
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("link", { name: "Movimientos" })).toBeVisible();

  // Importar MyInvestor (Importar ya no está en el raíl: se llega por su ruta).
  await page.goto("/#/importar");
  await page.getByLabel("Fichero del extracto").setInputFiles(MYINVESTOR);
  const report = page.getByTestId("report");
  await expect(report).toBeVisible();
  await expect(report.getByRole("cell", { name: "0 nuevos", exact: true })).toHaveCount(0);
  await expect(report).toContainText("nuevos");

  // Movimientos muestra filas.
  await page.goto("/#/movimientos");
  await expect(page.getByTestId("fila-mov").first()).toBeVisible();

  // «Por decidir», arriba, con N grupos y el mismo número que el menú (023).
  const decidir = page.getByRole("button", { name: /Por decidir/ });
  const esperan = await page.getByTestId("review-count").textContent();
  await expect(
    page.getByRole("link", { name: new RegExp(`^Movimientos ?, ${esperan} por decidir`) }),
  ).toBeVisible();
  await decidir.click();
  await expect(page).toHaveURL(/#\/movimientos\?decidir=1$/);
  // Una lista corta de decisiones: el detalle de cada una, en su hoja (024).
  const elegir = page.getByRole("button", { name: /^Elegir categoría/ });
  const groups = page.getByTestId("group");
  await expect(elegir).toBeVisible();
  await expect(groups).toHaveCount(0);
  await elegir.click();
  await expect(groups.first()).toBeVisible();
  const before = await groups.count();
  expect(before).toBeGreaterThan(0);

  const first = groups.first();
  const sample = ((await first.locator(".small").textContent()) ?? "").match(
    /(\d{2})\/(\d{2})\/(\d{4})/,
  );
  if (!sample) throw new Error("El grupo no enseña ninguna fecha");
  const month = `${sample[3]}-${sample[2]}`;
  await page.keyboard.press("Escape");
  await expect(groups).toHaveCount(0);

  // Filtro por mes: cada mes cuenta sus decisiones (un comercio de dos meses está en los dos) y, al
  // elegir uno, solo salen sus fechas.
  const select = page.getByRole("combobox", { name: "Mes" });
  const counts = (await select.locator("option").allTextContents()).map((text) =>
    Number(/\((\d+)\)$/.exec(text)?.[1]),
  );
  const [all, ...perMonth] = counts as [number, ...number[]];
  expect(perMonth.length).toBeGreaterThan(0);
  expect(all).toBe(Number(esperan));
  expect(all).toBeLessThanOrEqual(perMonth.reduce((a, b) => a + b, 0));
  expect(all).toBeGreaterThanOrEqual(Math.max(...perMonth));
  const filtered = page.waitForResponse((r) => r.url().endsWith(`/api/review?month=${month}`));
  await select.selectOption(month);
  await filtered;
  await elegir.click();
  await expect(groups.first()).toBeVisible();
  // Cada grupo enseña "dd/mm/aaaa descripción · dd/mm/aaaa descripción…": solo vale la fecha inicial.
  await expect
    .poll(async () => {
      const lines = await groups.locator(".small").allTextContents();
      const months = lines
        .flatMap((line) => line.split(" · "))
        .map((part) => /^(\d{2})\/(\d{2})\/(\d{4})/.exec(part))
        .map((m) => (m ? `${m[3]}-${m[2]}` : "sin fecha"));
      return [...new Set(months)];
    })
    .toEqual([month]);
  await page.keyboard.press("Escape");
  await select.selectOption("");
  await elegir.click();
  await expect(groups).toHaveCount(before);

  // Corregir el primero: escribir y Enter.
  const input = first.getByRole("combobox");
  await input.fill("ocio");
  await input.press("Enter");
  await expect(page.locator(".ok")).toContainText("Regla creada");
  await expect(groups).toHaveCount(before - 1);

  // La regla aparece en Categorías y reglas.
  await page.goto("/#/categorias");
  await page.getByRole("button", { name: /^Reglas/ }).click();
  await expect(page.getByTestId("rule")).toHaveCount(1);
  await expect(page.getByTestId("rule").first()).toContainText("Ocio");

  // El gasto del mes del movimiento (lo que alimenta «Gasto de <mes>» y su detalle): lleva Ocio y viajes.
  const dashboard = await page.request.get(`/api/dashboard?month=${month}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  expect(dashboard.ok()).toBe(true);
  const { categories } = (await dashboard.json()) as { categories: { name: string }[] };
  expect(categories.map((c) => c.name)).toContain("Ocio y viajes");

  // Y la ruta antigua del dashboard lleva a Inicio.
  await page.goto("/#/dashboard");
  await expect(page).toHaveURL(/#\/inicio$/);

  // Reimportar: 0 nuevos.
  await page.goto("/#/importar");
  await page.getByLabel("Fichero del extracto").setInputFiles(MYINVESTOR);
  await expect(
    page.getByTestId("report").getByRole("cell", { name: "0 nuevos", exact: true }),
  ).toBeVisible();
});

test("notificaciones → pareja dudosa → confirmar en la web", async ({ page, request }) => {
  const auth = { Authorization: `Bearer ${TOKEN}` };
  const samples = JSON.parse(
    readFileSync(
      resolve(
        import.meta.dirname,
        "../../../fixtures/inventados/notificaciones/notificaciones.json",
      ),
      "utf8",
    ),
  ).notifications as unknown[];
  expect(samples).toHaveLength(8);

  // Las 8 muestras por la API.
  const ingest = await request.post("/api/ingest/events", {
    headers: auth,
    data: {
      device: "e2e",
      events: samples.map((notification, i) => ({
        type: "NOTIFICATION",
        localEventId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
        capturedAt: "2026-11-04T08:00:00.000Z",
        notification,
      })),
    },
  });
  expect(ingest.ok()).toBe(true);

  // Un extracto sintético con el mismo importe que el pago de Librería Central (12,40 €), pero con
  // otro comercio: el servidor no se atreve a fundirlos y propone la pareja.
  const csv = [
    "Fecha de operación;Fecha de valor;Concepto;Importe;Divisa",
    "04/11/2026;04/11/2026;TIENDA CENTRO 0231;-12,40;EUR",
  ].join("\r\n");

  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("link", { name: "Movimientos" })).toBeVisible();
  await page.goto("/#/importar");
  await page
    .getByLabel("Fichero del extracto")
    .setInputFiles({ name: "sintetico.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(
    page.getByTestId("report").getByRole("cell", { name: "1 nuevo", exact: true }),
  ).toBeVisible();

  // «Por decidir» enseña la pareja (por la ruta de antes, que sigue valiendo).
  await page.goto("/#/cola");
  await page.getByRole("button", { name: /¿Es el mismo pago\?/ }).click();
  const match = page.getByTestId("match");
  await expect(match).toHaveCount(1);
  await expect(match).toContainText("Librería Central");
  await expect(match).toContainText("TIENDA CENTRO 0231");
  await expect(page.getByTestId("hidden-content")).toBeVisible();

  // Confirmarla: desaparece.
  await match.getByRole("button", { name: "Sí, es el mismo" }).click();
  await expect(page.getByTestId("match")).toHaveCount(0);

  // El asiento del banco queda conciliado.
  await page.goto("/#/movimientos");
  await page.getByText("Más filtros").click();
  await page.getByLabel("Estado").selectOption("RECONCILED");
  await expect(
    page.getByTestId("fila-mov").filter({ hasText: "TIENDA CENTRO 0231" }),
  ).toContainText("Comprobado con el banco");
});
