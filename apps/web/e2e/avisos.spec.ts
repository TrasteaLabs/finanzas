import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

// Encargo 008, P3 (H9, H10, H13, H14, H16; 013: los avisos viven en la burbuja de Inicio): los avisos y sus ajustes, solo con teclado,
// sobre el servidor del panel (libro inventado, reloj fijo en el sábado 7 nov 2026). Lo monta
// start-panel-server.mjs: dos avisos informativos que salen solos de los datos (dinero parado e hito
// del patrimonio), un aviso importante inventado («el recibo del Gimnasio no ha llegado») y el
// resumen de la semana del 26 oct, que hace solo la pasada. Al terminar deja los ajustes como estaban.

const TOKEN = "e2e-token-de-prueba-0123456789abcdef0123456789";
const AUTH = { Authorization: `Bearer ${TOKEN}` };

test.describe.configure({ mode: "serial" });

async function entrar(page: Page) {
  await page.goto("/");
  await page.getByLabel("Token de acceso").fill(TOKEN);
  await page.getByLabel("Token de acceso").press("Enter");
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
}

/** Lleva el foco con el teclado (sin ratón) y pulsa. */
async function pulsar(
  page: Page,
  name: string | RegExp,
  role: "button" | "link" | "switch" = "button",
) {
  const target = page.getByRole(role, { name });
  await target.focus();
  await expect(target).toBeFocused();
  await page.keyboard.press(role === "switch" ? "Space" : "Enter");
}

test.afterAll(async ({ request }) => {
  // Los ajustes vuelven a los de por defecto para no mover a los demás e2e.
  const defaults = await request.get("/api/alerts/settings", { headers: AUTH });
  const current = (await defaults.json()) as Record<string, unknown>;
  await request.put("/api/alerts/settings", {
    headers: AUTH,
    data: {
      ...current,
      enabled: {
        PACE: true,
        BILL_LATE: true,
        BILL_UP: true,
        PAYDAY_SHORT: true,
        SAVINGS_RATE: true,
        IDLE_MONEY: true,
        MILESTONE: true,
        WEEKLY: true,
      },
    },
  });
});

/** Abre la hoja «Avisos» desde la burbuja de la cabecera con el teclado. */
async function abrirAvisos(page: Page, name: string | RegExp = /^Avisos/) {
  await pulsar(page, name);
  const hoja = page.getByRole("dialog", { name: "Avisos" });
  await expect(hoja).toBeVisible();
  return hoja;
}

test("la burbuja cuenta los importantes, la hoja los lista y «Entendido» quita uno, también tras recalcular", async ({
  page,
}) => {
  await entrar(page);
  // La burbuja lleva el número y su etiqueta con palabras; Inicio ya no tiene la tarjeta de avisos.
  await expect(page.getByRole("heading", { name: "Avisos" })).toHaveCount(0);
  const burbuja = page.getByRole("button", { name: "Avisos, 1 importante" });
  await expect(burbuja).toBeVisible();
  await expect(burbuja).toContainText("1");

  const hoja = await abrirAvisos(page, "Avisos, 1 importante");
  const gym = hoja.getByRole("button", { name: /^Importante, Recibo: El recibo de Gimnasio/ });
  await expect(gym).toBeVisible();

  await pulsar(page, "Entendido: El recibo de Gimnasio no ha llegado");
  await expect(gym).toHaveCount(0);
  await expect(
    page.getByRole("status").filter({ hasText: "No te lo vuelvo a decir" }),
  ).toBeVisible();
  // La burbuja se queda sin número con el último aviso importante.
  await page.keyboard.press("Escape");
  await expect(hoja).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Avisos", exact: true })).toBeVisible();

  // Recalcular no lo devuelve: el servidor se acuerda del «Entendido».
  const run = await page.request.post("/api/alerts/recompute", { headers: AUTH });
  expect(run.ok()).toBe(true);
  await page.reload();
  await expect(page.getByTestId("gasto-mes")).toBeVisible();
  const otra = await abrirAvisos(page, "Avisos");
  await expect(otra.getByRole("button", { name: /Gimnasio/ })).toHaveCount(0);
  const list = (await (await page.request.get("/api/alerts", { headers: AUTH })).json()) as {
    open: { key: string }[];
    recent: { key: string; state: string }[];
  };
  expect(list.open.map((a) => a.key)).not.toContain("retraso:gimnasio:2026-11-05");
  expect(list.recent.find((a) => a.key === "retraso:gimnasio:2026-11-05")?.state).toBe("DISMISSED");
});

test("la hoja de avisos lleva «Tu semana» con su gráfica, la fila de «Por decidir», y Esc la cierra", async ({
  page,
}) => {
  await entrar(page);
  // «Tu semana» ya no es una tarjeta de Inicio: está dentro de la hoja.
  await expect(page.getByRole("heading", { name: "Tu semana" })).toHaveCount(0);
  const hoja = await abrirAvisos(page);
  await expect(hoja.getByRole("heading", { name: "Tu semana" })).toBeVisible();
  await expect(hoja.getByText("Lo que ha pasado")).toBeVisible();
  await expect(hoja.getByRole("img", { name: /media/ })).toBeVisible();
  // Con movimientos sin clasificar, la fila de «Por decidir» sustituye a la antigua banda.
  await expect(hoja.getByRole("link", { name: /por decidir/ })).toHaveAttribute(
    "href",
    "#/movimientos?decidir=1",
  );
  await page.keyboard.press("Escape");
  await expect(hoja).toHaveCount(0);
});

test("Inicio con avisos: axe no ve fallos, ni con la hoja de avisos abierta", async ({ page }) => {
  await entrar(page);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations.map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target) })),
  ).toEqual([]);

  await abrirAvisos(page);
  const conHoja = await new AxeBuilder({ page }).analyze();
  expect(
    conHoja.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.slice(0, 3).map((n) => n.target),
    })),
  ).toEqual([]);
});

test("Ajustes: apagar un tipo con el teclado, guardar y que siga apagado al recargar", async ({
  page,
}) => {
  await entrar(page);
  await pulsar(page, "Ajustes", "link");
  await expect(page.getByRole("heading", { name: "Ajustes" })).toBeVisible();
  // La portada de Ajustes (021): los avisos tienen su página.
  await pulsar(page, /^Avisos/, "link");
  await expect(page.getByRole("heading", { name: "Avisos", level: 2 })).toBeVisible();
  const idle = page.getByRole("switch", { name: /Dinero parado/ });
  await expect(idle).toHaveAttribute("aria-checked", "true");
  await pulsar(page, /Dinero parado/, "switch");
  await expect(idle).toHaveAttribute("aria-checked", "false");
  await expect(idle).toContainText("Apagado");
  await pulsar(page, /^Guardar$/);
  await expect(page.getByText("Guardado")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("switch", { name: /Dinero parado/ })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
});
