/**
 * Precio diario del fondo (encargo 003, P1): una pasada al día, justo después de la sincronización
 * con el banco (también si esta falla) y al arrancar si hoy aún no hubo ninguna.
 *
 * - Yahoo: los últimos 10 días naturales (o desde la primera compra si aún no hay ningún precio).
 * - FT: solo los días hábiles que falten hasta ayer (Yahoo va con 1-2 días de retraso, o está
 *   caído). Un precio de FT se sustituye por el de Yahoo del mismo día cuando llega
 *   (prioridad Yahoo > FT); lo `MANUAL` no lo toca nadie.
 * - Cada pasada deja una fila en `fund_price_runs` (`OK`, `NO_NEW` o `ERROR`). `ERROR` solo si las
 *   dos fuentes fallan; entonces se queda el último precio guardado, con su fecha, y no se inventa
 *   nada.
 * - Tras guardar, apunta las compras previstas de la regla de aportación (`generatePlannedBuys`).
 * - Nunca lanza: la sincronización y el arranque no dependen de internet. El reloj es inyectado.
 *
 * R22: en los logs y en `error` solo van frases en lenguaje llano, nunca cuerpos de respuesta.
 */
import { randomBytes } from "node:crypto";
import { localDate } from "@finanzas/panel";
import type { FundPrice } from "@finanzas/schema";
import type { Db } from "../db/db";
import { FUND, normalizeConcept } from "./config";
import { generatePlannedBuys } from "./plan";
import type { NavQuote, NavSource } from "./sources";

export type FundPriceTrigger = "AFTER_SYNC" | "STARTUP" | "MANUAL";

/** Días naturales hacia atrás que se piden a Yahoo en cada pasada. */
export const YAHOO_LOOKBACK_DAYS = 10;

export interface FundPriceRun {
  result: "OK" | "NO_NEW" | "ERROR";
  /** La fuente de mayor prioridad que aportó un precio nuevo. */
  source: "YAHOO" | "FT" | null;
  /** Fecha del último precio guardado, con lo nuevo incluido. */
  latestDate: string | null;
  /** Cuántos precios se guardaron o mejoraron. */
  saved: number;
  error: string | null;
}

export interface FundPriceJobDeps {
  db: Db;
  /** La fuente principal (Yahoo). */
  primary: NavSource;
  /** El respaldo (FT). */
  fallback: NavSource;
  /** Instante actual en ms. */
  nowMs: () => number;
  log?: ((line: string) => void) | undefined;
  newRunId?: (() => string) | undefined;
}

const addDays = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

const isWeekday = (date: string): boolean => {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return day >= 1 && day <= 5;
};

/** Frase para el registro: solo mensajes nuestros (`NavSourceError`), nunca texto ajeno. */
const reason = (error: unknown): string =>
  error instanceof Error && error.name === "NavSourceError"
    ? error.message
    : "Error inesperado al pedir el precio.";

export class FundPriceJob {
  private readonly log: (line: string) => void;
  private readonly newRunId: () => string;
  private running: Promise<FundPriceRun | null> | null = null;
  private stopped = false;

  constructor(private readonly deps: FundPriceJobDeps) {
    this.log = deps.log ?? (() => {});
    this.newRunId =
      deps.newRunId ?? (() => `fpr_${deps.nowMs()}_${randomBytes(4).toString("hex")}`);
  }

  /** Hoy en Madrid (YYYY-MM-DD). */
  private today(): string {
    return localDate(new Date(this.deps.nowMs()));
  }

  private hasFund(): boolean {
    return this.deps.db.prepare("SELECT 1 FROM funds WHERE id = ?").get(FUND.id) !== undefined;
  }

  /** Al arrancar: toca si el fondo está dado de alta y hoy no hubo ninguna pasada. */
  dueAtStartup(): boolean {
    if (!this.hasFund()) return false;
    const row = this.deps.db
      .prepare("SELECT 1 FROM fund_price_runs WHERE fund_id = ? AND run_date = ?")
      .get(FUND.id, this.today());
    return row === undefined;
  }

  /** El último precio guardado (el de la fecha más reciente), o `null` si no hay ninguno. */
  latestPrice(): FundPrice | null {
    const row = this.deps.db
      .prepare(
        "SELECT date, nav_e4, source FROM fund_prices WHERE fund_id = ? ORDER BY date DESC LIMIT 1",
      )
      .get(FUND.id) as { date: string; nav_e4: number; source: FundPrice["source"] } | undefined;
    return row === undefined ? null : { date: row.date, navE4: row.nav_e4, source: row.source };
  }

  /** Día de la primera compra del fondo en la cuenta de efectivo, o `null` si aún no hay ninguna. */
  private firstPurchaseDate(): string | null {
    const rows = this.deps.db
      .prepare(
        `SELECT je.occurred_at AS at, je.description AS description
           FROM journal_entries je JOIN splits s ON s.entry_id = je.id
          WHERE s.account_id = ?`,
      )
      .all(FUND.cashAccountId) as Array<{ at: string; description: string }>;
    const dates = rows
      .filter((r) => {
        const text = normalizeConcept(r.description);
        return FUND.purchasePatterns.some((p) => text.includes(p));
      })
      .map((r) => r.at.slice(0, 10));
    return dates.sort()[0] ?? null;
  }

  private storedDates(from: string): Set<string> {
    const rows = this.deps.db
      .prepare("SELECT date FROM fund_prices WHERE fund_id = ? AND date >= ?")
      .all(FUND.id, from) as Array<{ date: string }>;
    return new Set(rows.map((r) => r.date));
  }

  /**
   * Guarda los precios respetando la prioridad. Devuelve cuántos son nuevos o mejoran uno de FT.
   * Una sola sentencia por precio: nada de leer y luego escribir.
   */
  private save(quotes: NavQuote[], source: "YAHOO" | "FT"): number {
    const statement = this.deps.db.prepare(
      `INSERT INTO fund_prices (fund_id, date, nav_e4, source, fetched_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (fund_id, date) DO UPDATE
         SET nav_e4 = excluded.nav_e4, source = excluded.source, fetched_at = excluded.fetched_at
         WHERE fund_prices.source = 'FT' AND excluded.source = 'YAHOO'`,
    );
    const fetchedAt = new Date(this.deps.nowMs()).toISOString();
    let saved = 0;
    for (const quote of quotes) {
      const info = statement.run(FUND.id, quote.date, quote.navE4, source, fetchedAt);
      saved += Number(info.changes);
    }
    return saved;
  }

  /** Una pasada completa. Si ya hay una en marcha, espera a esa en lugar de empezar otra. */
  run(trigger: FundPriceTrigger): Promise<FundPriceRun | null> {
    if (this.running === null) {
      this.running = this.runOnce(trigger)
        .catch((error: unknown) => {
          // Un fallo de la base no tumba la sincronización ni el arranque.
          this.log(`precio del fondo: no se pudo completar (${(error as Error).message})`);
          return null;
        })
        .finally(() => {
          this.running = null;
        });
    }
    return this.running;
  }

  /** Se resuelve cuando no hay ninguna pasada en marcha. */
  async idle(): Promise<void> {
    await this.running;
  }

  /** Tras `stop` ya no se lanza ninguna pasada más (se cierra el servidor). */
  stop(): void {
    this.stopped = true;
  }

  private async runOnce(trigger: FundPriceTrigger): Promise<FundPriceRun | null> {
    if (this.stopped || !this.hasFund()) return null;
    const { db, primary, fallback } = this.deps;
    const startedAt = new Date(this.deps.nowMs()).toISOString();
    const today = this.today();
    const yesterday = addDays(today, -1);
    const recent = addDays(today, -YAHOO_LOOKBACK_DAYS);
    const first = this.latestPrice() === null ? this.firstPurchaseDate() : null;
    const from = first !== null && first < recent ? first : recent;

    let saved = 0;
    let source: "YAHOO" | "FT" | null = null;
    const failures: string[] = [];
    let primaryFailed = false;

    try {
      const count = this.save(await primary.fetchPrices(from, today), "YAHOO");
      if (count > 0) {
        saved += count;
        source = "YAHOO";
      }
    } catch (error) {
      primaryFailed = true;
      failures.push(reason(error));
      this.log(`precio del fondo: ${primary.id} falló (${reason(error)})`);
    }

    // FT: solo los días hábiles hasta ayer que aún no tienen precio.
    const have = this.storedDates(from);
    const missing: string[] = [];
    for (let day = from; day <= yesterday; day = addDays(day, 1)) {
      if (isWeekday(day) && !have.has(day)) missing.push(day);
    }
    let fallbackFailed = false;
    if (missing.length > 0) {
      try {
        const quotes = (await fallback.fetchPrices(missing[0] as string, yesterday)).filter((q) =>
          missing.includes(q.date),
        );
        const count = this.save(quotes, "FT");
        if (count > 0) {
          saved += count;
          source ??= "FT";
        }
      } catch (error) {
        fallbackFailed = true;
        failures.push(reason(error));
        this.log(`precio del fondo: ${fallback.id} falló (${reason(error)})`);
      }
    }

    // Error solo si las dos fuentes fallaron; con una sola caída hay precio (o no hay nada nuevo).
    const bothDown = primaryFailed && fallbackFailed;
    const error = bothDown ? failures.join(" ") : null;
    const result: FundPriceRun["result"] = bothDown ? "ERROR" : saved > 0 ? "OK" : "NO_NEW";
    const latestDate = this.latestPrice()?.date ?? null;
    db.prepare(
      `INSERT INTO fund_price_runs (id, fund_id, run_date, started_at, result, source, latest_date, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(this.newRunId(), FUND.id, today, startedAt, result, source, latestDate, error);
    // La aportación programada apunta la compra de cada semana (también si las fuentes fallaron).
    generatePlannedBuys(db, today);
    this.log(
      `precio del fondo (${trigger}): ${result}, ${saved} nuevos` +
        (latestDate === null ? ", sin ningún precio todavía" : `, último del ${latestDate}`),
    );
    return { result, source, latestDate, saved, error };
  }
}

// ---------------------------------------------------------------------------
// Un trabajo por base: la sincronización lo despierta sin conocerlo.
// ---------------------------------------------------------------------------

const registry = new WeakMap<Db, FundPriceJob>();

/** Lo registra el servidor al arrancar. En la CLI no hay ninguno: despertar no hace nada. */
export function registerFundPriceJob(db: Db, job: FundPriceJob): void {
  registry.set(db, job);
}

/** Despierta al trabajo de esta base, si hay. No espera ni lanza. */
export function kickFundPrices(db: Db): void {
  void registry.get(db)?.run("AFTER_SYNC");
}
