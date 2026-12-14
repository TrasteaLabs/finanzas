/**
 * La vivienda que se actualiza sola (encargo 021). Con un valor de partida puesto a mano y la
 * comunidad autónoma, una vez al día se lee el índice de precios de vivienda del INE (general, por
 * comunidad, trimestral; API abierta y sin clave) y, si hay un trimestre posterior al del valor de
 * partida, se apunta un valor estimado (`valuations.source = 'ESTIMATED'`) con fecha el último día
 * de ese trimestre. El cálculo está en `ipv.ts`.
 *
 * - El punto de partida es siempre el último valor a mano: uno nuevo lo sustituye
 *   (`putValuation` descarta las estimaciones de su trimestre en adelante).
 * - Un trimestre ya estimado se corrige en su misma fila si el INE revisa el índice o cambia el
 *   punto de partida; un trimestre nuevo añade una fila (el historial guarda cada trimestre).
 * - Si el INE no contesta o contesta algo que no se entiende, se queda el último valor y se apunta
 *   el fallo; se vuelve a intentar al día siguiente. Nunca se escribe un cero ni un valor a medias.
 * - La serie leída se guarda en `ine_ipv`: un trimestre que el INE deje de mandar sigue sirviendo.
 * - Nunca lanza: el arranque no depende de internet. En los logs, solo frases nuestras.
 */
import { localDate } from "@finanzas/panel";
import type { HomeEstimate, HomeRegion, PutHomeEstimate } from "@finanzas/schema";
import { invalid } from "../books/errors";
import { type Db, inTransaction } from "../db/db";
import { estimateHomeValue, type IndexPoint, indexE3, previousQuarter, quarterOf } from "./ipv";
import { latestManualValuation, putValuation, type ValuationContext } from "./valuations";

/** La serie del índice general de cada comunidad en el INE (tabla 25171). */
export const REGION_SERIES: Record<HomeRegion, string> = {
  andalucia: "IPV766",
  aragon: "IPV763",
  asturias: "IPV760",
  baleares: "IPV757",
  canarias: "IPV754",
  cantabria: "IPV751",
  "castilla-leon": "IPV748",
  "castilla-la-mancha": "IPV745",
  cataluna: "IPV742",
  valenciana: "IPV739",
  extremadura: "IPV736",
  galicia: "IPV733",
  madrid: "IPV730",
  murcia: "IPV727",
  navarra: "IPV724",
  "pais-vasco": "IPV721",
  rioja: "IPV718",
  ceuta: "IPV715",
  melilla: "IPV712",
};

/** De dónde sale el índice. El de verdad es el INE; en los tests y en e2e, uno inventado. */
export interface IpvSource {
  fetchIndex(series: string): Promise<IndexPoint[]>;
}

/** Un fallo que se puede contar tal cual (frase nuestra, nunca un cuerpo de respuesta). */
export class IpvSourceError extends Error {
  override name = "IpvSourceError";
}

/** Cuántos trimestres se piden: la serie empieza en 2007, así que con esto llega entera. */
const QUARTERS_REQUESTED = 160;
const INE_TIMEOUT_MS = 20_000;

/** El INE: `DATOS_SERIE/<serie>?nult=…&tip=A`, que da `Data: [{ Anyo, T3_Periodo: "T4", Valor }]`. */
export class IneIpvSource implements IpvSource {
  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  async fetchIndex(series: string): Promise<IndexPoint[]> {
    const url = `https://servicios.ine.es/wstempus/js/ES/DATOS_SERIE/${series}?nult=${QUARTERS_REQUESTED}&tip=A`;
    let body: unknown;
    try {
      const response = await this.fetchFn(url, { signal: AbortSignal.timeout(INE_TIMEOUT_MS) });
      if (!response.ok)
        throw new IpvSourceError(`El INE contestó con un error (${response.status}).`);
      body = await response.json();
    } catch (error) {
      if (error instanceof IpvSourceError) throw error;
      throw new IpvSourceError("No se pudo hablar con el INE.");
    }
    return parseIneSeries(body, series);
  }
}

/** Lee la respuesta del INE. Un dato que no se entiende se deja fuera; si no queda ninguno, falla. */
export function parseIneSeries(body: unknown, series: string): IndexPoint[] {
  const data = (body as { COD?: unknown; Data?: unknown } | null)?.Data;
  if ((body as { COD?: unknown } | null)?.COD !== series || !Array.isArray(data)) {
    throw new IpvSourceError("El INE contestó algo que no es la serie pedida.");
  }
  const points: IndexPoint[] = [];
  for (const item of data as Array<Record<string, unknown>>) {
    const year = item.Anyo;
    const period = item.T3_Periodo;
    const value = indexE3(item.Valor);
    if (item.Secreto === true || value === null) continue;
    if (typeof year !== "number" || !Number.isInteger(year)) continue;
    if (typeof period !== "string" || !/^T[1-4]$/.test(period)) continue;
    points.push({ quarter: `${year}${period}`, valueE3: value });
  }
  if (points.length === 0) throw new IpvSourceError("El INE no mandó ningún dato del índice.");
  return points;
}

/**
 * Un índice inventado para e2e y para el servidor de prueba: sube un 1,5 % del valor base cada
 * trimestre desde 2015 hasta el trimestre anterior a `today` (como si el INE fuera un trimestre
 * por detrás). Nunca sale a internet.
 */
export class FakeIpvSource implements IpvSource {
  constructor(private readonly today: () => string) {}

  async fetchIndex(): Promise<IndexPoint[]> {
    const last = previousQuarter(quarterOf(this.today()));
    const points: IndexPoint[] = [];
    for (let year = 2015, q = 1, i = 0; `${year}T${q}` <= last; i++) {
      points.push({ quarter: `${year}T${q}`, valueE3: 100_000 + 1_500 * i });
      if (q === 4) {
        year++;
        q = 1;
      } else q++;
    }
    return points;
  }
}

// ---------------------------------------------------------------------------
// Ajustes y estado
// ---------------------------------------------------------------------------

interface SettingsRow {
  enabled: number;
  region: HomeRegion | null;
  waiting_base: number;
  last_check_date: string | null;
  last_check_ok: number | null;
  last_check_error: string | null;
}

function settings(db: Db): SettingsRow {
  const row = db
    .prepare(
      `SELECT enabled, region, waiting_base, last_check_date, last_check_ok, last_check_error
         FROM home_estimate WHERE id = 1`,
    )
    .get() as SettingsRow | undefined;
  return (
    row ?? {
      enabled: 0,
      region: null,
      waiting_base: 0,
      last_check_date: null,
      last_check_ok: null,
      last_check_error: null,
    }
  );
}

/** El trimestre del último valor estimado desde el punto de partida, o `null`. */
function latestEstimatedQuarter(db: Db, baseDate: string | undefined): string | null {
  if (baseDate === undefined) return null;
  const row = db
    .prepare(
      `SELECT quarter FROM valuations WHERE target = 'home' AND source = 'ESTIMATED' AND as_of > ?
        ORDER BY quarter DESC LIMIT 1`,
    )
    .get(baseDate) as { quarter: string } | undefined;
  return row?.quarter ?? null;
}

/** Lo que se enseña en la pantalla de la vivienda. */
export function homeEstimate(db: Db): HomeEstimate {
  const s = settings(db);
  const base = latestManualValuation(db, "home");
  return {
    enabled: s.enabled === 1,
    region: s.region,
    base: base === undefined ? null : { valueCents: base.valueCents, asOf: base.asOf },
    quarter: latestEstimatedQuarter(db, base?.asOf),
    waitingBaseQuarter: s.enabled === 1 && s.waiting_base === 1,
    lastCheck:
      s.last_check_date === null
        ? null
        : { date: s.last_check_date, ok: s.last_check_ok === 1, error: s.last_check_error },
  };
}

/**
 * Encender o apagar. Para encender hace falta comunidad y punto de partida; el que llega aquí se
 * guarda como un valor a mano más. Apagar deja los valores como están: el último sigue valiendo.
 * Devuelve si hay que lanzar una consulta (al encender).
 */
export function setHomeEstimate(db: Db, change: PutHomeEstimate, ctx: ValuationContext): boolean {
  const current = settings(db);
  const region = change.region ?? current.region;
  if (change.enabled) {
    if (region === null) throw invalid("Falta la comunidad autónoma de la vivienda.");
    if (change.base === undefined && latestManualValuation(db, "home") === undefined) {
      throw invalid("Falta el valor de partida de la vivienda y su fecha.");
    }
  }
  if (change.base !== undefined) {
    // El punto de partida es siempre el último valor puesto a mano: uno más antiguo no lo sería.
    const latest = latestManualValuation(db, "home");
    if (latest !== undefined && change.base.asOf < latest.asOf) {
      const [y, m, d] = latest.asOf.split("-");
      throw invalid(
        `Ya hay un valor de la vivienda puesto a mano del ${d}/${m}/${y}, más reciente: ese es el punto de partida. Pon el de partida con esa fecha o una posterior.`,
      );
    }
    putValuation(db, { target: "home", ...change.base }, ctx);
  }
  db.prepare(
    `INSERT INTO home_estimate (id, enabled, region, updated_at) VALUES (1, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET enabled = excluded.enabled, region = excluded.region,
       updated_at = excluded.updated_at`,
  ).run(change.enabled ? 1 : 0, region, ctx.now);
  return change.enabled;
}

// ---------------------------------------------------------------------------
// La consulta diaria
// ---------------------------------------------------------------------------

export interface HomeEstimateRun {
  result: "ESTIMATED" | "UNCHANGED" | "WAITING" | "ERROR";
  quarter: string | null;
  error: string | null;
}

export type HomeEstimateTrigger = "STARTUP" | "DAILY" | "CHANGED";

export interface HomeEstimateJobDeps {
  db: Db;
  source: IpvSource;
  nowMs: () => number;
  newId: () => string;
  log?: ((line: string) => void) | undefined;
}

const reason = (error: unknown): string =>
  error instanceof IpvSourceError ? error.message : "Error inesperado al leer el índice del INE.";

export class HomeEstimateJob {
  private readonly log: (line: string) => void;
  private running: Promise<HomeEstimateRun | null> | null = null;
  private stopped = false;

  constructor(private readonly deps: HomeEstimateJobDeps) {
    this.log = deps.log ?? (() => {});
  }

  private today(): string {
    return localDate(new Date(this.deps.nowMs()));
  }

  /** Toca si está encendida y hoy aún no se ha consultado (bien o mal: un fallo espera a mañana). */
  due(): boolean {
    const s = settings(this.deps.db);
    return s.enabled === 1 && s.region !== null && s.last_check_date !== this.today();
  }

  /** Una consulta. Si ya hay una en marcha, espera a esa. */
  run(trigger: HomeEstimateTrigger): Promise<HomeEstimateRun | null> {
    if (this.running === null) {
      this.running = this.runOnce(trigger)
        .catch((error: unknown) => {
          this.log(`vivienda: no se pudo completar la estimación (${(error as Error).message})`);
          return null;
        })
        .finally(() => {
          this.running = null;
        });
    }
    return this.running;
  }

  async idle(): Promise<void> {
    await this.running;
  }

  stop(): void {
    this.stopped = true;
  }

  private record(ok: boolean, error: string | null, waitingBase: boolean): void {
    this.deps.db
      .prepare(
        `UPDATE home_estimate SET last_check_date = ?, last_check_ok = ?, last_check_error = ?,
           waiting_base = ? WHERE id = 1`,
      )
      .run(this.today(), ok ? 1 : 0, error, waitingBase ? 1 : 0);
  }

  private async runOnce(trigger: HomeEstimateTrigger): Promise<HomeEstimateRun | null> {
    const { db } = this.deps;
    const s = settings(db);
    if (this.stopped || s.enabled !== 1 || s.region === null) return null;
    const series = REGION_SERIES[s.region];

    let fetched: IndexPoint[];
    try {
      fetched = await this.deps.source.fetchIndex(series);
    } catch (error) {
      this.record(false, reason(error), s.waiting_base === 1);
      this.log(
        `vivienda (${trigger}): el INE no contestó (${reason(error)}); queda el último valor`,
      );
      return { result: "ERROR", quarter: null, error: reason(error) };
    }
    // Lo apagaron o cambiaron de comunidad mientras se esperaba al INE: esta consulta ya no vale.
    const now = settings(db);
    if (this.stopped || now.enabled !== 1 || now.region !== s.region) return null;

    const fetchedAt = new Date(this.deps.nowMs()).toISOString();
    const save = db.prepare(
      `INSERT INTO ine_ipv (series, quarter, value_e3, fetched_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (series, quarter) DO UPDATE
         SET value_e3 = excluded.value_e3, fetched_at = excluded.fetched_at`,
    );
    const index = db
      .prepare("SELECT quarter, value_e3 AS valueE3 FROM ine_ipv WHERE series = ?")
      .all(series) as unknown as IndexPoint[];
    const base = latestManualValuation(db, "home");

    const run = inTransaction(db, (): HomeEstimateRun => {
      for (const p of fetched) save.run(series, p.quarter, p.valueE3, fetchedAt);
      const merged = new Map(index.map((p) => [p.quarter, p.valueE3]));
      for (const p of fetched) merged.set(p.quarter, p.valueE3);
      const points = [...merged].map(([quarter, valueE3]) => ({ quarter, valueE3 }));
      const result =
        base === undefined
          ? ({ kind: "NO_DATA" } as const)
          : estimateHomeValue({
              baseValueCents: base.valueCents,
              baseDate: base.asOf,
              index: points,
            });

      let run: HomeEstimateRun;
      if (result.kind === "ESTIMATE") {
        const existing = db
          .prepare(
            "SELECT id, value_cents FROM valuations WHERE target = 'home' AND source = 'ESTIMATED' AND quarter = ?",
          )
          .get(result.quarter) as { id: string; value_cents: number } | undefined;
        if (existing === undefined) {
          db.prepare(
            `INSERT INTO valuations (id, target, value_cents, as_of, created_at, source, quarter)
             VALUES (?, 'home', ?, ?, ?, 'ESTIMATED', ?)`,
          ).run(this.deps.newId(), result.valueCents, result.asOf, fetchedAt, result.quarter);
        } else if (existing.value_cents !== result.valueCents) {
          db.prepare("UPDATE valuations SET value_cents = ?, created_at = ? WHERE id = ?").run(
            result.valueCents,
            fetchedAt,
            existing.id,
          );
        }
        const changed = existing === undefined || existing.value_cents !== result.valueCents;
        run = { result: changed ? "ESTIMATED" : "UNCHANGED", quarter: result.quarter, error: null };
        this.record(true, null, false);
      } else if (result.kind === "BASE") {
        run = {
          result: result.waitingBase ? "WAITING" : "UNCHANGED",
          quarter: result.latestQuarter,
          error: null,
        };
        this.record(true, null, result.waitingBase);
      } else {
        const error =
          base === undefined
            ? "Falta el valor de partida de la vivienda."
            : "El INE no tiene el índice del trimestre del valor de partida.";
        run = { result: "ERROR", quarter: null, error };
        this.record(false, error, false);
      }
      return run;
    });
    this.log(
      `vivienda (${trigger}): ${run.result}` + (run.quarter === null ? "" : `, ${run.quarter}`),
    );
    return run;
  }
}

// ---------------------------------------------------------------------------
// Al arrancar y cada día
// ---------------------------------------------------------------------------

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** Al arrancar y cada seis horas mira si hoy falta la consulta. */
export function startHomeEstimateScheduler(job: HomeEstimateJob): { stop(): void } {
  if (job.due()) void job.run("STARTUP");
  const timer = setInterval(() => {
    if (job.due()) void job.run("DAILY");
  }, CHECK_EVERY_MS);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}

const registry = new WeakMap<Db, HomeEstimateJob>();

/** Lo registra el servidor al arrancar. Sin trabajo (CLI, tests), despertar no hace nada. */
export function registerHomeEstimateJob(db: Db, job: HomeEstimateJob): void {
  registry.set(db, job);
}

/**
 * Tras encender o cambiar el valor de partida: una consulta ya, sin esperar a mañana. Se puede
 * esperar (la API lo hace, para contestar con la cifra nueva); sin trabajo registrado, no hace nada.
 */
export async function runHomeEstimateNow(db: Db): Promise<void> {
  await registry.get(db)?.run("CHANGED");
}
