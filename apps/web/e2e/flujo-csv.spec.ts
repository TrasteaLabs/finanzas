import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Encargo 010, P4 (H17, H18, H20): «Adónde fue el dinero» en el detalle del mes (`#/mes`, 013) y «Descargar CSV» en Movimientos,
// solo con teclado, sobre el servidor del panel (libro inventado, reloj fijo en el sábado 7 nov 2026).

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const AUTH = { Authorization: `Bearer ${TOKEN}` };

async function entrar(page: Page, hash = "") {
  await page.goto(`/${hash}`);
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByLabel("Token de acceso").press("Enter");
}

test("el diagrama dice la frase, cuadra con la API y su lista de cifras se abre con el teclado (H17, H20)", async ({
  page,
}) => {
  await entrar(page);
  // Inicio no lleva el diagrama: está en el detalle del mes, al que lleva la ficha del mes de «Gasto de noviembre».
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
  await expect(page.getByTestId("flujo")).toHaveCount(0);
  const ficha = page.getByTestId("ficha-MONTH");
  await ficha.focus();
  await expect(ficha).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/mes$/);
  await expect(page.getByRole("heading", { name: "Gasto de noviembre" })).toBeVisible();
  const flujo = page.getByTestId("flujo");
  await expect(flujo.getByRole("heading", { name: "Adónde fue el dinero" })).toBeVisible();
  await expect(flujo.locator(".flujo-resumen")).toContainText(/^En noviembre \(.*\) entraron/);

  // La suma de cada lado, la de la API, y el SVG con la misma frase para el lector de pantalla.
  const f = await (await page.request.get("/api/reports/flow", { headers: AUTH })).json();
  const suma = (nodes: { cents: number }[]) => nodes.reduce((n, x) => n + x.cents, 0);
  expect(suma(f.sources)).toBe(suma(f.uses));
  const frase = await flujo.locator(".flujo-resumen").innerText();
  await expect(flujo.getByRole("img")).toHaveAttribute("aria-label", frase);

  // Cada bloque con nombre, importe y %; «Te quedan» lleva rayas.
  await expect(flujo.locator(".flujo-lado li").first()).toContainText("%");
  if (f.uses.some((u: { kind: string }) => u.kind === "LEFT")) {
    await expect(flujo.locator("rect.k-left")).toHaveAttribute("fill", /^url\(#/);
  }

  // «Ver las cifras en lista» con el teclado.
  const boton = flujo.getByRole("button", { name: "Ver las cifras en lista" });
  await boton.focus();
  await expect(boton).toBeFocused();
  await page.keyboard.press("Enter");
  const tabla = flujo.getByRole("table");
  await expect(tabla).toBeVisible();
  await expect(tabla.getByRole("row")).toHaveCount(1 + 2 + f.sources.length + f.uses.length);

  const results = await new AxeBuilder({ page }).include('[data-testid="flujo"]').analyze();
  expect(
    results.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target) })),
  ).toEqual([]);
});

test("«Descargar CSV» baja los movimientos filtrados con BOM, «;» y coma decimal (H17)", async ({
  page,
}) => {
  await entrar(page, "#/movimientos?desde=2026-11-01&hasta=2026-11-30");
  // Desde/Hasta y «Descargar CSV» viven dentro de «Más filtros».
  await page.getByText("Más filtros").click();
  await expect(page.getByLabel("Desde")).toHaveValue("2026-11-01");
  const boton = page.getByRole("button", { name: "Descargar CSV" });
  await expect(boton).toBeEnabled();
  await boton.focus();
  await expect(boton).toBeFocused();
  const descarga = page.waitForEvent("download");
  await page.keyboard.press("Enter");
  const file = await descarga;
  expect(file.suggestedFilename()).toBe("movimientos-2026-11-01_2026-11-30.csv");
  const path = await file.path();
  const bytes = await readFile(path);
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const lines = bytes.toString("utf8").slice(1).split("\r\n");
  expect(lines[0]).toBe("Fecha;Cuenta;Concepto;Categoría;Importe;Estado");
  expect(lines.at(-1)).toBe("");
  const rows = lines.slice(1, -1);
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(row).toMatch(/^2026-11-\d\d;/);
  expect(rows.some((r) => /;-?\d+,\d{2};/.test(r))).toBe(true);
  await expect(
    page.getByText(/Descargado movimientos-2026-11-01_2026-11-30\.csv \(\d+ filas?\)\./),
  ).toBeVisible();
});
