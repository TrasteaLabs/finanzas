/**
 * Matemáticas puras del fondo de inversión (encargo 003): participaciones, valor y ganancia sin
 * `float` (regla 8). Los productos pasan de 2⁵³, así que todo se calcula con `bigint` y se
 * redondea en un solo sitio (`roundHalfUp`).
 *
 * - Participaciones (`unitsE6`): millonésimas de participación.
 * - Valor liquidativo (`navE4`): diezmilésimas de euro (14,3854 € = 143854).
 */
import type { FundPrice } from "@finanzas/schema";
import { businessDaysBetween } from "./dates";

/** 10⁸ = 10⁴ (diezmilésimas de euro) × 10⁴ (de céntimos a millonésimas: 10⁶ / 10²). */
const SCALE = 100_000_000n;

/**
 * `num / den` redondeado a la mitad más cercana; los empates se alejan de cero (la mitad hacia
 * arriba en positivo, y simétrico en negativo: −2,5 → −3). `den` tiene que ser positivo.
 */
export function roundHalfUp(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new RangeError("roundHalfUp: el divisor tiene que ser positivo");
  const sign = num < 0n ? -1n : 1n;
  return sign * ((2n * sign * num + den) / (2n * den));
}

function toSafeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError("fund: el resultado no cabe en un entero seguro");
  }
  return Number(value);
}

/** Participaciones (millonésimas) que compra `amountCents` al valor liquidativo `navE4`. */
export function unitsForAmount(amountCents: number, navE4: number): number {
  return toSafeNumber(roundHalfUp(BigInt(amountCents) * SCALE, BigInt(navE4)));
}

/** Valor en céntimos de `unitsE6` participaciones al valor liquidativo `navE4`. */
// biome-ignore lint/suspicious/noShadowRestrictedNames: el nombre lo fija plan.md («Contratos»); quien lo importe, con alias (`valueOf as fundValue`)
export function valueOf(unitsE6: number, navE4: number): number {
  return toSafeNumber(roundHalfUp(BigInt(unitsE6) * BigInt(navE4), SCALE));
}

/**
 * Precio de un día: el de ese día o, si no hay (fin de semana, festivo), el del siguiente día con
 * precio. `undefined` si no hay ninguno desde esa fecha. `prices` puede venir en cualquier orden.
 */
export function priceOn(prices: readonly FundPrice[], date: string): FundPrice | undefined {
  let best: FundPrice | undefined;
  for (const price of prices) {
    if (price.date >= date && (best === undefined || price.date < best.date)) best = price;
  }
  return best;
}

/**
 * Ganancia sobre lo aportado en puntos básicos, con redondeo a la mitad (810 → «+8,1 %»).
 * `null` si no hay nada aportado (no se puede dividir).
 */
export function gainBasisPoints(valueCents: number, contributedCents: number): number | null {
  if (contributedCents <= 0) return null;
  return toSafeNumber(
    roundHalfUp(BigInt(valueCents - contributedCents) * 10_000n, BigInt(contributedCents)),
  );
}

/** Una compra real del fondo: su día de valor y lo que costó (en positivo). */
export interface FundBuy {
  valueDate: string;
  amountCents: number;
}

/**
 * Participaciones reales y compras sin precio. Parte del último ajuste a mano (`adjustment`:
 * participaciones que el usuario vio a una fecha) y suma solo las compras con día de valor
 * posterior; sin ajuste, suma todas. Cada compra usa el precio de su día o el del siguiente día
 * con precio (`priceOn`); si aún no hay ninguno, no suma y cuenta como pendiente de precio.
 */
export function computePosition(
  buys: readonly FundBuy[],
  prices: readonly FundPrice[],
  adjustment?: { asOf: string; unitsE6: number },
): { unitsE6: number; pendingPriceCount: number } {
  let units = BigInt(adjustment?.unitsE6 ?? 0);
  let pendingPriceCount = 0;
  for (const buy of buys) {
    if (adjustment !== undefined && buy.valueDate <= adjustment.asOf) continue;
    const price = priceOn(prices, buy.valueDate);
    if (price === undefined) pendingPriceCount++;
    else units += BigInt(unitsForAmount(buy.amountCents, price.navE4));
  }
  return { unitsE6: toSafeNumber(units), pendingPriceCount };
}

/** Una compra prevista por la regla de aportación. */
export interface PlannedLike {
  id: string;
  dueDate: string;
  amountCents: number;
}

/** Una compra real candidata a confirmar una prevista. */
export interface RealBuyLike {
  entryId: string;
  valueDate: string;
  amountCents: number;
}

/**
 * Empareja previstas con compras reales. Casa si el día de valor está a `businessDays` días
 * hábiles o menos de la fecha prevista (3 por defecto) y el importe real está entre
 * `previsto − toleranceCents` (99 por defecto) y `previsto`: a veces el banco cobra unos céntimos
 * menos, nunca más. Gana la pareja más cercana en días (hábiles, luego naturales) y cada compra
 * real se usa una sola vez. Determinista: a igualdad, la fecha prevista y los ids más bajos.
 */
export function matchPlannedBuys(
  planned: readonly PlannedLike[],
  real: readonly RealBuyLike[],
  opts: { businessDays?: number; toleranceCents?: number } = {},
): { id: string; entryId: string }[] {
  const maxDays = opts.businessDays ?? 3;
  const tolerance = opts.toleranceCents ?? 99;
  const pairs: { id: string; entryId: string; key: string }[] = [];
  for (const p of planned) {
    for (const r of real) {
      const gap = p.amountCents - r.amountCents;
      if (gap < 0 || gap > tolerance) continue;
      const business = businessDaysBetween(p.dueDate, r.valueDate);
      if (business > maxDays) continue;
      const natural = Math.abs(Date.parse(r.valueDate) - Date.parse(p.dueDate)) / 86_400_000;
      // Orden: más cerca en días hábiles, luego naturales, luego fecha prevista, luego ids. La
      // clave es única por pareja, así que el orden nunca queda a medias.
      const key = [
        String(business).padStart(4, "0"),
        String(natural).padStart(6, "0"),
        p.dueDate,
        p.id,
        r.entryId,
      ].join("|");
      pairs.push({ id: p.id, entryId: r.entryId, key });
    }
  }
  pairs.sort((a, b) => (a.key < b.key ? -1 : 1));
  const usedPlanned = new Set<string>();
  const usedReal = new Set<string>();
  const result: { id: string; entryId: string }[] = [];
  for (const pair of pairs) {
    if (usedPlanned.has(pair.id) || usedReal.has(pair.entryId)) continue;
    usedPlanned.add(pair.id);
    usedReal.add(pair.entryId);
    result.push({ id: pair.id, entryId: pair.entryId });
  }
  return result;
}
