/**
 * Servidor de pruebas con datos inventados, para hacer capturas de la app sin datos reales
 * (encargo 008 de la web de Trastea Labs). No es un modo demo: es una herramienta de desarrollo,
 * fuera del producto, como los servidores de los e2e.
 *
 * Arranca la API empaquetada con una base nueva en una carpeta temporal (nunca `data/` ni el
 * servidor de casa), con el reloj fijo y la IA apagada, y la llena por la propia API con una casa
 * inventada desde cero: una cuenta, doce meses de movimientos con comercios genéricos, reglas de
 * categoría, una hipoteca, el valor de la vivienda, los recibos que detecta y un objetivo. Todo
 * pasa por la API, así que cada asiento pasa por `assertBalanced` como cualquier otro.
 *
 * Uso (desde la raíz, con api y web compiladas):
 *   node scripts/datos-inventados.mjs [--port 18900] [--now 2026-11-09T10:41:00+01:00]
 * El reloj por defecto es el de las capturas de la web (lunes 9 nov, con recibos pendientes).
 * Se queda sirviendo la web en http://127.0.0.1:<puerto> hasta que se para; al parar borra la
 * base. El token se imprime al arrancar. Para el móvil (variante dev):
 *   adb -s emulator-<puerto> reverse tcp:18900 tcp:18900  y servidor http://localhost:18900
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "18900" },
    now: { type: "string", default: "2026-11-09T10:41:00+01:00" },
  },
});
const port = values.port;
const seedPort = String(Number(port) + 1);
const NOW = values.now;
const token = "datos-inventados-0123456789abcdef0123456789abcdef";

const root = resolve(import.meta.dirname, "..");
const serverJs = join(root, "apps", "api", "dist", "server.js");
if (!existsSync(serverJs) || !existsSync(join(root, "apps", "web", "dist", "index.html"))) {
  console.error(
    "Falta compilar: pnpm --filter @finanzas/api build && pnpm --filter @finanzas/web build",
  );
  process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), "finanzas-inventados-"));
const CSV = "cuenta-inventada.csv";
const manifestPath = join(dir, "manifest.json");
writeFileSync(
  manifestPath,
  JSON.stringify({
    version: 1,
    accounts: [
      {
        id: "corriente",
        name: "Cuenta corriente",
        institution: "Banco de ejemplo",
        openingDate: "2025-12-01",
        openingBalanceCents: 410000,
        openingSource: { kind: "independent", note: "Inventada para las capturas." },
        parsers: ["myinvestor"],
        files: [CSV],
        cards: [{ last4: "0000", alias: "Tarjeta" }],
        notificationPackages: [],
      },
    ],
  }),
);

const env = (p) => ({
  ...process.env,
  FINANZAS_TOKEN: token,
  FINANZAS_PORT: p,
  FINANZAS_HOST: "127.0.0.1",
  FINANZAS_DB_PATH: join(dir, "inventados.sqlite"),
  FINANZAS_MANIFEST: manifestPath,
  FINANZAS_TEST_NOW: NOW,
  AI_PROVIDER: "none",
  NODE_ENV: "test",
});

// ---------------------------------------------------------------------------------------------
// Los movimientos: doce meses inventados, del 1 dic 2025 al día anterior a `NOW`.

/** Generador fijo (mulberry32): mismos datos en cada arranque. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(8);
/** Un importe entre `min` y `max` euros, redondeado a 5 céntimos. */
const between = (min, max) => Math.round((min + rand() * (max - min)) * 20) * 5;

// Hipoteca inventada: 150.000 € a 25 años al 2,35 %, cuota fija (sistema francés).
const LOAN = { principal: 15_000_000, months: 300, rate: 0.0235 };
const r = LOAN.rate / 12;
const CUOTA = Math.round((LOAN.principal * r) / (1 - (1 + r) ** -LOAN.months));

const RULES = [
  ["NOMINA", "nomina"],
  ["SUPERMERCADO", "supermercado"],
  ["FRUTERIA", "supermercado"],
  ["PANADERIA", "supermercado"],
  ["BAR ", "restaurantes"],
  ["PIZZERIA", "restaurantes"],
  ["LUZ ", "casa"],
  ["AGUA ", "casa"],
  ["FIBRA", "casa"],
  ["GASOLINERA", "transporte"],
  ["AUTOBUS", "transporte"],
  ["FARMACIA", "salud"],
  ["GIMNASIO", "salud"],
  ["CINE", "ocio-viajes"],
  ["MUSICA", "suscripciones"],
  ["SERIES", "suscripciones"],
  ["FERRETERIA", "compras"],
  ["LIBRERIA", "compras"],
  ["ROPA", "compras"],
  ["SEGURO", "seguros-impuestos"],
];

function movements() {
  const out = [];
  const end = new Date(NOW);
  const add = (y, m, d, concept, cents) => {
    const date = new Date(Date.UTC(y, m, d));
    if (date >= end) return;
    const dd = String(date.getUTCDate()).padStart(2, "0");
    const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
    const f = `${dd}/${mm}/${date.getUTCFullYear()}`;
    const euros = (cents / 100).toFixed(2).replace(".", ",");
    out.push({ date, line: `${f};${f};${concept};${euros};EUR` });
  };
  for (let i = 0; i < 12; i++) {
    const y = 2025 + Math.floor((11 + i) / 12);
    const m = (11 + i) % 12;
    add(y, m, 28, "NOMINA EMPRESA DE EJEMPLO SL", m === 5 || m === 11 ? 410000 : 230000);
    add(y, m, 1, "PRESTAMO 0001 CUOTA", -CUOTA);
    add(y, m, 6, "LUZ SUR ENERGIA", -between(42, 78));
    add(y, m, 10, "FIBRA Y MOVIL CASA", -4500);
    add(y, m, 5, "GIMNASIO DEL BARRIO", -3490);
    add(y, m, 15, "MUSICA EN STREAMING", -1099);
    add(y, m, 18, "SERIES EN CASA", -999);
    if (m % 2 === 0) add(y, m, 12, "AGUA MUNICIPAL", -between(28, 36));
    if (m === 2) add(y, m, 3, "SEGURO DEL HOGAR", -21000);
    for (const d of [3, 10, 17, 24]) add(y, m, d, "SUPERMERCADO LA DESPENSA", -between(55, 95));
    for (const d of [7, 21]) add(y, m, d, "FRUTERIA LA HUERTA", -between(12, 24));
    add(y, m, 14, "PANADERIA SAN ROQUE", -between(8, 14));
    add(y, m, 9, "BAR EL RINCON", -between(18, 34));
    add(y, m, 23, "PIZZERIA LA ESQUINA", -between(28, 46));
    for (const d of [8, 22]) add(y, m, d, "GASOLINERA LA RUTA", -between(45, 60));
    add(y, m, 2, "AUTOBUS BONO MENSUAL", -2000);
    if (rand() < 0.6) add(y, m, 16, "FARMACIA CENTRAL", -between(9, 30));
    if (rand() < 0.5) add(y, m, 19, "CINE CENTRO", -between(14, 22));
    if (rand() < 0.4) add(y, m, 25, "FERRETERIA EL TORNILLO", -between(12, 40));
    if (rand() < 0.3) add(y, m, 13, "LIBRERIA PAPEL Y TINTA", -between(15, 30));
    if (m === 0 || m === 6 || m === 10) add(y, m, 11, "TIENDA DE ROPA", -between(45, 90));
  }
  out.sort((a, b) => b.date - a.date);
  return ["Fecha de operación;Fecha de valor;Concepto;Importe;Divisa", ...out.map((o) => o.line)]
    .join("\n")
    .concat("\n");
}

// ---------------------------------------------------------------------------------------------

async function waitHealth(p) {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${p}/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("El servidor de carga no arrancó");
}

async function seed() {
  const child = spawn(process.execPath, [serverJs], {
    cwd: root,
    stdio: "inherit",
    env: env(seedPort),
  });
  try {
    await waitHealth(seedPort);
    const url = (path) => `http://127.0.0.1:${seedPort}${path}`;
    const headers = { Authorization: `Bearer ${token}` };
    const json = { ...headers, "content-type": "application/json" };
    const call = async (method, path, body) => {
      const res = await fetch(url(path), {
        method,
        headers: body === undefined ? headers : json,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
      return res.json();
    };

    for (const [value, categoryId] of RULES) {
      await call("POST", "/api/rules", {
        match: { field: "description", operator: "CONTAINS", value },
        action: { categoryId },
      });
    }

    const form = new FormData();
    form.append("file", new File([movements()], CSV));
    const res = await fetch(url("/api/imports"), { method: "POST", headers, body: form });
    if (!res.ok) throw new Error(`importar: ${res.status} ${await res.text()}`);

    const loan = {
      name: "Hipoteca",
      lender: "Banco de ejemplo",
      payAccountId: "corriente",
      conceptPattern: "prestamo 0001",
      sharePct: 100,
      compensationPattern: null,
      compensationName: null,
      terms: {
        signedOn: "2025-11-01",
        dueRule: "DAY",
        dueDay: 1,
        businessDay: "NONE",
        dayCount: "30_360",
        principalCents: LOAN.principal,
        firstDueOn: "2025-12-01",
        termMonths: LOAN.months,
        rateE6: Math.round(LOAN.rate * 1_000_000),
        adjustment: "NONE",
      },
      feeTiers: [],
      statedPending: { on: "2025-11-01", cents: LOAN.principal },
    };
    const preview = await call("POST", "/api/loans/preview", loan);
    console.log(
      `Hipoteca: ${preview.matchedPayments} cuotas casadas, ${preview.toReview} a revisar`,
    );
    const created = await call("POST", "/api/loans", loan);
    await call("POST", `/api/loans/${created.id}/home`, { securesHome: true });
    await call("PUT", "/api/valuations", {
      target: "home",
      valueCents: 19_500_000,
      asOf: "2026-06-01",
    });

    for (const p of await call("GET", "/api/bills/proposals")) {
      try {
        await call("POST", "/api/bills", { proposal: { key: p.key, bandCents: p.bandCents } });
      } catch (error) {
        console.log(`Recibo sin añadir (${p.key}): ${error.message}`);
      }
    }
    try {
      const candidates = await call("GET", "/api/bills/payday-candidates");
      const first = Array.isArray(candidates) ? candidates[0] : candidates?.candidates?.[0];
      if (first?.key) await call("PUT", "/api/bills/payday", { key: first.key });
    } catch (error) {
      console.log(`Sin nómina elegida: ${error.message}`);
    }
    try {
      await call("POST", "/api/goals", {
        name: "Vacaciones de verano",
        targetCents: 180000,
        dueOn: "2027-07-01",
      });
    } catch (error) {
      console.log(`Sin objetivo: ${error.message}`);
    }
  } finally {
    child.kill();
    await new Promise((r) => (child.exitCode === null ? child.once("exit", r) : r()));
  }
}

// Si se para mientras carga, la carpeta temporal se borra igual.
const whileSeeding = () => {
  rmSync(dir, { recursive: true, force: true });
  process.exit(1);
};
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, whileSeeding);
try {
  await seed();
  for (const sig of ["SIGINT", "SIGTERM"]) process.off(sig, whileSeeding);
} catch (error) {
  console.error(`No se pudieron cargar los datos inventados: ${error.message}`);
  rmSync(dir, { recursive: true, force: true });
  process.exit(1);
}

console.log(`Datos inventados listos en http://127.0.0.1:${port} · token ${token}`);
const server = spawn(process.execPath, [serverJs], { cwd: root, stdio: "inherit", env: env(port) });
const stop = () => server.kill();
server.on("exit", (code) => {
  rmSync(dir, { recursive: true, force: true });
  process.exit(code ?? 0);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, stop);
