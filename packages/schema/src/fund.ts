/**
 * Tipos del fondo de inversión (encargo 003). Participaciones y precios son enteros, nunca
 * `float` (regla 8): las participaciones en millonésimas, el valor liquidativo en diezmilésimas
 * de euro. El resto de tipos del plan (reglas, previstas, posición) los añaden los paquetes
 * siguientes.
 */
import { z } from "zod";

/** Céntimos enteros (el mismo que `Cents` del índice, que no se puede importar aquí sin un ciclo). */
const Cents = z.int();

/** Participaciones en millonésimas (6 decimales; la app de MyInvestor enseña 3). */
export const ShareUnits = z.int().min(0);
export type ShareUnits = z.infer<typeof ShareUnits>;

/** Valor liquidativo en diezmilésimas de euro: 14,3854 € = `143854`. */
export const NavE4 = z.int().positive();
export type NavE4 = z.infer<typeof NavE4>;

/** De dónde sale un precio. Prioridad: Yahoo > FT; `MANUAL` es el que escribe el usuario. */
export const NavSourceId = z.enum(["YAHOO", "FT", "MANUAL"]);
export type NavSourceId = z.infer<typeof NavSourceId>;

/** El valor liquidativo de un día. */
export const FundPrice = z.object({
  date: z.iso.date(),
  navE4: NavE4,
  source: NavSourceId,
});
export type FundPrice = z.infer<typeof FundPrice>;

// ---------------------------------------------------------------------------
// P3: aportación programada, previstas y posición (los contratos de plan.md)
// ---------------------------------------------------------------------------

/** La aportación semanal vigente. `weekday`: 1 = lunes … 7 = domingo. */
export const ContributionRule = z.object({
  id: z.string().min(1),
  amountCents: Cents,
  weekday: z.int().min(1).max(7),
  validFrom: z.iso.date(),
  paused: z.boolean(),
});
export type ContributionRule = z.infer<typeof ContributionRule>;

/** Una compra prevista: una predicción que vive fuera del libro (R3 y R10). */
export const PlannedBuy = z.object({
  id: z.string().min(1),
  dueDate: z.iso.date(),
  amountCents: Cents,
  status: z.enum(["PLANNED", "CONFIRMED", "MISSED"]),
  /** Participaciones que compraría al precio de su día; `null` si aún no hay precio. */
  unitsE6: ShareUnits.nullable(),
});
export type PlannedBuy = z.infer<typeof PlannedBuy>;

/** El fondo hoy: lo real del libro, lo previsto aparte y el precio con el que se valora. */
export const FundPosition = z.object({
  fundId: z.string().min(1),
  isin: z.string().min(1),
  name: z.string().min(1),
  /** Reales: las compras del libro más el último ajuste a mano. */
  unitsE6: ShareUnits,
  /** De las previstas `PLANNED` que ya tienen precio. */
  plannedUnitsE6: ShareUnits,
  /** Saldo contable de `myinvestor-fondo`: lo aportado. */
  contributedCents: Cents,
  /** Suma de las previstas `PLANNED`. */
  plannedCents: Cents,
  /** El último precio guardado. */
  price: FundPrice.nullable(),
  /** (reales + previstas) × precio; `null` sin precio. */
  valueCents: Cents.nullable(),
  gainCents: Cents.nullable(),
  gainBasisPoints: z.int().nullable(),
  /**
   * Lo que aún no tiene precio (compras y previstas), a su coste: con `valueCents`, lo que cuenta el
   * fondo en el saldo total (022). Un servidor de antes no lo manda.
   */
  pendingCents: Cents.optional(),
  /** Compras reales sin precio todavía (cuentan en lo aportado, no en las participaciones). */
  pendingPriceCount: z.int().min(0),
  /** Último día que cubre el extracto importado de la cuenta de MyInvestor. */
  lastStatementDate: z.iso.date().nullable(),
});
export type FundPosition = z.infer<typeof FundPosition>;

/** `GET /api/fund` (y lo que devuelven la regla y la pausa). */
export const FundResponse = z.object({
  position: FundPosition,
  rule: ContributionRule.nullable(),
  planned: z.array(PlannedBuy),
});
export type FundResponse = z.infer<typeof FundResponse>;

/** `PUT /api/fund/rule`. */
export const PutContributionRule = z.strictObject({
  amountCents: Cents.positive(),
  weekday: z.int().min(1).max(7),
});
export type PutContributionRule = z.infer<typeof PutContributionRule>;

/** `POST /api/fund/rule/pause`: `true` pausa, `false` reanuda. */
export const PauseContributionRule = z.strictObject({ paused: z.boolean() });
export type PauseContributionRule = z.infer<typeof PauseContributionRule>;

/** `POST /api/fund/adjustment`: sin `confirm`, solo la vista previa. */
export const AdjustmentRequest = z.strictObject({
  asOf: z.iso.date(),
  unitsE6: ShareUnits,
  /** Lo invertido real a esa fecha (el «Invertido» de la app de MyInvestor), en céntimos. Opcional (H4b). */
  investedCents: Cents.min(0).optional(),
  confirm: z.boolean().default(false),
});
export type AdjustmentRequest = z.infer<typeof AdjustmentRequest>;

/** La diferencia entre lo que calculaba la app y lo que dice el usuario. */
export const AdjustmentPreview = z.object({
  asOf: z.iso.date(),
  computedUnitsE6: ShareUnits,
  unitsE6: ShareUnits,
  diffUnitsE6: z.int(),
  /** Solo si el ajuste trae lo invertido (H4b): el saldo del libro a esa fecha, lo que dice el usuario y la diferencia. */
  computedContributedCents: Cents.optional(),
  investedCents: Cents.optional(),
  diffInvestedCents: z.int().optional(),
});
export type AdjustmentPreview = z.infer<typeof AdjustmentPreview>;
