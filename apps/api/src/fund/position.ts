/**
 * La posición del fondo (encargo 003, P3): participaciones, valor y ganancia, calculadas al leer
 * con las compras del libro, los precios guardados y el último ajuste a mano (H4). Las previstas
 * (`fund_planned_buys`) se suman aparte, nunca al libro: el saldo contable no cambia por ellas
 * (R10). Nada de `float`: todo sale de `@finanzas/ledger-engine`.
 */
import {
  computePosition,
  daysBetween,
  type FundBuy,
  valueOf as fundValue,
  gainBasisPoints,
  priceOn,
  unitsForAmount,
} from "@finanzas/ledger-engine";
import type { AdjustmentPreview, FundPosition, FundPrice, PlannedBuy } from "@finanzas/schema";
import { conflict } from "../books/errors";
import type { Db } from "../db/db";
import { FUND } from "./config";

interface Adjustment {
  asOf: string;
  unitsE6: number;
  /** Lo invertido real a esa fecha (H4b), o `null` si el ajuste no lo trae. */
  investedCents: number | null;
}

/** Los precios guardados del fondo, en cualquier orden. */
export function loadPrices(db: Db): FundPrice[] {
  const rows = db
    .prepare("SELECT date, nav_e4, source FROM fund_prices WHERE fund_id = ?")
    .all(FUND.id) as unknown as Array<{
    date: string;
    nav_e4: number;
    source: FundPrice["source"];
  }>;
  return rows.map((r) => ({ date: r.date, navE4: r.nav_e4, source: r.source }));
}

/** Compras reales (aportaciones al fondo) y lo aportado: saldo contable de `myinvestor-fondo`. */
function loadBuys(db: Db): {
  buys: FundBuy[];
  contributedCents: number;
  lines: Array<{ valueDate: string; amountCents: number }>;
} {
  const rows = db
    .prepare(
      `SELECT COALESCE(je.settled_date, substr(je.occurred_at, 1, 10)) AS value_date,
              s.amount_cents AS amount
         FROM splits s JOIN journal_entries je ON je.id = s.entry_id
        WHERE s.account_id = ? AND je.status IN ('POSTED', 'RECONCILED')
        ORDER BY value_date, je.id`,
    )
    .all(FUND.accountId) as unknown as Array<{ value_date: string; amount: number }>;
  const buys = rows
    .filter((r) => r.amount > 0)
    .map((r) => ({ valueDate: r.value_date, amountCents: r.amount }));
  const contributedCents = rows.reduce((sum, r) => sum + r.amount, 0);
  const lines = rows.map((r) => ({ valueDate: r.value_date, amountCents: r.amount }));
  return { buys, contributedCents, lines };
}

/** El último ajuste a mano con fecha anterior a `before` (o el último de todos). */
function latestAdjustment(db: Db, before?: string): Adjustment | undefined {
  const row = (
    before === undefined
      ? db
          .prepare(
            "SELECT as_of, units_e6, invested_cents FROM fund_unit_adjustments WHERE fund_id = ? ORDER BY as_of DESC, created_at DESC, id DESC LIMIT 1",
          )
          .get(FUND.id)
      : db
          .prepare(
            "SELECT as_of, units_e6, invested_cents FROM fund_unit_adjustments WHERE fund_id = ? AND as_of < ? ORDER BY as_of DESC, created_at DESC, id DESC LIMIT 1",
          )
          .get(FUND.id, before)
  ) as { as_of: string; units_e6: number; invested_cents: number | null } | undefined;
  return row === undefined
    ? undefined
    : { asOf: row.as_of, unitsE6: row.units_e6, investedCents: row.invested_cents };
}

/** Último día que cubre el extracto importado de la cuenta de MyInvestor, o `null` si no hay. */
export function lastStatementDate(db: Db): string | null {
  const row = db
    .prepare("SELECT MAX(last_date) AS d FROM import_batches WHERE account_id = ?")
    .get(FUND.cashAccountId) as { d: string | null };
  return row.d;
}

/** Las previstas que aún cuentan (`PLANNED`) con sus participaciones al precio de su día. */
function plannedRows(db: Db): Array<{ id: string; dueDate: string; amountCents: number }> {
  return (
    db
      .prepare(
        "SELECT id, due_date, amount_cents FROM fund_planned_buys WHERE status = 'PLANNED' ORDER BY due_date, id",
      )
      .all() as unknown as Array<{ id: string; due_date: string; amount_cents: number }>
  ).map((r) => ({ id: r.id, dueDate: r.due_date, amountCents: r.amount_cents }));
}

/** Participaciones de una prevista al precio de su día (o el siguiente), o `null` sin precio. */
function plannedUnits(prices: readonly FundPrice[], dueDate: string, cents: number): number | null {
  const price = priceOn(prices, dueDate);
  return price === undefined ? null : unitsForAmount(cents, price.navE4);
}

/** Cuántas previstas enseña la web (las más recientes). */
const PLANNED_LIST_LIMIT = 30;

/**
 * Previstas para enseñar (`GET /api/fund`): las más recientes sin archivar, de la fecha más
 * reciente a la más antigua.
 */
export function plannedBuys(db: Db, prices: readonly FundPrice[]): PlannedBuy[] {
  const rows = db
    .prepare(
      `SELECT id, due_date, amount_cents, status FROM fund_planned_buys
        WHERE dismissed_at IS NULL ORDER BY due_date DESC, id DESC LIMIT ${PLANNED_LIST_LIMIT}`,
    )
    .all() as unknown as Array<{
    id: string;
    due_date: string;
    amount_cents: number;
    status: PlannedBuy["status"];
  }>;
  return rows.map((r) => ({
    id: r.id,
    dueDate: r.due_date,
    amountCents: r.amount_cents,
    status: r.status,
    unitsE6: plannedUnits(prices, r.due_date, r.amount_cents),
  }));
}

/**
 * La posición a `today`. Las previstas con fecha posterior a hoy no cuentan (aún no tocan). El
 * valor es (reales + previstas con precio) × el último precio; la ganancia se mide contra lo que
 * costó lo que sí está valorado (lo aportado, más las previstas con precio, menos las compras aún
 * sin precio), para que una compra pendiente o una prevista no se cuente como pérdida o ganancia.
 */
export function fundPosition(db: Db, today: string): FundPosition {
  const prices = loadPrices(db);
  const { buys, contributedCents: ledgerCents, lines } = loadBuys(db);
  const adjustment = latestAdjustment(db);
  const real = computePosition(buys, prices, adjustment);
  // H4b: con lo invertido real del último ajuste, lo aportado parte de ahí y suma lo posterior
  // (el mismo criterio que las participaciones). Sin ese dato, el saldo del libro, como siempre.
  const contributedCents =
    adjustment?.investedCents == null
      ? ledgerCents
      : adjustment.investedCents +
        lines.filter((l) => l.valueDate > adjustment.asOf).reduce((s, l) => s + l.amountCents, 0);

  let plannedUnitsE6 = 0;
  let plannedCents = 0;
  let pricedPlannedCents = 0;
  for (const p of plannedRows(db)) {
    if (p.dueDate > today) continue;
    plannedCents += p.amountCents;
    const units = plannedUnits(prices, p.dueDate, p.amountCents);
    if (units !== null) {
      plannedUnitsE6 += units;
      pricedPlannedCents += p.amountCents;
    }
  }

  let pendingCents = 0;
  for (const buy of buys) {
    if (adjustment !== undefined && buy.valueDate <= adjustment.asOf) continue;
    if (priceOn(prices, buy.valueDate) === undefined) pendingCents += buy.amountCents;
  }

  const price = prices.reduce<FundPrice | null>(
    (latest, p) => (latest === null || p.date > latest.date ? p : latest),
    null,
  );
  const valueCents = price === null ? null : fundValue(real.unitsE6 + plannedUnitsE6, price.navE4);
  const cost = contributedCents + pricedPlannedCents - pendingCents;
  return {
    fundId: FUND.id,
    isin: FUND.isin,
    name: FUND.name,
    unitsE6: real.unitsE6,
    plannedUnitsE6,
    contributedCents,
    plannedCents,
    price,
    valueCents,
    gainCents: valueCents === null ? null : valueCents - cost,
    gainBasisPoints: valueCents === null ? null : gainBasisPoints(valueCents, cost),
    pendingCents: pendingCents + plannedCents - pricedPlannedCents,
    pendingPriceCount: real.pendingPriceCount,
    lastStatementDate: lastStatementDate(db),
  };
}

/** Un precio de hasta estos días antes de una fecha sirve para valorar el fondo en ella. */
const CLOSE_PRICE_DAYS = 10;

/**
 * Lo que contaba el fondo en el saldo total a `date` (022), con la misma vara que hoy: las
 * participaciones de entonces al precio de entonces, más lo que aún no tenía precio a su coste.
 * `plannedCents` es lo previsto hasta esa fecha, que se resta de la cuenta de la que sale.
 * `null` si había participaciones y ningún precio de esos días: no se inventa.
 */
export function fundTotalOn(
  db: Db,
  date: string,
): { totalCents: number; plannedCents: number } | null {
  const prices = loadPrices(db);
  const { buys, contributedCents, lines } = loadBuys(db);
  const adjustment = latestAdjustment(db);
  const planned = plannedRows(db).filter((p) => p.dueDate <= date);
  const plannedCents = planned.reduce((n, p) => n + p.amountCents, 0);

  const latest = prices.reduce<FundPrice | null>(
    (best, p) => (best === null || p.date > best.date ? p : best),
    null,
  );
  // Sin ningún precio, hoy también cuenta por lo aportado: la misma vara.
  if (latest === null) {
    const after = lines.filter((l) => l.valueDate > date).reduce((n, l) => n + l.amountCents, 0);
    const base =
      adjustment?.investedCents == null
        ? contributedCents
        : adjustment.investedCents +
          lines.filter((l) => l.valueDate > adjustment.asOf).reduce((n, l) => n + l.amountCents, 0);
    return { totalCents: base - after + plannedCents, plannedCents };
  }

  // Participaciones a esa fecha: las del último ajuste, más las compras posteriores a él o, si la
  // fecha es anterior, menos las que se hicieron entre medias.
  let unitsE6 = adjustment?.unitsE6 ?? 0;
  let unpricedCents = 0;
  const from = adjustment?.asOf ?? "";
  for (const buy of buys) {
    const later = buy.valueDate > from && buy.valueDate <= date;
    const undone = buy.valueDate <= from && buy.valueDate > date;
    if (!later && !undone) continue;
    const price = priceOn(prices, buy.valueDate);
    if (undone) {
      if (price === undefined) return null;
      unitsE6 -= unitsForAmount(buy.amountCents, price.navE4);
    } else if (price === undefined) unpricedCents += buy.amountCents;
    else unitsE6 += unitsForAmount(buy.amountCents, price.navE4);
  }
  for (const p of planned) {
    const units = plannedUnits(prices, p.dueDate, p.amountCents);
    if (units === null) unpricedCents += p.amountCents;
    else unitsE6 += units;
  }
  if (unitsE6 < 0) return null;
  if (unitsE6 === 0) return { totalCents: unpricedCents, plannedCents };

  const price = prices
    .filter((p) => p.date <= date)
    .reduce<FundPrice | null>((best, p) => (best === null || p.date > best.date ? p : best), null);
  if (
    price === null ||
    (price.date !== latest.date && daysBetween(price.date, date) > CLOSE_PRICE_DAYS)
  ) {
    return null;
  }
  return { totalCents: fundValue(unitsE6, price.navE4) + unpricedCents, plannedCents };
}

export interface AdjustmentInput {
  asOf: string;
  unitsE6: number;
  /** Lo invertido real a `asOf` (H4b), en céntimos; opcional. */
  investedCents?: number | undefined;
}

function assertAsOf(asOf: string, today: string): void {
  if (asOf > today) throw conflict("La fecha del ajuste no puede ser futura.");
}

/** H4, primer paso: lo que la app calculaba a esa fecha frente a lo que dice el usuario. */
export function previewAdjustment(
  db: Db,
  input: AdjustmentInput,
  today: string,
): AdjustmentPreview {
  assertAsOf(input.asOf, today);
  const { buys, lines } = loadBuys(db);
  const computed = computePosition(
    buys.filter((b) => b.valueDate <= input.asOf),
    loadPrices(db),
    latestAdjustment(db, input.asOf),
  );
  const preview: AdjustmentPreview = {
    asOf: input.asOf,
    computedUnitsE6: computed.unitsE6,
    unitsE6: input.unitsE6,
    diffUnitsE6: input.unitsE6 - computed.unitsE6,
  };
  if (input.investedCents === undefined) return preview;
  // H4b: lo que dice el libro a esa fecha frente a lo invertido que escribe el usuario.
  const computedContributedCents = lines
    .filter((l) => l.valueDate <= input.asOf)
    .reduce((s, l) => s + l.amountCents, 0);
  return {
    ...preview,
    computedContributedCents,
    investedCents: input.investedCents,
    diffInvestedCents: input.investedCents - computedContributedCents,
  };
}

/** H4, segundo paso: guarda el ajuste. Desde esa fecha, la posición suma cada aportación. */
export function saveAdjustment(
  db: Db,
  input: AdjustmentInput,
  ctx: { today: string; now: string; id: string },
): AdjustmentPreview {
  if (db.prepare("SELECT 1 FROM funds WHERE id = ?").get(FUND.id) === undefined) {
    throw conflict("MyInvestor aún no está dado de alta: importa primero su extracto.");
  }
  const preview = previewAdjustment(db, input, ctx.today);
  db.prepare(
    `INSERT INTO fund_unit_adjustments (id, fund_id, as_of, units_e6, computed_units_e6, created_at, invested_cents)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    ctx.id,
    FUND.id,
    input.asOf,
    input.unitsE6,
    preview.computedUnitsE6,
    ctx.now,
    input.investedCents ?? null,
  );
  return preview;
}
