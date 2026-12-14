/**
 * Arranque del servidor: `pnpm dev` (con tsx) o `node dist/server.js` (empaquetado).
 * Variables de entorno en `.env.example`. Sin `FINANZAS_TOKEN` válido no arranca.
 */
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createProvider } from "@finanzas/ai";
import { localDate } from "@finanzas/panel";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { AiClassifier, registerClassifier } from "./ai/classifier";
import { AlertJob, registerAlertJob, startAlertScheduler } from "./alerts/job";
import { DEFAULT_REDIRECT_URL, loadBankConfig } from "./bank/config";
import { EnableBankingConnector } from "./bank/enable-banking";
import { startBankScheduler } from "./bank/schedule";
import { BankService } from "./bank/service";
import { BankSync } from "./bank/sync";
import { inTransaction, openDb } from "./db/db";
import { FakeNavSource } from "./fund/fake-nav-source";
import { FundPriceJob, registerFundPriceJob } from "./fund/prices";
import { reclassifyFundHistory } from "./fund/reclassify";
import { ensureFundAccount } from "./fund/setup";
import { FtNavSource, type NavSource, YahooNavSource } from "./fund/sources";
import { loadManifest } from "./import/manifest";
import { reprocessWaiting } from "./ingest/ingest";
import { createApp } from "./server/app";
import { ConfigError, loadConfig } from "./server/config";
import {
  FakeIpvSource,
  HomeEstimateJob,
  IneIpvSource,
  registerHomeEstimateJob,
  startHomeEstimateScheduler,
} from "./worth/home-estimate";

/**
 * La web construida está en `apps/web/dist`. Desde `apps/api/src` y desde `apps/api/dist` la
 * ruta relativa es la misma.
 */
const WEB_ROOT = join(import.meta.dirname, "..", "..", "web", "dist");

/** Fuentes del precio del fondo: las reales, salvo que una prueba pase las suyas. */
export interface FundSources {
  primary: NavSource;
  fallback: NavSource;
}

export interface Running {
  close(): Promise<void>;
}

/** Valida la configuración, abre la base y escucha. Lanza `ConfigError` antes de abrir nada. */
export function start(
  env: Record<string, string | undefined>,
  log: (line: string) => void,
  fundSources?: FundSources,
): Running {
  const config = loadConfig(env);
  const manifest = config.manifestPath ? loadManifest(config.manifestPath) : undefined;
  const db = openDb(config.dbPath);
  // Las notificaciones en espera se reprocesan al arrancar (tras añadir plantillas o tarjetas).
  // Si falla (p. ej. el manifiesto cambió una apertura), no impide arrancar: se avisa y se sigue.
  try {
    const reprocessed = inTransaction(db, () =>
      reprocessWaiting(db, { manifest, now: new Date().toISOString() }),
    );
    if (reprocessed.processed > 0) {
      log(
        `notificaciones en espera: ${reprocessed.resolved} de ${reprocessed.processed} resueltas`,
      );
    }
  } catch (error) {
    // Solo el mensaje, que no lleva texto de notificaciones (R22).
    log(`no se pudieron reprocesar las notificaciones en espera: ${(error as Error).message}`);
  }
  // Sin Enable Banking configurado el servidor arranca igual: la sección «Banco» dice «sin configurar».
  const bankConfig = loadBankConfig(env);
  if (!bankConfig.ok) log(`Enable Banking sin configurar: ${bankConfig.reason}`);
  const bank = new BankService({
    db,
    connector: bankConfig.ok
      ? new EnableBankingConnector({
          appId: bankConfig.config.appId,
          privateKey: bankConfig.config.privateKey,
        })
      : undefined,
    redirectUrl: bankConfig.ok ? bankConfig.config.redirectUrl : DEFAULT_REDIRECT_URL,
    manifest,
    now: () => new Date().toISOString(),
    log,
  });
  const bankSync = new BankSync({ db, bank, manifest, now: () => new Date().toISOString(), log });
  // Reloj fijo solo en los e2e (FINANZAS_TEST_NOW, nunca en producción).
  const testNow = config.testNow;
  if (testNow !== undefined) log(`reloj fijo para pruebas: ${testNow}`);
  const app = createApp({
    db,
    now: testNow === undefined ? undefined : () => testNow,
    token: config.token,
    mcpToken: config.mcpToken,
    manifest,
    webRoot: WEB_ROOT,
    log,
    bank,
    bankSync,
    remoteAddress: (c) => getConnInfo(c).remote.address,
  });
  // IA que categoriza lo que ninguna regla reconoce (encargo 001). Sin clave, todo se queda en la
  // cola como hasta ahora. Se despierta al importar, al sincronizar y ahora, al arrancar.
  const aiProvider = config.aiProvider === "none" ? null : createProvider(env);
  if (aiProvider === null) {
    log(
      config.aiProvider === "none"
        ? "IA desactivada (AI_PROVIDER=none): lo que no reconozca una regla va a la cola"
        : "IA sin configurar (falta ANTHROPIC_API_KEY): lo que no reconozca una regla va a la cola",
    );
  }
  const classifier = new AiClassifier({
    db,
    provider: aiProvider,
    budgetEur: config.aiBudgetEur,
    now: () => new Date().toISOString(),
    newId: () => `cp_${randomUUID()}`,
    log,
  });
  registerClassifier(db, classifier);
  classifier.kick();
  // Avisos y resumen (encargo 008): tras sincronizar e importar, al arrancar si hoy falta y a las
  // 07:30 de Madrid. Con reloj fijo (e2e) usa ese reloj; espera a que el clasificador acabe.
  const alertJob = new AlertJob({
    db,
    now: () => testNow ?? new Date().toISOString(),
    whenIdle: () => classifier.whenIdle(),
    manifest,
    log,
  });
  registerAlertJob(db, alertJob);
  const alertScheduler = startAlertScheduler({
    job: alertJob,
    nowMs: () => (testNow === undefined ? Date.now() : Date.parse(testNow)),
  });
  // Precio diario del fondo de MyInvestor (encargo 003): tras cada sincronización y al arrancar si hoy
  // aún no hubo ninguna pasada. Con reloj fijo (e2e) o sin fuentes reales, nunca sale a internet.
  ensureFundAccount(db);
  // Las compras del fondo ya importadas pasan a aportaciones (una vez, con copia de la base antes).
  if (config.dbPath !== ":memory:") {
    try {
      const reclassified = reclassifyFundHistory(db, {
        backupDir: dirname(config.dbPath),
        now: testNow ?? new Date().toISOString(),
      });
      if (reclassified.error !== undefined)
        log(`historial del fondo sin reclasificar: ${reclassified.error}`);
      else if (!reclassified.skipped) {
        log(
          `historial del fondo: ${reclassified.changed} compras pasan a aportación, ${reclassified.proposed} esperan a la cola`,
        );
      }
    } catch (error) {
      log(`no se pudo reclasificar el historial del fondo: ${(error as Error).message}`);
    }
  }
  const sources: FundSources =
    fundSources ??
    (testNow === undefined
      ? { primary: new YahooNavSource(), fallback: new FtNavSource() }
      : { primary: new FakeNavSource("YAHOO"), fallback: new FakeNavSource("FT") });
  const fundPrices = new FundPriceJob({
    db,
    primary: sources.primary,
    fallback: sources.fallback,
    nowMs: () => (testNow === undefined ? Date.now() : Date.parse(testNow)),
    log,
  });
  registerFundPriceJob(db, fundPrices);
  if (fundPrices.dueAtStartup()) void fundPrices.run("STARTUP");
  // La vivienda con el índice del INE (encargo 021): al arrancar y una vez al día, si está encendida.
  // Con reloj fijo (e2e) usa un índice inventado y nunca sale a internet.
  const homeEstimate = new HomeEstimateJob({
    db,
    source:
      testNow === undefined
        ? new IneIpvSource()
        : new FakeIpvSource(() => localDate(new Date(Date.parse(testNow)))),
    nowMs: () => (testNow === undefined ? Date.now() : Date.parse(testNow)),
    newId: () => `val_${randomUUID()}`,
    log,
  });
  registerHomeEstimateJob(db, homeEstimate);
  const homeScheduler = startHomeEstimateScheduler(homeEstimate);
  // A las 07:00 de Madrid y al arrancar si la última buena tiene más de 24 h.
  const scheduler = startBankScheduler({ sync: bankSync, nowMs: () => Date.now(), log });
  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    log(`finanzas api escuchando en http://${config.host}:${info.port}`);
  });
  return {
    close: () =>
      new Promise((resolve) => {
        scheduler.stop();
        alertScheduler.stop();
        alertJob.stop();
        classifier.stop();
        fundPrices.stop();
        homeScheduler.stop();
        homeEstimate.stop();
        server.close(() => {
          void Promise.all([
            classifier.idle(),
            fundPrices.idle(),
            alertJob.idle(),
            homeEstimate.idle(),
          ]).then(() => {
            db.close();
            resolve();
          });
        });
      }),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
  try {
    const running = start(process.env, log);
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        log(`${signal}: cerrando`);
        void running.close().then(() => process.exit(0));
      });
    }
  } catch (error) {
    console.error(
      error instanceof ConfigError
        ? error.message
        : `Error al arrancar: ${(error as Error).message}`,
    );
    process.exitCode = 1;
  }
}
