/**
 * Tipos de los préstamos (encargo 006). El tipo de interés lleva decimales, así que es un entero
 * en millonésimas (`RateE6`: 2,35 % = 23 500), nunca un `float` (regla 8). El resto de tipos del
 * plan (alta, ficha, cola, patrimonio) los añaden los paquetes siguientes.
 */
import { z } from "zod";

// `Cents` vive en index.ts, que reexporta este fichero: se repite aquí para no crear un ciclo.
const Cents = z.int();

/** Tipo en millonésimas: 2,35 % = `23_500`. También sirve para los porcentajes de la comisión. */
export const RateE6 = z.int().min(0);
export type RateE6 = z.infer<typeof RateE6>;

/** Cobro a fin de mes (`EOM`) o un día fijo del mes (`DAY`). */
export const DueRule = z.enum(["EOM", "DAY"]);
export type DueRule = z.infer<typeof DueRule>;

/** Si la cuota cae en sábado o domingo: el día hábil anterior (`PREVIOUS`) o ese mismo día. */
export const BusinessDay = z.enum(["PREVIOUS", "NONE"]);
export type BusinessDay = z.infer<typeof BusinessDay>;

/** Base de los intereses: días comerciales sobre 360 (cada mes = 30 días) o naturales sobre 365. */
export const DayCount = z.enum(["30_360", "ACT_365"]);
export type DayCount = z.infer<typeof DayCount>;

/**
 * Periodo de ajuste (de la firma a la primera cuota): `NONE` (la primera cuota es un mes más),
 * `WITH_FIRST` (esos intereses, por días naturales/365, van dentro de la primera cuota) o
 * `SEPARATE` (se cobran aparte y no cuentan en el cuadro).
 */
export const Adjustment = z.enum(["NONE", "WITH_FIRST", "SEPARATE"]);
export type Adjustment = z.infer<typeof Adjustment>;

/** Un tramo de la comisión por amortizar antes. `toMonths: null` = sin tope. */
export const FeeTier = z
  .object({
    pctE6: RateE6,
    basis: z.enum(["YEARS_SINCE_SIGNING", "TIME_REMAINING"]),
    fromMonths: z.int().min(0),
    toMonths: z.int().min(0).nullable(),
    isMax: z.boolean(),
  })
  .refine((t) => t.toMonths === null || t.toMonths > t.fromMonths, {
    message: "El tramo tiene que acabar después de empezar",
    path: ["toMonths"],
  });
export type FeeTier = z.infer<typeof FeeTier>;

/** Las condiciones de un préstamo, tal como salen del contrato. */
export const LoanTerms = z
  .object({
    principalCents: Cents.positive(),
    signedOn: z.iso.date(),
    firstDueOn: z.iso.date(),
    termMonths: z.int().min(1).max(480),
    rateE6: RateE6,
    dueRule: DueRule,
    dueDay: z.int().min(1).max(31).nullable(),
    businessDay: BusinessDay,
    dayCount: DayCount,
    adjustment: Adjustment,
  })
  .refine((t) => t.dueRule === "EOM" || t.dueDay !== null, {
    message: "Con cobro en un día fijo hay que decir el día",
    path: ["dueDay"],
  });
export type LoanTerms = z.infer<typeof LoanTerms>;

/** Lo que rehace el cuadro desde un punto, sin tocar lo anterior. */
export const LoanEvent = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("RATE_CHANGE"), fromInstallment: z.int().min(1), rateE6: RateE6 }),
  z.object({
    kind: z.literal("PREPAYMENT"),
    on: z.iso.date(),
    amountCents: Cents.positive(),
    mode: z.enum(["REDUCE_PAYMENT", "REDUCE_TERM"]),
  }),
  z.object({ kind: z.literal("BALANCE_SET"), on: z.iso.date(), pendingCents: Cents.min(0) }),
]);
export type LoanEvent = z.infer<typeof LoanEvent>;

/** Una fila del cuadro de amortización. */
export const ScheduleRow = z.object({
  n: z.int().min(1),
  dueOn: z.iso.date(),
  paymentCents: Cents,
  principalCents: Cents,
  interestCents: Cents,
  pendingCents: Cents,
});
export type ScheduleRow = z.infer<typeof ScheduleRow>;

/** «¿Y si amortizo X?». */
export const SimulateRequest = z.object({
  amountCents: Cents.min(0),
  on: z.iso.date(),
  mode: z.enum(["REDUCE_PAYMENT", "REDUCE_TERM"]),
});
export type SimulateRequest = z.infer<typeof SimulateRequest>;

const SimulateSide = z.object({
  paymentCents: Cents,
  endsOn: z.iso.date(),
  interestLeftCents: Cents,
});

/** Frente a no amortizar. `after: null` si no hay importe o si se paga todo (`paysOff`). */
export const SimulateResult = z.object({
  before: SimulateSide,
  after: SimulateSide.nullable(),
  savedInterestCents: Cents,
  installmentsSaved: z.int(),
  feeCents: Cents,
  feeIsMax: z.boolean(),
  paysOff: z.boolean(),
});
export type SimulateResult = z.infer<typeof SimulateResult>;

// ---------------------------------------------------------------------------
// Alta, ficha y ajustes (P2)
// ---------------------------------------------------------------------------

const Name = z.string().trim().min(1);

/** Lo que el usuario escribe al dar de alta un préstamo (H1). */
export const LoanInput = z
  .object({
    name: Name,
    lender: Name,
    /** La cuenta del banco desde la que se paga. */
    payAccountId: z.string().min(1),
    /** Texto que identifica sus cargos en el concepto del banco. */
    conceptPattern: Name,
    /** Mi parte del préstamo, en %: 100 por defecto, 50 en una reforma a medias. */
    sharePct: z.int().min(1).max(100).default(100),
    /** Concepto de la transferencia con la que me devuelve su parte, y quién es. */
    compensationPattern: Name.nullable().default(null),
    compensationName: Name.nullable().default(null),
    terms: LoanTerms,
    feeTiers: z.array(FeeTier).max(4).default([]),
    /** Si es la hipoteca de la vivienda: la tarjeta de la vivienda enseña lo que queda de ella. */
    securesHome: z.boolean().default(false),
    /** Lo que ve el usuario en el banco o en el cuadro firmado, a esa fecha. */
    statedPending: z.object({ on: z.iso.date(), cents: Cents.min(0) }),
  })
  .refine((l) => (l.compensationPattern === null) === (l.compensationName === null), {
    message: "La compensación necesita el concepto y el nombre, o ninguno",
    path: ["compensationPattern"],
  })
  .refine((l) => l.statedPending.cents <= l.terms.principalCents, {
    message: "El saldo pendiente no puede ser mayor que el capital inicial",
    path: ["statedPending", "cents"],
  })
  .refine((l) => l.statedPending.on >= l.terms.signedOn, {
    message: "El saldo pendiente no puede ser de antes de la firma",
    path: ["statedPending", "on"],
  });
export type LoanInput = z.infer<typeof LoanInput>;

/** «La app calculaba X; tú dices Y» (H1). `matchedPayments` y `toReview` los rellena P3. */
export const LoanPreview = z.object({
  computedPendingCents: Cents,
  statedPendingCents: Cents,
  diffCents: z.int(),
  matchedPayments: z.int().min(0),
  toReview: z.int().min(0),
});
export type LoanPreview = z.infer<typeof LoanPreview>;

/** Una línea de «Debo»: lo que queda de un préstamo y cuándo acaba. */
export const LoanSummary = z.object({
  id: z.string().min(1),
  name: z.string(),
  lender: z.string(),
  sharePct: z.int().min(1).max(100),
  /** Lo que se debe hoy según el libro; `null` si aún no se ha puesto el saldo. */
  pendingCents: Cents.nullable(),
  myPendingCents: Cents.nullable(),
  paidPct: z.int().min(0).max(100),
  endsOn: z.iso.date().nullable(),
  installmentsLeft: z.int().min(0),
  paymentCents: Cents,
  rateE6: RateE6,
  closedOn: z.iso.date().nullable(),
  /** Si es la deuda de la vivienda (P9). Opcional con valor por defecto: la app ya instalada no lo pide. */
  securesHome: z.boolean().default(false),
});
export type LoanSummary = z.infer<typeof LoanSummary>;

/**
 * Lo que pasa con la parte que devuelve la otra persona (una reforma a medias): `monthPending` es el
 * mes (YYYY-MM) de la última cuota pagada cuya devolución aún no ha llegado, o `null`.
 */
export const LoanCompensation = z.object({
  name: z.string(),
  monthPending: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .nullable(),
  lastOn: z.iso.date().nullable(),
  lastCents: Cents.nullable(),
});
export type LoanCompensation = z.infer<typeof LoanCompensation>;

/** Una fila del cuadro con su estado: `paid` (pagada o cubierta por el saldo puesto) y `next` (la que toca). */
export const LoanRowState = ScheduleRow.extend({ paid: z.boolean(), next: z.boolean() });
export type LoanRowState = z.infer<typeof LoanRowState>;

/** La ficha: sus condiciones, el cuadro entero y los intereses. */
export const LoanDetail = LoanSummary.extend({
  terms: LoanTerms,
  feeTiers: z.array(FeeTier),
  rows: z.array(LoanRowState),
  compensation: LoanCompensation.nullable().default(null),
  interestPaidCents: Cents,
  interestLeftCents: Cents,
  /** El texto que reconoce sus cargos (024); un servidor de antes no lo manda. */
  conceptPattern: z.string().optional(),
});
export type LoanDetail = z.infer<typeof LoanDetail>;

/** Cambio del tipo aplicado (H7): desde qué cuota y a cuánto. Sin `confirm`, solo la vista previa. */
export const RateChangeRequest = z.object({
  rateE6: RateE6,
  fromInstallment: z.int().min(1),
  confirm: z.boolean().default(false),
});
export type RateChangeRequest = z.infer<typeof RateChangeRequest>;

export const RateChangeResult = z.object({
  paymentBeforeCents: Cents,
  paymentAfterCents: Cents,
  /** La cuota desde la que cambia ya venció: se rehace el cuadro desde ahí. */
  rewritesPast: z.boolean(),
  applied: z.boolean(),
});
export type RateChangeResult = z.infer<typeof RateChangeResult>;

/**
 * `PATCH /api/loans/:id` (024): corregir el nombre, el texto que reconoce sus cargos o el día de
 * cobro. Sin `confirm`, solo la vista previa.
 */
export const EditLoanRequest = z
  .strictObject({
    name: Name.optional(),
    conceptPattern: Name.optional(),
    due: z
      .object({ rule: DueRule, day: z.int().min(1).max(31).nullable() })
      .refine((d) => d.rule === "EOM" || d.day !== null, {
        message: "Con cobro en un día fijo hay que decir el día",
        path: ["day"],
      })
      .optional(),
    confirm: z.boolean().default(false),
  })
  .refine((r) => r.name !== undefined || r.conceptPattern !== undefined || r.due !== undefined, {
    message: "Hay que cambiar algo: el nombre, el concepto o el día de cobro",
  });
export type EditLoanRequest = z.infer<typeof EditLoanRequest>;

const LoanDates = z.object({
  nextOn: z.iso.date().nullable(),
  endsOn: z.iso.date().nullable(),
});

/** Cómo quedan la próxima cuota y la última, y cuántos cargos ya importados pasan a ser cuotas. */
export const EditLoanResult = z.object({
  before: LoanDates,
  after: LoanDates,
  matchedPayments: z.int().min(0),
  applied: z.boolean(),
});
export type EditLoanResult = z.infer<typeof EditLoanResult>;

/** Ajuste del saldo pendiente (H1): sin `confirm`, solo la diferencia. */
export const BalanceSetRequest = z.object({
  on: z.iso.date(),
  pendingCents: Cents.min(0),
  confirm: z.boolean().default(false),
});
export type BalanceSetRequest = z.infer<typeof BalanceSetRequest>;

/**
 * Cómo se resuelve un aviso de préstamo de la cola (H8): `PAYMENT` (es su cuota), `PREPAYMENT`
 * (amortización: todo a capital; con `mode`), `INTEREST` (son intereses), `NOT_LOAN` (no es del
 * préstamo), `ACCEPT` y `REJECT` (pasar a cuota un cargo con categoría puesta a mano, o dejarlo)
 * y `ACK` (entendido, una cuota que no llegó).
 */
export const ResolveLoanItem = z
  .object({
    resolution: z.enum([
      "PAYMENT",
      "PREPAYMENT",
      "INTEREST",
      "NOT_LOAN",
      "ACCEPT",
      "REJECT",
      "ACK",
    ]),
    mode: z.enum(["REDUCE_PAYMENT", "REDUCE_TERM"]).optional(),
  })
  .refine((r) => r.resolution !== "PREPAYMENT" || r.mode !== undefined, {
    message: "Una amortización necesita decir si baja la cuota o acorta el plazo",
    path: ["mode"],
  });
export type ResolveLoanItem = z.infer<typeof ResolveLoanItem>;

// ---------------------------------------------------------------------------
// Valores a mano y reglas de transferencia (P4)
// ---------------------------------------------------------------------------

/**
 * Qué se valora a mano: la vivienda (`home`) o una cuenta cuyo saldo es una valoración, como los
 * PIAS (`account:bbva-pias`).
 */
export const ValuationTarget = z.union([
  z.literal("home"),
  z.string().regex(/^account:[a-z0-9-]+$/),
]);
export type ValuationTarget = z.infer<typeof ValuationTarget>;

/** Un valor que escribe el usuario, con su fecha. Cambiarlo no es ingreso ni gasto: no crea asientos. */
export const Valuation = z.object({
  target: ValuationTarget,
  valueCents: Cents.min(0),
  asOf: z.iso.date(),
});
export type Valuation = z.infer<typeof Valuation>;

/** De dónde sale un valor: puesto a mano o estimado con el índice del INE (encargo 021). */
export const ValuationSource = z.enum(["MANUAL", "ESTIMATED"]);
export type ValuationSource = z.infer<typeof ValuationSource>;

/** Un trimestre del INE: «2025T4». */
export const Quarter = z.string().regex(/^\d{4}T[1-4]$/);
export type Quarter = z.infer<typeof Quarter>;

/** Un valor guardado, con su origen; los estimados llevan el trimestre del índice que usaron. */
export const ValuationEntry = Valuation.extend({
  source: ValuationSource.default("MANUAL"),
  quarter: Quarter.nullable().default(null),
});
export type ValuationEntry = z.infer<typeof ValuationEntry>;

/**
 * Lo que se sabe del valor de algo: el último valor (o, en una cuenta, ese valor más lo aportado
 * desde entonces; sin valor a mano, el saldo del libro con \`asOf: null\`), de cuándo es y si ya es
 * viejo (vivienda: más de 12 meses; cuenta: más de 35 días). \`null\` si no hay valor ni cuenta.
 */
export const ValuationInfo = z.object({
  target: ValuationTarget,
  valueCents: Cents.nullable(),
  asOf: z.iso.date().nullable(),
  stale: z.boolean(),
  history: z.array(ValuationEntry),
  /** Origen del último valor (`null` sin valor o en una cuenta sin valor a mano). */
  source: ValuationSource.nullable().default(null),
  /** El trimestre del índice si el último valor es estimado. */
  quarter: Quarter.nullable().default(null),
});
export type ValuationInfo = z.infer<typeof ValuationInfo>;

// ---------------------------------------------------------------------------
// Vivienda que se actualiza sola con el índice de precios de vivienda del INE (encargo 021)
// ---------------------------------------------------------------------------

/** Las comunidades autónomas (y Ceuta y Melilla) del índice de precios de vivienda del INE. */
export const HOME_REGIONS = [
  { id: "andalucia", name: "Andalucía" },
  { id: "aragon", name: "Aragón" },
  { id: "asturias", name: "Asturias" },
  { id: "baleares", name: "Illes Balears" },
  { id: "canarias", name: "Canarias" },
  { id: "cantabria", name: "Cantabria" },
  { id: "castilla-leon", name: "Castilla y León" },
  { id: "castilla-la-mancha", name: "Castilla-La Mancha" },
  { id: "cataluna", name: "Cataluña" },
  { id: "valenciana", name: "Comunitat Valenciana" },
  { id: "extremadura", name: "Extremadura" },
  { id: "galicia", name: "Galicia" },
  { id: "madrid", name: "Comunidad de Madrid" },
  { id: "murcia", name: "Región de Murcia" },
  { id: "navarra", name: "Navarra" },
  { id: "pais-vasco", name: "País Vasco" },
  { id: "rioja", name: "La Rioja" },
  { id: "ceuta", name: "Ceuta" },
  { id: "melilla", name: "Melilla" },
] as const;
export const HomeRegion = z.enum(
  HOME_REGIONS.map((r) => r.id) as [HomeRegionId, ...HomeRegionId[]],
);
type HomeRegionId = (typeof HOME_REGIONS)[number]["id"];
export type HomeRegion = z.infer<typeof HomeRegion>;

/**
 * `GET /api/home-estimate`: si la vivienda se actualiza sola. El punto de partida es siempre el
 * último valor puesto a mano; cada trimestre nuevo del INE apunta un valor estimado.
 */
export const HomeEstimate = z.object({
  enabled: z.boolean(),
  region: HomeRegion.nullable(),
  /** El último valor puesto a mano, que es el punto de partida (`null` si aún no hay ninguno). */
  base: z.object({ valueCents: Cents, asOf: z.iso.date() }).nullable(),
  /** El trimestre del último valor estimado, o `null` si aún no hay ninguno desde el punto de partida. */
  quarter: Quarter.nullable(),
  /** El trimestre del punto de partida aún no está publicado: hasta que salga, vale lo de partida. */
  waitingBaseQuarter: z.boolean(),
  /** La última consulta al INE: el día, si fue bien y, si no, por qué (en llano). */
  lastCheck: z
    .object({ date: z.iso.date(), ok: z.boolean(), error: z.string().nullable() })
    .nullable(),
});
export type HomeEstimate = z.infer<typeof HomeEstimate>;

/**
 * `PUT /api/home-estimate`: encender o apagar. Para encender hace falta la comunidad y un punto de
 * partida (el que se manda aquí, que se guarda como valor a mano, o el último que ya haya).
 */
export const PutHomeEstimate = z.strictObject({
  enabled: z.boolean(),
  region: HomeRegion.optional(),
  base: z.object({ valueCents: Cents.min(1), asOf: z.iso.date() }).optional(),
});
export type PutHomeEstimate = z.infer<typeof PutHomeEstimate>;

/** Una regla «concepto → cuenta»: lo que llega de BBVA con ese texto es una transferencia a esa cuenta. */
export const TransferRule = z.object({
  id: z.string().min(1),
  pattern: z.string().min(1),
  toAccountId: z.string().min(1),
  active: z.boolean(),
});
export type TransferRule = z.infer<typeof TransferRule>;

export const TransferRulesResponse = z.object({ rules: z.array(TransferRule) });
export type TransferRulesResponse = z.infer<typeof TransferRulesResponse>;

/** Activar o desactivar una regla y/o cambiar el texto que busca. */
export const PutTransferRule = z
  .object({ active: z.boolean().optional(), pattern: z.string().trim().min(1).optional() })
  .refine((r) => r.active !== undefined || r.pattern !== undefined, {
    message: "Hay que cambiar algo: activar o desactivar la regla, o su texto",
  });
export type PutTransferRule = z.infer<typeof PutTransferRule>;

// ---------------------------------------------------------------------------
// Patrimonio (P5; H13 y H14)
// ---------------------------------------------------------------------------

/** Una fila de «Tengo»: cuentas, fondo del 003, PIAS o vivienda; sin valor, `valueCents: null` (nunca 0 €). */
export const NetWorthItem = z.object({
  id: z.string().min(1),
  kind: z.enum(["ACCOUNTS", "FUND", "PIAS", "HOME"]),
  name: z.string(),
  valueCents: Cents.nullable(),
  /** Fecha del dato (precio, valor a mano); `null` si es el saldo del libro de hoy. */
  asOf: z.iso.date().nullable(),
  stale: z.boolean(),
  note: z.string().nullable(),
  /**
   * Solo en la vivienda (P9), todo opcional con valor por defecto: los préstamos vinculados, mi parte
   * de lo que queda por pagar de ellos, lo que ya es mío (valor − pendiente) y su porcentaje (0-100).
   * `ownedCents` y `ownedPct` son `null` si falta el valor o el saldo de alguna deuda vinculada.
   */
  loanIds: z.array(z.string()).default([]),
  linkedPendingCents: Cents.nullable().default(null),
  ownedCents: Cents.nullable().default(null),
  ownedPct: z.int().min(0).max(100).nullable().default(null),
  /** Qué falta para calcularlo: `VALUE` (sin valor), `PENDING` (una deuda sin saldo) o `LOAN` (sin deuda vinculada). */
  ownedMissing: z.enum(["VALUE", "PENDING", "LOAN"]).nullable().default(null),
  /** Solo en la vivienda: el trimestre del índice del INE si su valor es estimado (encargo 021). */
  estimatedQuarter: Quarter.nullable().default(null),
  /**
   * Solo en la vivienda (022): lo que vale entera y mi parte en %. `valueCents` es ya mi parte. Un
   * servidor de antes no los manda.
   */
  fullValueCents: Cents.nullable().optional(),
  sharePct: z.int().min(1).max(100).optional(),
  /** Solo en el fondo (022): lo puesto (y lo previsto) y lo ganado, que sumados son `valueCents`. */
  fund: z
    .object({
      contributedCents: Cents,
      plannedCents: Cents,
      gainCents: Cents.nullable(),
      gainBasisPoints: z.int().nullable(),
      price: z.object({ date: z.iso.date() }).nullable(),
    })
    .optional(),
});
export type NetWorthItem = z.infer<typeof NetWorthItem>;

/** Marcar o desmarcar un préstamo como la deuda de la vivienda (`POST /api/loans/:id/home`). */
export const SetSecuresHome = z.object({ securesHome: z.boolean() });
export type SetSecuresHome = z.infer<typeof SetSecuresHome>;

/**
 * `GET /api/net-worth`: neto = Tengo − Debo (mi parte de cada préstamo). Los préstamos sin saldo
 * puesto no entran en el neto y salen en `missingPending`; los pagados van aparte.
 */
export const NetWorthResponse = z.object({
  netCents: Cents,
  assetsCents: Cents,
  debtsCents: Cents,
  assets: z.array(NetWorthItem),
  loans: z.array(LoanSummary),
  paidOff: z.array(LoanSummary),
  missingPending: z.array(z.string()),
  /** El neto del último día del mes anterior, valorado a esa fecha; `null` sin historia o sin dato. */
  previousNetCents: Cents.nullable(),
  /** El día de ese cierre. Con fecha y sin importe: falta el precio o el valor de entonces (022). */
  previousNetDate: z.iso.date().nullable().optional(),
  dataAt: z.iso.datetime(),
});
export type NetWorthResponse = z.infer<typeof NetWorthResponse>;

/** El bloque del panel de Inicio: la tarjeta «Patrimonio neto». */
export const PanelNetWorth = z.object({
  netCents: Cents,
  assetsCents: Cents,
  debtsCents: Cents,
  previousNetCents: Cents.nullable(),
  previousNetDate: z.iso.date().nullable().optional(),
});
export type PanelNetWorth = z.infer<typeof PanelNetWorth>;

/** Una cuota del mes en «Préstamos»: lo que cuesta, lo que devuelve la otra persona y si ya se cobró. */
export const PanelLoanPayment = z.object({
  loanId: z.string().min(1),
  name: z.string(),
  paymentCents: Cents,
  /** La cuota menos lo que ya devolvió la otra persona este mes. */
  netCents: Cents,
  paidOn: z.iso.date().nullable(),
  compensationName: z.string().nullable().default(null),
  compensationPending: z.boolean(),
  /** Lo que se espera que devuelva la otra persona (su parte de la cuota) mientras falta; si no, `null`. */
  compensationExpectedCents: Cents.nullable().default(null),
  /** De la cuota: lo que baja la deuda (capital) y lo que cuesta (intereses), con los del cuadro. */
  capitalCents: Cents.nullable().default(null),
  interestCents: Cents.nullable().default(null),
});
export type PanelLoanPayment = z.infer<typeof PanelLoanPayment>;
