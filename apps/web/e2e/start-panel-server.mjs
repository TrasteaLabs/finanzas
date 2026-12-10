/**
 * Servidor de pruebas del panel (encargo 002, P2): la API empaquetada con una base temporal, el
 * reloj fijo (`FINANZAS_TEST_NOW`, sábado 7 nov 2026 a las 07:02 de Madrid, o `E2E_NOW`) y datos inventados:
 *
 * - `e2e/datos/panel-12-meses.csv`: una cuenta corriente inventada con 12 meses (dic 2025 a nov 2026);
 * - el extracto inventado de MyInvestor (sin reglas: queda en la cola);
 * - las 8 notificaciones inventadas, que dejan borradores y pendientes en la cola;
 * - el fondo (encargo 003, P4): precios diarios inventados hasta el 5 nov y una aportación semanal
 *   de 50 € los lunes desde el 12 oct. Con el reloj fijo el servidor usa la fuente de precios
 *   falsa y vacía (nunca sale a internet): los precios se escriben en la base;
 * - los préstamos (encargo 006, P5): una hipoteca inventada con interés y periodo de ajuste, una
 *   reforma al 50 % sin interés con la devolución de «Marta», y el valor de una vivienda. Se dan de
 *   alta por la API sin ningún cargo: así el gasto, los ingresos y el saldo de los demás e2e no
 *   cambian.
 *
 * - los avisos (encargo 008, P3): además de los que salen solos de estos datos (dinero parado e hito
 *   del patrimonio, informativos), un aviso importante inventado («el recibo del Gimnasio no ha
 *   llegado»). El resumen de la semana del 26 oct lo hace solo la pasada
 *   del sábado. El aviso se escribe en la base con el servidor parado y la pasada de hoy ya hecha, así no cambian el gasto, los ingresos ni los saldos de los demás e2e.
 *
 * Primero carga los datos con el servidor en un puerto aparte y lo para; después arranca el de
 * verdad en `E2E_PANEL_PORT`, así Playwright no empieza hasta que todo está dentro. Lo lanza
 * Playwright (`webServer`); al terminar borra la base. `start-server.mjs` no cambia.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = resolve(import.meta.dirname, "..", "..", "..");
const serverJs = join(root, "apps", "api", "dist", "server.js");
if (!existsSync(serverJs) || !existsSync(join(root, "apps", "web", "dist", "index.html"))) {
  console.error("Falta construir api y web: usa `pnpm e2e` desde la raíz.");
  process.exit(1);
}

const token = process.env.E2E_TOKEN;
const port = process.env.E2E_PANEL_PORT;
const seedPort = String(Number(port) + 1);
// `E2E_NOW` (opcional) mueve el reloj: la prueba de la ventana horaria de los avisos en el móvil
// (encargo 008, P4) lo arranca a las 22:30 de un martes, a las 09:05 y un lunes a las 09:05.
const NOW = process.env.E2E_NOW ?? "2026-11-07T07:02:00+01:00";
const fixtures = join(root, "fixtures", "inventados");
const MYINVESTOR = "Movimientos Mi Cuenta MyInvestor ES0099990002000000000003.csv";
const CSV = "panel-12-meses.csv";

const dir = mkdtempSync(join(tmpdir(), "finanzas-e2e-panel-"));
const base = JSON.parse(readFileSync(join(fixtures, "manifest.json"), "utf8"));
const myinvestor = base.accounts.find((a) => a.id === "myinvestor-cuenta");
const manifest = {
  version: 1,
  accounts: [
    {
      id: "corriente",
      name: "Cuenta corriente",
      institution: "Banco inventado",
      openingDate: "2025-12-01",
      openingBalanceCents: 320000,
      openingSource: { kind: "independent", note: "Inventada para los e2e del panel." },
      parsers: ["myinvestor"],
      files: [CSV],
      cards: [{ last4: "9926", alias: "Tarjeta inventada" }],
      notificationPackages: ["com.bbva.bbvacontigo"],
    },
    myinvestor,
  ],
};
const manifestPath = join(dir, "manifest.json");
writeFileSync(manifestPath, JSON.stringify(manifest));

const env = (p) => ({
  ...process.env,
  FINANZAS_TOKEN: token,
  FINANZAS_PORT: p,
  FINANZAS_HOST: "127.0.0.1",
  FINANZAS_DB_PATH: join(dir, "panel.sqlite"),
  FINANZAS_MANIFEST: manifestPath,
  FINANZAS_TEST_NOW: NOW,
  AI_PROVIDER: "none",
  NODE_ENV: "test",
});

const RULES = [
  ["NOMINA", "nomina"],
  ["ALQUILER", "casa"],
  ["MERCADONA", "supermercado"],
  ["IBERDROLA", "casa"],
  ["FARMACIA", "salud"],
  ["CINE", "ocio-viajes"],
  ["RENFE", "transporte"],
  ["RESTAURANTE", "restaurantes"],
  ["NETFLIX", "suscripciones"],
];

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
    const ok = async (res, what) => {
      if (!res.ok) throw new Error(`${what}: ${res.status} ${await res.text()}`);
    };
    for (const [value, categoryId] of RULES) {
      await ok(
        await fetch(url("/api/rules"), {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({
            match: { field: "description", operator: "CONTAINS", value },
            action: { categoryId },
          }),
        }),
        `regla ${value}`,
      );
    }
    for (const [name, path] of [
      [CSV, join(import.meta.dirname, "datos", CSV)],
      [MYINVESTOR, join(fixtures, MYINVESTOR)],
    ]) {
      const form = new FormData();
      form.append("file", new File([readFileSync(path)], name));
      await ok(await fetch(url("/api/imports"), { method: "POST", headers, body: form }), name);
    }
    const json = { ...headers, "content-type": "application/json" };
    const terms = {
      signedOn: "2026-10-15",
      dueRule: "EOM",
      dueDay: null,
      businessDay: "PREVIOUS",
      dayCount: "30_360",
    };
    const loans = [
      {
        name: "Hipoteca de prueba",
        lender: "Banco inventado",
        payAccountId: "corriente",
        conceptPattern: "prestamo 0001",
        sharePct: 100,
        compensationPattern: null,
        compensationName: null,
        terms: {
          ...terms,
          principalCents: 15_000_000,
          firstDueOn: "2026-11-30",
          termMonths: 300,
          rateE6: 23_500,
          adjustment: "WITH_FIRST",
        },
        feeTiers: [
          { pctE6: 5_000, basis: "YEARS_SINCE_SIGNING", fromMonths: 0, toMonths: 60, isMax: true },
        ],
        statedPending: { on: "2026-10-15", cents: 15_000_000 },
      },
      {
        name: "Reforma de prueba",
        lender: "Familia inventada",
        payAccountId: "corriente",
        conceptPattern: "prestamo 0002",
        sharePct: 50,
        compensationPattern: "prestamo obra",
        compensationName: "Marta",
        terms: {
          ...terms,
          signedOn: "2026-10-20",
          principalCents: 300_000,
          firstDueOn: "2026-11-27",
          termMonths: 12,
          rateE6: 0,
          adjustment: "NONE",
        },
        feeTiers: [],
        statedPending: { on: "2026-10-20", cents: 300_000 },
      },
    ];
    for (const loan of loans) {
      await ok(
        await fetch(url("/api/loans"), {
          method: "POST",
          headers: json,
          body: JSON.stringify(loan),
        }),
        `préstamo ${loan.name}`,
      );
    }
    await ok(
      await fetch(url("/api/valuations"), {
        method: "PUT",
        headers: json,
        body: JSON.stringify({ target: "home", valueCents: 21_500_000, asOf: "2026-03-14" }),
      }),
      "valor de la vivienda",
    );
    const samples = JSON.parse(
      readFileSync(join(fixtures, "notificaciones", "notificaciones.json"), "utf8"),
    ).notifications;
    await ok(
      await fetch(url("/api/ingest/events"), {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          device: "e2e",
          events: samples.map((notification, i) => ({
            type: "NOTIFICATION",
            localEventId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
            capturedAt: "2026-11-04T08:00:00.000Z",
            notification,
          })),
        }),
      }),
      "notificaciones",
    );
  } finally {
    child.kill();
    await new Promise((r) => (child.exitCode === null ? child.once("exit", r) : r()));
  }
}

/**
 * El fondo (encargo 003, P4): arranca el servidor de carga otra vez (así existe `myinvestor-fondo`
 * y se reclasifican las compras importadas), lo para y escribe en la base los precios inventados
 * y la regla de aportación.
 */
async function seedFund() {
  const child = spawn(process.execPath, [serverJs], {
    cwd: root,
    stdio: "inherit",
    env: env(seedPort),
  });
  try {
    await waitHealth(seedPort);
  } finally {
    child.kill();
    await new Promise((r) => (child.exitCode === null ? child.once("exit", r) : r()));
  }
  const db = new DatabaseSync(join(dir, "panel.sqlite"));
  try {
    const fund = db.prepare("SELECT id FROM funds").get();
    if (!fund) throw new Error("El servidor de carga no creó el fondo");
    const insert = db.prepare(
      "INSERT OR REPLACE INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES (?, ?, ?, 'YAHOO', ?)",
    );
    const first = Date.UTC(2024, 0, 1);
    const last = Date.UTC(2026, 10, 5);
    for (let t = first, i = 0; t <= last; t += 86_400_000, i++) {
      // 10,0000 € y 0,0020 € más cada día: inventado, siempre al alza.
      insert.run(
        fund.id,
        new Date(t).toISOString().slice(0, 10),
        100_000 + i * 20,
        "2026-11-06T08:00:00Z",
      );
    }
    db.prepare(
      "INSERT INTO fund_contribution_rules (id, fund_id, amount_cents, weekday, valid_from, paused, created_at) VALUES ('e2e-regla', ?, 5000, 1, '2026-10-12', 0, '2026-10-12T07:00:00Z')",
    ).run(fund.id);
    // Las pasadas del servidor de carga ya cuentan como «hoy»: se borran para que el de verdad
    // arranque su pasada y apunte las previstas de la regla.
    db.exec("DELETE FROM fund_price_runs");
  } finally {
    db.close();
  }
}

/**
 * Los avisos (encargo 008, P3): un aviso importante inventado, con el servidor
 * parado. Hoy ya tiene su pasada (la hicieron los servidores de carga), así que el de verdad no
 * arranca otra y no los resuelve; el e2e los descarta con «Entendido».
 */
function seedAlerts() {
  const db = new DatabaseSync(join(dir, "panel.sqlite"));
  try {
    db.prepare(
      "INSERT INTO alerts (key, type, level, state, facts_json, created_on, created_at) VALUES (?, ?, ?, 'OPEN', ?, ?, ?)",
    ).run(
      "retraso:gimnasio:2026-11-05",
      "BILL_LATE",
      "IMPORTANT",
      JSON.stringify({
        type: "BILL_LATE",
        billId: "gimnasio",
        billName: "Gimnasio",
        dueOn: "2026-11-05",
        expectedCents: 3990,
      }),
      "2026-11-06",
      "2026-11-06T06:04:00.000Z",
    );
    // Solo para la pasada en el móvil (encargo 011, P3): más de 3 avisos abiertos, para que la lista
    // salga en hoja. Sin la variable no se añade nada y los e2e no cambian.
    if (process.env.E2E_EXTRA_ALERTS) {
      for (const [i, name] of ["Seguro", "Agua", "Gas", "Internet", "Comunidad"].entries()) {
        const id = name.toLowerCase();
        db.prepare(
          "INSERT INTO alerts (key, type, level, state, facts_json, created_on, created_at) VALUES (?, ?, ?, 'OPEN', ?, ?, ?)",
        ).run(
          `retraso:${id}:2026-11-0${i + 1}`,
          "BILL_LATE",
          "IMPORTANT",
          JSON.stringify({
            type: "BILL_LATE",
            billId: id,
            billName: name,
            dueOn: `2026-11-0${i + 1}`,
            expectedCents: 2500 + i * 100,
          }),
          "2026-11-06",
          `2026-11-06T06:0${i}:00.000Z`,
        );
      }
    }
  } finally {
    db.close();
  }
}

try {
  await seed();
  await seedFund();
  seedAlerts();
} catch (error) {
  console.error(`No se pudieron cargar los datos del panel: ${error.message}`);
  rmSync(dir, { recursive: true, force: true });
  process.exit(1);
}

const server = spawn(process.execPath, [serverJs], { cwd: root, stdio: "inherit", env: env(port) });
const stop = () => {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
};
server.on("exit", (code) => {
  rmSync(dir, { recursive: true, force: true });
  process.exit(code ?? 0);
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, stop);
