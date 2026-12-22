/**
 * Tipos de Recibos y recurrentes (encargo 007). Es una capa de lectura sobre el libro: un recibo
 * no es un asiento. Importes en céntimos enteros (regla 8); las fechas, `YYYY-MM-DD`.
 */
import { z } from "zod";

// `Cents` vive en index.ts, que reexporta este fichero: se repite aquí para no crear un ciclo.
const Cents = z.int();
const PositiveCents = z.int().positive();

/** Cada cuánto se paga. Lo anual y lo semestral solo se añaden a mano. */
export const BillPeriod = z.enum(["MONTHLY", "BIMONTHLY", "QUARTERLY", "SEMIANNUAL", "ANNUAL"]);
export type BillPeriod = z.infer<typeof BillPeriod>;

/** Recibo, traspaso fijo a otra cuenta propia, o cuota de préstamo (esta última solo en la vista, del 006). */
export const BillKind = z.enum(["BILL", "OWN_TRANSFER", "LOAN"]);
export type BillKind = z.infer<typeof BillKind>;

export const BillStatus = z.enum(["PAID", "PENDING", "LATE", "STOPPED", "NOT_THIS_MONTH"]);
export type BillStatus = z.infer<typeof BillStatus>;

/** Un cambio de importe entre dos cargos seguidos de un recibo fijo. */
export const PriceChange = z.object({
  on: z.iso.date(),
  fromCents: PositiveCents,
  toCents: PositiveCents,
  direction: z.enum(["UP", "DOWN"]),
});
export type PriceChange = z.infer<typeof PriceChange>;

/** Un cargo del libro en el que se basa una propuesta. */
export const BillCharge = z.object({
  entryId: z.string().min(1),
  date: z.iso.date(),
  amountCents: PositiveCents,
});
export type BillCharge = z.infer<typeof BillCharge>;

/** Un «posible recibo»: lo que la app ha visto repetirse y propone añadir. */
export const BillProposal = z.object({
  key: z.string().min(1),
  /** Banda de importe (la mediana de sus cargos) que separa varias suscripciones de un comercio. 0 = cualquiera. */
  bandCents: z.int().min(0),
  name: z.string().min(1),
  accountId: z.string().min(1),
  kind: z.enum(["BILL", "OWN_TRANSFER"]),
  period: BillPeriod,
  amountCents: PositiveCents,
  variable: z.boolean(),
  minCents: PositiveCents,
  maxCents: PositiveCents,
  anchorOn: z.iso.date(),
  charges: z.array(BillCharge).min(3),
});
export type BillProposal = z.infer<typeof BillProposal>;

/** Un recibo, cuota o traspaso en un mes concreto. */
export const BillRow = z.object({
  id: z.string().min(1),
  kind: BillKind,
  name: z.string().min(1),
  accountId: z.string().min(1),
  period: BillPeriod,
  status: BillStatus,
  dueOn: z.iso.date().nullable(),
  expectedCents: PositiveCents,
  variable: z.boolean(),
  minCents: PositiveCents.nullable(),
  maxCents: PositiveCents.nullable(),
  paidOn: z.iso.date().nullable(),
  paidCents: PositiveCents.nullable(),
  entryIds: z.array(z.string()),
  doubleCharged: z.boolean(),
  change: PriceChange.nullable(),
  sharePct: z.int().min(1).max(100).nullable(),
  loanId: z.string().nullable(),
  daysLate: z.int().min(0),
  /**
   * Su categoría (encargo 014): la puesta a mano o, si no, la de sus últimos cargos; `null` si no
   * hay ninguna. Una cuota de préstamo, la de su préstamo. Ausente en un servidor anterior.
   */
  categoryId: z.string().nullable().default(null),
  /** `true` si la categoría la puso el usuario en la hoja del recibo. */
  categoryManual: z.boolean().default(false),
  /** Es una suscripción: su categoría es Suscripciones (o un detalle suyo). */
  subscription: z.boolean().default(false),
});
export type BillRow = z.infer<typeof BillRow>;

/** Cómo se calcula la próxima nómina: el mismo día del mes o el último día hábil. */
export const PaydayRule = z.enum(["DAY", "LAST_BUSINESS_DAY"]);
export type PaydayRule = z.infer<typeof PaydayRule>;

/** La próxima nómina. Siempre estimada; `late` si ya pasó su fecha sin cobro. */
export const Payday = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  on: z.iso.date(),
  rule: PaydayRule,
  estimated: z.literal(true),
  late: z.boolean(),
  chosen: z.boolean(),
});
export type Payday = z.infer<typeof Payday>;

/** «Libre hasta la nómina»: saldo de hoy − recibos − cuotas − a tus cuentas, solo de la cuenta de la nómina. */
export const FreeUntilPayday = z.object({
  accountId: z.string().min(1),
  balanceCents: Cents,
  billsCents: z.int().min(0),
  loansCents: z.int().min(0),
  ownCents: z.int().min(0),
  freeCents: Cents,
  count: z.int().min(0),
  until: z.iso.date(),
  /** Cuántos hay de cada cosa y el nombre de la cuenta (022); un servidor de antes no los manda. */
  counts: z
    .object({ bills: z.int().min(0), loans: z.int().min(0), own: z.int().min(0) })
    .optional(),
  accountName: z.string().optional(),
});
export type FreeUntilPayday = z.infer<typeof FreeUntilPayday>;

const Totals = z.object({ paidCents: z.int().min(0), leftCents: z.int().min(0) });

/** El mes de Recibos: lo que devuelve `GET /api/bills`. */
export const BillsMonth = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  today: z.iso.date(),
  dataAt: z.iso.datetime().nullable(),
  bills: z.array(BillRow),
  loans: z.array(BillRow),
  own: z.array(BillRow),
  totals: z.object({ bills: Totals, all: Totals }),
  /** Lo de después del mes que cae antes de la nómina (cuotas y recibos de diciembre). */
  upcoming: z.array(BillRow),
  proposalsCount: z.int().min(0),
  payday: Payday.nullable(),
  free: FreeUntilPayday.nullable(),
  /** Meses de historial del libro; con menos de 3, la pantalla enseña el vacío de H1. */
  historyMonths: z.int().min(0),
});
export type BillsMonth = z.infer<typeof BillsMonth>;

/** La hoja de un recibo: la fila del mes más sus cargos, cambios y media. */
export const BillDetail = BillRow.extend({
  charges: z.array(
    z.object({
      entryId: z.string().min(1),
      date: z.iso.date(),
      amountCents: PositiveCents,
      linked: z.boolean(),
    }),
  ),
  changes: z.array(PriceChange),
  averageCents: PositiveCents.nullable(),
  keys: z.array(z.string()),
  origin: z.enum(["DETECTED", "MANUAL"]),
});
export type BillDetail = z.infer<typeof BillDetail>;

/** Añadir un recibo: desde una propuesta o desde un movimiento (web) con el periodo a elegir. */
export const CreateBillRequest = z.union([
  z.object({ proposal: z.object({ key: z.string().min(1), bandCents: z.int().min(0) }) }),
  z.object({ entryId: z.string().min(1), period: BillPeriod }),
]);
export type CreateBillRequest = z.infer<typeof CreateBillRequest>;

export const PatchBillRequest = z.object({
  name: z.string().min(1).max(80).optional(),
  period: BillPeriod.optional(),
  paused: z.boolean().optional(),
  /** La categoría del recibo (014); `null` vuelve a la de sus últimos cargos. */
  categoryId: z.string().min(1).nullable().optional(),
});
export type PatchBillRequest = z.infer<typeof PatchBillRequest>;

export const MergeBillRequest = z.object({ otherId: z.string().min(1) });
export type MergeBillRequest = z.infer<typeof MergeBillRequest>;

export const DismissProposalRequest = z.object({
  key: z.string().min(1),
  bandCents: z.int().min(0),
});
export type DismissProposalRequest = z.infer<typeof DismissProposalRequest>;

export const PaydayRequest = z.object({ key: z.string().min(1) });
export type PaydayRequest = z.infer<typeof PaydayRequest>;

/** La tarjeta «Recibos de <mes>» del panel. */
export const PanelBills = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  paidCents: z.int().min(0),
  leftCents: z.int().min(0),
  /** Cuántos recibos, cuotas y traspasos quedan por pasar (013); ausente en un servidor anterior. */
  leftCount: z.int().min(0).optional(),
  freeCents: Cents.nullable(),
  paydayOn: z.iso.date().nullable(),
});
export type PanelBills = z.infer<typeof PanelBills>;
