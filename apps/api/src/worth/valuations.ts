/**
 * Valores a mano: la vivienda y los PIAS (encargo 006, P4; H12). Un valor que escribe el usuario es
 * una **valoración**, no un movimiento: vive en `valuations`, fuera del libro, y cambiarlo no crea
 * ningún asiento (ni ingreso ni gasto del mes). Cada cifra va con su fecha y, si ya es vieja
 * (vivienda: más de 12 meses; cuenta: más de 35 días), se dice.
 *
 * - **Vivienda** (`home`): su valor es el último guardado; sin ninguno, `null` (nunca 0 €). Puede
 *   ser estimado con el índice del INE (encargo 021, `home-estimate.ts`): cada fila dice su origen.
 * - **Cuenta** (`account:<id>`, los PIAS): último valor a mano + lo aportado desde esa fecha (el
 *   saldo del libro de hoy menos el de aquel día). Sin valor a mano, el saldo del libro.
 */
import { daysBetween } from "@finanzas/ledger-engine";
import type { Valuation, ValuationEntry, ValuationInfo, ValuationTarget } from "@finanzas/schema";
import { invalid, notFound } from "../books/errors";
import type { Db } from "../db/db";
import { computeBalances, getAccount } from "../import/ledger";
import { loanAccountIds } from "../loans/store";
import { quarterOf } from "./ipv";

/** La cuenta de los PIAS (sale del manifiesto). */
export const PIAS_ACCOUNT_ID = "bbva-pias";

/** Una vivienda sin valor nuevo en más de 12 meses, y una cuenta valorada en más de 35 días, se avisan. */
export const ACCOUNT_STALE_DAYS = 35;
export const HOME_STALE_MONTHS = 12;

export interface ValuationContext {
  /** Hoy en Madrid (YYYY-MM-DD). */
  today: string;
  /** Instante actual (ISO). */
  now: string;
  /** Id nuevo para cada valor. */
  newId: () => string;
}

const accountOf = (target: ValuationTarget): string | undefined =>
  target.startsWith("account:") ? target.slice("account:".length) : undefined;

/**
 * Un valor se guarda como cualquier otro: sin tocar el libro. Lo que entra por aquí es siempre a
 * mano. En la vivienda, si es el último valor a mano, pasa a ser el punto de partida de la
 * estimación: las estimaciones de su trimestre en adelante salieron de otro punto y se descartan.
 */
export function putValuation(db: Db, v: Valuation, ctx: ValuationContext): void {
  if (v.asOf > ctx.today) throw invalid("La fecha del valor no puede ser de mañana.");
  const id = accountOf(v.target);
  if (id !== undefined) {
    const account = getAccount(db, id);
    if (!account || account.type !== "ASSET" || loanAccountIds(db).has(id)) {
      throw invalid("Esa cuenta no existe o no es de dinero: no se le puede poner un valor.");
    }
  }
  db.prepare(
    `INSERT INTO valuations (id, target, value_cents, as_of, created_at, source)
     VALUES (?, ?, ?, ?, ?, 'MANUAL')`,
  ).run(ctx.newId(), v.target, v.valueCents, v.asOf, ctx.now);
  if (v.target === "home" && latestManualValuation(db, "home")?.asOf === v.asOf) {
    db.prepare(
      "DELETE FROM valuations WHERE target = 'home' AND source = 'ESTIMATED' AND quarter >= ?",
    ).run(quarterOf(v.asOf));
  }
}

interface ValuationRow {
  target: string;
  value_cents: number;
  as_of: string;
  source: ValuationEntry["source"];
  quarter: string | null;
}

const toEntry = (r: ValuationRow): ValuationEntry => ({
  target: r.target,
  valueCents: r.value_cents,
  asOf: r.as_of,
  source: r.source,
  quarter: r.quarter,
});

/** Los valores de un objetivo, del más reciente (por su fecha y, a igual fecha, el último escrito). */
export function valuationHistory(db: Db, target: ValuationTarget, limit = 10): ValuationEntry[] {
  const rows = db
    .prepare(
      `SELECT target, value_cents, as_of, source, quarter FROM valuations WHERE target = ?
       ORDER BY as_of DESC, rowid DESC LIMIT ?`,
    )
    .all(target, limit) as unknown as ValuationRow[];
  return rows.map(toEntry);
}

/** El último valor guardado (a mano o estimado), o `undefined` si no hay ninguno. */
export function latestValuation(db: Db, target: ValuationTarget): ValuationEntry | undefined {
  return valuationHistory(db, target, 1)[0];
}

/** El último valor puesto a mano: el punto de partida de la estimación de la vivienda. */
export function latestManualValuation(db: Db, target: ValuationTarget): ValuationEntry | undefined {
  const row = db
    .prepare(
      `SELECT target, value_cents, as_of, source, quarter FROM valuations
        WHERE target = ? AND source = 'MANUAL' ORDER BY as_of DESC, rowid DESC LIMIT 1`,
    )
    .get(target) as unknown as ValuationRow | undefined;
  return row === undefined ? undefined : toEntry(row);
}

/** `iso` más `months` meses (el mismo día; un 29-31 que no existe pasa al último del mes). */
function addMonths(iso: string, months: number): string {
  const [y, m, d] = [Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), Number(iso.slice(8, 10))];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/**
 * ¿Es viejo un valor? La vivienda, con más de 12 meses (12 meses justos no; un día más, sí); una
 * cuenta, con más de 35 días (35 no, 36 sí).
 */
export function isStale(kind: "home" | "account", asOf: string, today: string): boolean {
  return kind === "home"
    ? addMonths(asOf, HOME_STALE_MONTHS) < today
    : daysBetween(asOf, today) > ACCOUNT_STALE_DAYS;
}

/** Días que vale una consulta buena al INE para dar la estimación de la vivienda por al día. */
export const HOME_ESTIMATE_FRESH_DAYS = 7;

/**
 * ¿Está al día la estimación de la vivienda (encargo 021)? Encendida y con una consulta buena al
 * INE hace como mucho 7 días: el valor es el del último trimestre publicado, aunque la fecha del
 * valor tenga más de 12 meses porque el INE aún no ha sacado uno nuevo.
 */
export function homeEstimateCurrent(db: Db, today: string): boolean {
  const row = db
    .prepare("SELECT enabled, last_check_ok, last_check_date FROM home_estimate WHERE id = 1")
    .get() as
    | { enabled: number; last_check_ok: number | null; last_check_date: string | null }
    | undefined;
  return (
    row !== undefined &&
    row.enabled === 1 &&
    row.last_check_ok === 1 &&
    row.last_check_date !== null &&
    daysBetween(row.last_check_date, today) <= HOME_ESTIMATE_FRESH_DAYS
  );
}

/**
 * El valor de una cuenta valorada a mano: último valor + lo aportado desde su fecha. Sin valor a
 * mano, el saldo del libro (con `asOf: null`). `null` si la cuenta no existe o está archivada (los
 * PIAS cancelados salen de «Tengo» y se quedan en el historial).
 */
export function accountValue(
  db: Db,
  accountId: string,
  today: string,
): { valueCents: number; asOf: string | null; stale: boolean } | null {
  const account = getAccount(db, accountId);
  if (!account || account.archived) return null;
  const now = computeBalances(db);
  const balance = now.get(accountId) ?? account.openingBalanceCents;
  const latest = latestValuation(db, `account:${accountId}`);
  if (!latest) return { valueCents: balance, asOf: null, stale: false };
  const then = computeBalances(db, latest.asOf).get(accountId) ?? account.openingBalanceCents;
  return {
    valueCents: latest.valueCents + (balance - then),
    asOf: latest.asOf,
    stale: isStale("account", latest.asOf, today),
  };
}

/** El valor de los PIAS (ver `accountValue`). */
export const piasValue = (db: Db, today: string) => accountValue(db, PIAS_ACCOUNT_ID, today);

/** Lo que se sabe del valor de un objetivo: valor, fecha, si es viejo y los últimos valores. */
export function valuationInfo(db: Db, target: ValuationTarget, today: string): ValuationInfo {
  const history = valuationHistory(db, target);
  const id = accountOf(target);
  if (id === undefined) {
    const latest = history[0];
    return {
      target,
      valueCents: latest?.valueCents ?? null,
      asOf: latest?.asOf ?? null,
      stale: latest
        ? isStale("home", latest.asOf, today) && !homeEstimateCurrent(db, today)
        : false,
      history,
      source: latest?.source ?? null,
      quarter: latest?.source === "ESTIMATED" ? latest.quarter : null,
    };
  }
  const value = accountValue(db, id, today);
  if (!value) throw notFound(`No existe la cuenta ${id}.`);
  return {
    target,
    valueCents: value.valueCents,
    asOf: value.asOf,
    stale: value.stale,
    history,
    source: value.asOf === null ? null : "MANUAL",
    quarter: null,
  };
}
