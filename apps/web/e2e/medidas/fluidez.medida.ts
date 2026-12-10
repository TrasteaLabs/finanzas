import { type CDPSession, chromium, expect, type Page, test } from "@playwright/test";
import { contarFotogramas, type EventoTraza } from "../../src/perf/traza";

// Encargo 005, P6: fotogramas lentos de 4 transiciones de la web, 20 repeticiones cada una dentro
// de una traza CDP, en dos pasadas. Solo imprime porcentajes y cuentas: ni importes ni nombres.
// Se lanza con `pnpm --filter @finanzas/web medir` (las medidas salen por consola).

const REPETICIONES = 20;
const PASADAS = 2;
const TOKEN = process.env.E2E_TOKEN ?? "";
const real = process.env.MEDIR_REAL === "1";
const canal = process.env.MEDIR_CANAL ?? "chrome";
const pausa = (page: Page, ms: number) => page.waitForTimeout(ms);

type Transicion = (page: Page) => Promise<void>;

/** Una vuelta de cada transición. Cada una termina con la pantalla como empezó. */
const TRANSICIONES: Record<string, Transicion> = {
  raíl: async (page) => {
    const rail = page.getByRole("navigation", { name: "Secciones" });
    await rail.getByRole("link", { name: "Movimientos" }).click();
    await pausa(page, 450);
    await rail.getByRole("link", { name: "Inicio" }).click();
    await pausa(page, 450);
  },
  panel: async (page) => {
    await page.locator(".grupos button").first().click();
    await page.getByRole("dialog").waitFor();
    await pausa(page, 450);
    await page.getByRole("button", { name: "Cerrar" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await pausa(page, 300);
  },
  "grafica-raton": async (page) => {
    const caja = await page.getByRole("img", { name: /Saldo total al cierre/ }).boundingBox();
    if (!caja) throw new Error("No se encontró la gráfica del saldo");
    const y = caja.y + caja.height / 2;
    await page.mouse.move(caja.x + 4, y);
    await page.mouse.move(caja.x + caja.width - 4, y, { steps: 40 });
    await page.mouse.move(caja.x + 4, y, { steps: 40 });
    await page.mouse.move(2, 2);
    await pausa(page, 100);
  },
  "desplazar-inicio": async (page) => {
    await page.mouse.move(640, 500);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, 120);
      await pausa(page, 30);
    }
    await pausa(page, 150);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -120);
      await pausa(page, 30);
    }
    await pausa(page, 150);
  },
};

async function trazar(cdp: CDPSession, accion: () => Promise<void>): Promise<EventoTraza[]> {
  const eventos: EventoTraza[] = [];
  const alRecibir = (e: { value: object[] }) => {
    for (const ev of e.value) eventos.push(ev as EventoTraza);
  };
  cdp.on("Tracing.dataCollected", alRecibir);
  const fin = new Promise<void>((ok) => cdp.once("Tracing.tracingComplete", () => ok()));
  await cdp.send("Tracing.start", {
    transferMode: "ReportEvents",
    categories: "-*,disabled-by-default-devtools.timeline.frame",
  });
  try {
    await accion();
  } finally {
    await cdp.send("Tracing.end");
    await fin;
    cdp.off("Tracing.dataCollected", alRecibir);
  }
  return eventos;
}

test("fluidez de las 4 transiciones de la web", async () => {
  const contexto = await chromium.launchPersistentContext(process.env.MEDIR_PERFIL ?? "", {
    ...(canal === "chromium" ? {} : { channel: canal }),
    headless: false,
    viewport: { width: 1280, height: 800 },
    colorScheme: "light",
    ...(process.env.MEDIR_URL ? { baseURL: process.env.MEDIR_URL } : {}),
  });
  try {
    const page = contexto.pages()[0] ?? (await contexto.newPage());
    await page.goto("/");
    const acceso = page.getByLabel("Token de acceso");
    if (await acceso.isVisible().catch(() => false)) {
      if (real) throw new Error("Falta entrar: abre el perfil y pega tu token.");
      await acceso.fill(TOKEN);
      await page.getByRole("button", { name: "Entrar" }).click();
    }
    await expect(page.getByRole("region", { name: "Saldo total" })).toBeVisible({
      timeout: 30_000,
    });
    const version = contexto.browser()?.version() ?? "?";
    console.log(`Chrome ${version} · ${REPETICIONES} repeticiones · ${PASADAS} pasadas`);

    const cdp = await contexto.newCDPSession(page);
    const grep = process.env.MEDIR_SOLO;
    for (const [nombre, vuelta] of Object.entries(TRANSICIONES)) {
      if (grep && nombre !== grep) continue;
      for (let pasada = 1; pasada <= PASADAS; pasada++) {
        await page.goto("/#/inicio");
        await expect(page.getByRole("region", { name: "Saldo total" })).toBeVisible();
        await pausa(page, 800);
        for (let i = 0; i < 2; i++) await vuelta(page); // calentamiento, fuera de la traza
        const eventos = await trazar(cdp, async () => {
          for (let i = 0; i < REPETICIONES; i++) await vuelta(page);
        });
        if (process.env.MEDIR_DEPURAR) {
          const cuenta = new Map<string, number>();
          for (const e of eventos) {
            const r = (e.args?.frame_reporter ?? e.args?.chrome_frame_reporter) as
              | { state?: string; layer_tree_host_id?: number }
              | undefined;
            const k = `${e.name}|${e.ph}|${r?.layer_tree_host_id ?? "-"}|${r?.state ?? "-"}`;
            cuenta.set(k, (cuenta.get(k) ?? 0) + 1);
          }
          console.log(`eventos: ${eventos.length}; ${JSON.stringify([...cuenta])}`);
        }
        const t = contarFotogramas(eventos);
        console.log(
          `MEDIDA ${nombre} pasada ${pasada}: ${t.lentos}/${t.total} lentos = ${t.porcentaje.toFixed(1)} %`,
        );
      }
    }
  } finally {
    await contexto.close();
  }
});
