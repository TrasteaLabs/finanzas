/**
 * Contratos de la API HTTP (fase 2, tabla de 2c). La API valida con estos esquemas el cuerpo de
 * cada petición y su respuesta, y la web valida las respuestas que recibe (regla 14).
 *
 * Convenciones:
 * - Todo `/api/*` exige `Authorization: Bearer <token>`.
 * - Los errores son `ApiError`: `{ error: "<frase en español>" }`.
 * - Importes en céntimos enteros. En el dashboard el gasto va en positivo (−suma de importes).
 * - Las consultas (`?a=b`) llegan como texto: los números se convierten con `z.coerce`.
 *
 * Se importa como `@finanzas/schema/api` (no desde el índice, para no crear un ciclo).
 */
import { z } from "zod";
import {
  Account,
  AccountTemplateId,
  Category,
  CategoryKind,
  CategorySource,
  Cents,
  EntryStatus,
  EntryType,
  FundPosition,
  HexColor,
  ImportBatch,
  NotificationRejectReason,
  PanelAlerts,
  PanelBills,
  PanelLoanPayment,
  PanelNetWorth,
  RecorderNotification,
  Rule,
  SetupState,
  Split,
  StagingSource,
  StartSettings,
} from "./index";
import { FigurePart, Period, PlanResponse } from "./plan";

const Id = z.string().min(1);
const Count = z.int().min(0);

/** Mes `YYYY-MM`. */
export const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes en formato YYYY-MM");

// ---------------------------------------------------------------------------
// Generales
// ---------------------------------------------------------------------------

export const ApiError = z.object({ error: z.string().min(1) });
export type ApiError = z.infer<typeof ApiError>;

/** `GET /health` (sin token). */
export const HealthResponse = z.object({ ok: z.literal(true), schemaVersion: z.int().min(1) });
export type HealthResponse = z.infer<typeof HealthResponse>;

/** Respuesta de las operaciones que no devuelven nada más. */
export const OkResponse = z.object({ ok: z.literal(true) });
export type OkResponse = z.infer<typeof OkResponse>;

/**
 * Con qué se deshace lo que se acaba de hacer (`POST /api/undo/:id`, encargo 023). Vale mientras
 * dura el aviso: el servidor solo recuerda lo último.
 */
const UndoId = z.string().min(1);

/** `DELETE /api/bills/:id`: el recibo quitado, y cómo volver a ponerlo como estaba. */
export const RemoveBillResponse = OkResponse.extend({ undo: UndoId.optional() });
export type RemoveBillResponse = z.infer<typeof RemoveBillResponse>;

// ---------------------------------------------------------------------------
// Cuentas: GET /api/accounts
// ---------------------------------------------------------------------------

/** Saldo previsto de una cuenta: el contable menos las aportaciones previstas (encargo 003). */
export const AccountProjection = z.object({ cents: Cents, plannedCount: z.int().min(0) });
export type AccountProjection = z.infer<typeof AccountProjection>;

/**
 * Una cuenta propia. `imported: false` = está en el manifiesto pero aún no se ha importado
 * nada: su saldo es el de apertura y no tiene último movimiento.
 */
export const AccountSummary = z.object({
  id: Id,
  name: z.string().min(1),
  type: Account.shape.type.extract(["ASSET", "LIABILITY"]),
  institution: z.string().min(1).optional(),
  iban: Account.shape.iban,
  imported: z.boolean(),
  /** Saldo con lo asentado (`POSTED` y `RECONCILED`, regla 10). */
  balanceCents: Cents,
  openingBalanceCents: Cents,
  openingDate: z.iso.date(),
  /** Fecha efectiva (regla 9) del último movimiento asentado, o `null` si no hay. */
  lastMovementDate: z.iso.date().nullable(),
  /** El fondo a su último precio (encargo 003, P4); `null` o ausente en las demás cuentas. */
  marketValueCents: Cents.nullable().optional(),
  /** La cuenta de efectivo con las aportaciones previstas restadas; ausente si no hay ninguna. */
  projection: AccountProjection.nullable().optional(),
  /** Lo que cuenta en el saldo total (023): la misma cifra que su ficha de Inicio y Patrimonio. */
  inTotalCents: Cents.optional(),
  /**
   * Cuenta dada de alta desde la app (encargo 018), no desde el manifiesto. `pending`: espera al
   * primer extracto para saber su saldo de inicio. `editable`: aún se puede cambiar su inicio.
   */
  setup: z
    .object({
      template: AccountTemplateId,
      openingKind: z.enum(["CUTOFF", "FROM_EXTRACT"]),
      pending: z.boolean(),
      editable: z.boolean(),
      /** Los últimos dígitos de la cuenta, si se escribieron en vez del IBAN (019). */
      digits: z.string().optional(),
      /**
       * Empezando de cero, su saldo es de otra fecha que la de corte de ahora: se cambió la fecha a
       * mitad del arranque y hay que confirmar o corregir el saldo (019).
       */
      staleCutoff: z.boolean().optional(),
    })
    .optional(),
});
export type AccountSummary = z.infer<typeof AccountSummary>;

/** Las reglas limitadas a una cuenta que ya no existe (019), por esa cuenta. */
export const OrphanRulesResponse = z.object({
  orphans: z.array(z.object({ accountId: Id, count: z.int().min(1) })),
});
export type OrphanRulesResponse = z.infer<typeof OrphanRulesResponse>;

/** `POST /api/rules/orphans/move`: a otra cuenta, o a todas (`to: null`). */
export const MoveOrphanRules = z.object({ from: Id, to: Id.nullable() });
export type MoveOrphanRules = z.input<typeof MoveOrphanRules>;
export const MoveOrphanRulesResponse = z.object({
  moved: z.int().min(0),
  /** Movimientos sin categoría que las reglas pasadas han categorizado. */
  applied: z.int().min(0),
});

/** Una cuenta archivada (019): ya no sale ni cuenta, pero se puede recuperar desde Ajustes. */
export const ArchivedAccount = z.object({ id: Id, name: z.string().min(1) });
export type ArchivedAccount = z.infer<typeof ArchivedAccount>;

/**
 * Cuentas que Patrimonio cuenta en «Inversiones» y no en «Cuentas» (013): el fondo de MyInvestor y
 * los PIAS. Son `FUND.accountId` y `PIAS_ACCOUNT_ID` de la api (un test de la api lo comprueba).
 */
export const INVESTMENT_ACCOUNT_IDS: readonly string[] = ["myinvestor-fondo", "bbva-pias"];

export const AccountsResponse = z.object({ accounts: z.array(AccountSummary) });
export type AccountsResponse = z.infer<typeof AccountsResponse>;

/** `PUT /api/accounts/order` (encargo 020): el orden entero de las cuentas que se ven. */
export const AccountOrderRequest = z.strictObject({
  ids: z
    .array(Id)
    .min(1)
    .refine((ids) => new Set(ids).size === ids.length, "Una cuenta repetida en el orden."),
});
export type AccountOrderRequest = z.infer<typeof AccountOrderRequest>;

/** `GET /api/setup` (encargo 018): en qué punto está el arranque y las cuentas que hay. */
export const SetupResponse = z.object({
  state: SetupState,
  start: StartSettings.nullable(),
  accounts: z.array(AccountSummary),
  /** Las archivadas (019); ausente en un servidor anterior. */
  archived: z.array(ArchivedAccount).optional(),
});
export type SetupResponse = z.infer<typeof SetupResponse>;

// ---------------------------------------------------------------------------
// Movimientos: GET /api/entries, GET/PATCH /api/entries/:id
// ---------------------------------------------------------------------------

/** Filtros de `GET /api/entries`. `from`/`to` por fecha efectiva (regla 9), ambos incluidos. */
export const EntriesQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  accountId: Id.optional(),
  /** Una categoría, o `none` para los que no tienen. */
  categoryId: Id.optional(),
  /** Texto a buscar en la descripción, sin distinguir mayúsculas ni acentos. */
  q: z.string().min(1).optional(),
  status: EntryStatus.optional(),
  /** Encargo 020: `1` para ver solo los que están fuera del análisis. */
  excluded: z.literal("1").optional(),
  /** Encargo 023: solo lo que cuenta como gasto o como ingreso (sin traspasos ni lo excluido). */
  flow: z.enum(["EXPENSE", "INCOME"]).optional(),
  /** Cursor opaco de la página anterior (`nextCursor`). */
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().pipe(z.int().min(1).max(500)).optional(),
});
export type EntriesQuery = z.infer<typeof EntriesQuery>;

/** Filtros de `GET /api/entries.csv` (encargo 010, P4): los de `EntriesQuery`, sin paginar. */
export const EntriesCsvQuery = EntriesQuery.omit({ cursor: true, limit: true });
export type EntriesCsvQuery = z.infer<typeof EntriesCsvQuery>;

/** De dónde sale un asiento: de un extracto o de una notificación del móvil (fase 3). */
export const EntryOrigin = z.enum(["FILE", "NOTIFICATION"]);
export type EntryOrigin = z.infer<typeof EntryOrigin>;

/**
 * Un movimiento visto desde su cuenta propia: el apunte de la posición 0 (el banco) y su
 * contrapartida principal.
 */
export const EntrySummary = z.object({
  id: Id,
  type: EntryType,
  status: EntryStatus,
  occurredAt: z.iso.datetime(),
  settledDate: z.iso.date().optional(),
  /** `settledDate` si existe; si no, el día de `occurredAt` (regla 9). */
  effectiveDate: z.iso.date(),
  description: z.string(),
  accountId: Id,
  amountCents: Cents,
  counterpartAccountId: Id,
  categoryId: Id.nullable(),
  categorySource: CategorySource.nullable(),
  ruleId: Id.nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  explanation: z.string().optional(),
  /**
   * `NOTIFICATION` = borrador que aún no ha llegado en el extracto: no cuenta en el saldo y no se
   * puede confirmar a mano (solo fundirse con el banco o ignorarse). Un asiento fundido es `FILE`.
   */
  origin: EntryOrigin.optional(),
  /**
   * `true` si el asiento lo creó la app por una regla (la otra pata de una transferencia
   * «inversión» de BBVA, encargo 003) y todavía no lo ha confirmado un extracto.
   */
  inferred: z.boolean().optional(),
  /**
   * Encargo 014: céntimos enganchados como devolución. En un gasto, lo que le han devuelto (cuenta
   * `amountCents + reimbursedCents`); en un ingreso, lo que tiene enganchado a gastos (no cuenta
   * como ingreso). Sin enganches, no viene.
   */
  reimbursedCents: z.int().positive().optional(),
  /**
   * Encargo 020: un ingreso atado como devolución lleva la categoría de su gasto (la del primero
   * al que se ató) y la sigue si cambia; aquí viene el id de ese gasto. Al desatarlo vuelve a la
   * suya. Sin atar, o si el gasto no tiene categoría, no viene.
   */
  categoryFromEntryId: Id.optional(),
  /**
   * Encargo 020: fuera del análisis. No cuenta en ingresos ni gastos (ni en la cola ni en los
   * avisos), sí en los saldos. Solo viene si lo está.
   */
  excludedFromAnalysis: z.literal(true).optional(),
  /** Encargo 023: está en un traspaso propuesto sin decidir; no cuenta. Solo viene si lo está. */
  transferProposed: z.literal(true).optional(),
});
export type EntrySummary = z.infer<typeof EntrySummary>;

/**
 * El total de una lista filtrada (encargo 023): cuántos movimientos son y lo que suman de gasto y
 * de ingreso, con las mismas reglas que el gasto del mes.
 */
export const EntryTotals = z.object({
  count: z.int().nonnegative(),
  expenseCents: Cents,
  incomeCents: Cents,
});
export type EntryTotals = z.infer<typeof EntryTotals>;

export const EntriesResponse = z.object({
  entries: z.array(EntrySummary),
  /** `null` si no hay más páginas. */
  nextCursor: z.string().min(1).nullable(),
  /** Encargo 023: solo en la primera página de una lista con filtros. */
  totals: EntryTotals.optional(),
});
export type EntriesResponse = z.infer<typeof EntriesResponse>;

/** Texto original de un evento de la bandeja de entrada del que sale el asiento. */
export const EntrySourceEvent = z.object({
  id: Id,
  source: StagingSource,
  rawText: z.string(),
  capturedAt: z.iso.datetime(),
  bookingDate: z.iso.date().optional(),
  valueDate: z.iso.date().optional(),
  importBatchId: Id.optional(),
});
export type EntrySourceEvent = z.infer<typeof EntrySourceEvent>;

/** `GET /api/entries/:id`. */
/** Un enganche de devolución visto desde uno de sus dos asientos: el otro asiento y los céntimos. */
/** Lo justo de otro movimiento para nombrarlo en la hoja. */
export const LinkedEntry = z.object({
  id: Id,
  description: z.string(),
  effectiveDate: z.iso.date(),
  amountCents: Cents,
  /** Su cuenta propia (020; en las devoluciones antiguas puede no venir). */
  accountId: Id.optional(),
});
export type LinkedEntry = z.infer<typeof LinkedEntry>;

export const ReimbursementLink = z.object({
  id: Id,
  cents: z.int().positive(),
  /** El otro asiento: el gasto si se mira desde el ingreso, y al revés. */
  other: LinkedEntry,
});
export type ReimbursementLink = z.infer<typeof ReimbursementLink>;

export const EntryDetail = EntrySummary.extend({
  splits: z.array(Split).min(2),
  sourceEvents: z.array(EntrySourceEvent),
  /** Devoluciones enganchadas (encargo 014). */
  reimbursements: z.array(ReimbursementLink),
  /**
   * Encargo 020: está en un traspaso propuesto aún sin decidir, con esta otra pata. La hoja deja
   * confirmarlo o rechazarlo ahí mismo (`/api/review/transfers/:id/confirm|reject`).
   */
  pendingTransfer: z.object({ id: Id, other: LinkedEntry }).optional(),
  /** Encargo 020: es un traspaso con su pareja en el libro (marcado a mano o confirmado). */
  transferPair: z.object({ other: LinkedEntry }).optional(),
});
export type EntryDetail = z.infer<typeof EntryDetail>;

/** `POST /api/entries/:id/transfer` (020): sin cuerpo, o con la otra pata del traspaso. */
export const MarkTransferRequest = z.strictObject({ otherEntryId: Id.optional() });
export type MarkTransferRequest = z.infer<typeof MarkTransferRequest>;

/** `GET /api/entries/:id/transfer-candidates` (020): las otras patas posibles. */
export const TransferCandidatesResponse = z.object({ candidates: z.array(EntrySummary) });
export type TransferCandidatesResponse = z.infer<typeof TransferCandidatesResponse>;

/**
 * `POST /api/reimbursements` (encargo 014): engancha un ingreso a un gasto como devolución de su
 * parte. Sin `cents`, lo que quepa: lo que le queda al ingreso, sin pasar de lo que le queda al gasto.
 */
export const CreateReimbursementRequest = z.strictObject({
  incomeEntryId: Id,
  expenseEntryId: Id,
  cents: z.int().positive().optional(),
});
export type CreateReimbursementRequest = z.infer<typeof CreateReimbursementRequest>;

export const ReimbursementResponse = z.object({
  id: Id,
  incomeEntryId: Id,
  expenseEntryId: Id,
  cents: z.int().positive(),
});
export type ReimbursementResponse = z.infer<typeof ReimbursementResponse>;

/** Un gasto que podría ser el de una devolución, con la parte que representa si la hay. */
export const ReimbursementCandidate = z.object({
  entry: EntrySummary,
  share: z.enum(["HALF", "THIRD", "QUARTER"]).nullable(),
  /** Lo que le queda por devolver (positivo). */
  remainingCents: z.int().positive(),
});
export type ReimbursementCandidate = z.infer<typeof ReimbursementCandidate>;

/** `GET /api/entries/:id/reimbursement-candidates`: para un ingreso, sus gastos candidatos. */
export const ReimbursementCandidatesResponse = z.object({
  /** Lo que le queda al ingreso por enganchar. */
  remainingCents: z.int().min(0),
  candidates: z.array(ReimbursementCandidate),
});
export type ReimbursementCandidatesResponse = z.infer<typeof ReimbursementCandidatesResponse>;

/** `PATCH /api/entries/:id`: cambiar la categoría es una corrección (regla 4). */
export const CorrectEntryRequest = z.strictObject({
  categoryId: Id,
  /** `false`: «solo este» (encargo 014), sin crear ni tocar la regla del comercio. */
  createRule: z.boolean().default(true),
  /**
   * «Todos los de este comercio» (014): además de la regla, cambia los demás movimientos del
   * comercio que no se pusieron a mano (también los que ya tenían categoría). Va con `createRule`.
   */
  allOfMerchant: z.boolean().default(false),
});
export type CorrectEntryRequest = z.infer<typeof CorrectEntryRequest>;
/** Encargo 020: sacar un movimiento del análisis (`true`) o volver a meterlo (`false`). */
export const ExcludeEntryRequest = z.strictObject({ excludedFromAnalysis: z.boolean() });
/** `PATCH /api/entries/:id`: o la categoría, o fuera del análisis. */
export const PatchEntryRequest = z.union([CorrectEntryRequest, ExcludeEntryRequest]);
export type PatchEntryRequest = z.infer<typeof PatchEntryRequest>;

/** `GET /api/entries/:id/merchant` (014): qué tocaría «todos los de este comercio». */
export const MerchantImpact = z.object({
  /** El comercio legible; `null` si la descripción no deja ninguno (solo cabe «solo este»). */
  merchant: z.string().nullable(),
  /** Los demás movimientos del comercio que cambiarían. */
  others: Count,
  /** Los del comercio puestos a mano, que no se tocan. */
  manual: Count,
  /** La regla del comercio si ya existe. */
  ruleId: Id.nullable(),
});
export type MerchantImpact = z.infer<typeof MerchantImpact>;

/** `GET /api/rules/:id/impact` (014): la regla y cuántos movimientos categorizó. */
export const RuleImpact = z.object({ rule: Rule, entries: Count });
export type RuleImpact = z.infer<typeof RuleImpact>;

/** `POST /api/rules/:id/recategorize` (014): la regla y sus movimientos pasan a otra categoría. */
export const RecategorizeRuleRequest = z.strictObject({ categoryId: Id });
export type RecategorizeRuleRequest = z.infer<typeof RecategorizeRuleRequest>;
export const RecategorizeRuleResponse = z.object({ rule: Rule, changed: Count });
export type RecategorizeRuleResponse = z.infer<typeof RecategorizeRuleResponse>;

/**
 * Resultado de una corrección (`PATCH /api/entries/:id` y `POST /api/review/:entryId/correct`).
 * `rule` es `null` si la descripción no deja comercio con el que crear una regla.
 */
export const CorrectionResponse = z.object({
  entry: EntrySummary,
  rule: Rule.nullable(),
  /** `true` si la regla es nueva; `false` si se actualizó una existente con el mismo `match`. */
  ruleCreated: z.boolean(),
  /** Otros movimientos sin categoría a los que se aplicó la regla. */
  appliedCount: Count,
  /** Con qué se deshace, si se hizo desde «Por decidir» (023). */
  undo: UndoId.optional(),
});
export type CorrectionResponse = z.infer<typeof CorrectionResponse>;

// ---------------------------------------------------------------------------
// Categorías: GET/POST/PATCH/DELETE /api/categories
// ---------------------------------------------------------------------------

/** Lista plana; el árbol se arma con `parentId`. */
export const CategoriesResponse = z.object({ categories: z.array(Category) });
export type CategoriesResponse = z.infer<typeof CategoriesResponse>;

export const CreateCategoryRequest = z.strictObject({
  name: z.string().trim().min(1),
  kind: CategoryKind,
  parentId: Id.optional(),
  color: HexColor,
});
export type CreateCategoryRequest = z.infer<typeof CreateCategoryRequest>;

/** `parentId: null` la saca de su madre. `archived: true` la archiva (no se borra). */
export const UpdateCategoryRequest = z
  .strictObject({
    name: z.string().trim().min(1),
    parentId: Id.nullable(),
    color: HexColor,
    archived: z.boolean(),
  })
  .partial()
  .refine((u) => Object.keys(u).length > 0, { message: "No hay nada que cambiar" });
export type UpdateCategoryRequest = z.infer<typeof UpdateCategoryRequest>;

export const CategoryResponse = z.object({ category: Category });
export type CategoryResponse = z.infer<typeof CategoryResponse>;

/** `POST /api/categories/:id/merge`: todo lo de esta categoría pasa a `into` y esta se borra. */
export const MergeCategoryRequest = z.strictObject({ into: Id });
export type MergeCategoryRequest = z.infer<typeof MergeCategoryRequest>;

/** Lo que movió la fusión, por tipo de cosa. */
export const MergeCategoryResponse = z.object({
  into: Category,
  entries: Count,
  rules: Count,
  ruleProposals: Count,
  categoryProposals: Count,
  stagingEvents: Count,
  bills: Count,
  children: Count,
});
export type MergeCategoryResponse = z.infer<typeof MergeCategoryResponse>;

// ---------------------------------------------------------------------------
// Reglas: GET/POST/PATCH/DELETE /api/rules, POST /api/rules/:id/apply
// ---------------------------------------------------------------------------

export const RulesResponse = z.object({ rules: z.array(Rule) });
export type RulesResponse = z.infer<typeof RulesResponse>;

/** En la fase 2 las reglas solo ponen categoría (decisión 6). */
const CategoryAction = z.strictObject({ categoryId: Id });

export const CreateRuleRequest = z.strictObject({
  priority: z.int().min(0).optional(),
  match: Rule.shape.match,
  action: CategoryAction,
  enabled: z.boolean().optional(),
});
export type CreateRuleRequest = z.infer<typeof CreateRuleRequest>;

export const UpdateRuleRequest = z
  .strictObject({
    priority: z.int().min(0),
    match: Rule.shape.match,
    action: CategoryAction,
    enabled: z.boolean(),
  })
  .partial()
  .refine((u) => Object.keys(u).length > 0, { message: "No hay nada que cambiar" });
export type UpdateRuleRequest = z.infer<typeof UpdateRuleRequest>;

export const RuleResponse = z.object({ rule: Rule });
export type RuleResponse = z.infer<typeof RuleResponse>;

/** `POST /api/rules/:id/apply`: cuántos movimientos sin categoría ha categorizado. */
export const ApplyRuleResponse = z.object({ applied: Count });
export type ApplyRuleResponse = z.infer<typeof ApplyRuleResponse>;

// ---------------------------------------------------------------------------
// Cola de revisión: GET /api/review y acciones
// ---------------------------------------------------------------------------

/** Quién propuso la categoría de un grupo de la cola: la IA (encargo 001) o Claude por el MCP. */
export const ProposalSource = z.enum(["AI", "MCP"]);
export type ProposalSource = z.infer<typeof ProposalSource>;

/**
 * Propuesta pendiente para un grupo sin categoría (encargo 001, H1 y H2): la categoría (o `null` si
 * no cuadra ninguna), la confianza, la explicación en lenguaje llano y lo que buscó en internet.
 */
export const CategoryProposal = z.object({
  id: Id,
  categoryId: Id.nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  explanation: z.string(),
  searches: z.array(z.string()),
  source: ProposalSource,
});
export type CategoryProposal = z.infer<typeof CategoryProposal>;

/** Movimientos sin categoría del mismo comercio normalizado. */
export const UncategorizedGroup = z.object({
  /** Comercio normalizado (`normalizeMerchant`); vacío si la descripción no deja nada. */
  merchant: z.string(),
  count: z.int().min(1),
  totalCents: Cents,
  entries: z.array(EntrySummary).min(1),
  /** La propuesta pendiente más reciente de alguno de sus movimientos. */
  proposal: CategoryProposal.optional(),
  /** Bizum, transferencia o traspaso de una persona (encargo 014): va a su zona, sin la IA. */
  person: z.boolean().default(false),
});
export type UncategorizedGroup = z.infer<typeof UncategorizedGroup>;

export const TransferStatus = z.enum(["PROPOSED", "CONFIRMED", "REJECTED"]);
export type TransferStatus = z.infer<typeof TransferStatus>;

/** Par de asientos que parecen una transferencia entre cuentas propias (regla 11). */
export const TransferProposal = z.object({
  id: Id,
  status: TransferStatus,
  /** Importe transferido, positivo. */
  amountCents: Cents.positive(),
  businessDaysApart: z.int().min(0),
  outgoing: EntrySummary,
  incoming: EntrySummary,
  createdAt: z.iso.datetime(),
  decidedAt: z.iso.datetime().nullable(),
});
export type TransferProposal = z.infer<typeof TransferProposal>;

/**
 * Filtro de `GET /api/review`. `month` (por fecha efectiva, regla 9) deja los movimientos de ese
 * mes; una transferencia propuesta entra si alguna de sus patas cae en él. Sin `month`, toda la cola.
 */
export const ReviewQuery = z.object({ month: Month.optional() });
export type ReviewQuery = z.infer<typeof ReviewQuery>;

/** Decisiones de la cola en `month` (023): lo que se ve al elegirlo, no cuántos movimientos son. */
export const ReviewMonth = z.object({ month: Month, count: z.int().min(1) });
export type ReviewMonth = z.infer<typeof ReviewMonth>;

export const MatchStatus = z.enum(["PROPOSED", "CONFIRMED", "REJECTED"]);
export type MatchStatus = z.infer<typeof MatchStatus>;

/**
 * Posible pareja borrador (notificación) ↔ movimiento del extracto que no se ha fundido sola
 * (decisión REVIEW del motor contable): «¿es el mismo pago?».
 */
export const ReviewMatch = z.object({
  id: Id,
  status: MatchStatus,
  /** El borrador, con `origin: NOTIFICATION`. */
  draft: EntrySummary,
  /** El movimiento del extracto. */
  bank: EntrySummary,
  /** Días entre el pago (día UTC de `occurredAt` del borrador) y la fecha efectiva del banco. */
  daysApart: z.int(),
  /** Parecido de comercio, de 0 a 1. */
  similarity: z.number().min(0).max(1),
  explanation: z.string().min(1),
  createdAt: z.iso.datetime(),
});
export type ReviewMatch = z.infer<typeof ReviewMatch>;

/** Por qué una notificación espera en la cola sin asiento. */
export const WaitingNotificationReason = z.enum(["UNKNOWN_FORMAT", "NO_ACCOUNT"]);
export type WaitingNotificationReason = z.infer<typeof WaitingNotificationReason>;

/** Notificación que no se ha podido convertir en borrador (regla 3: con el texto exacto). */
export const ReviewNotification = z.object({
  eventId: Id,
  reason: WaitingNotificationReason,
  /** App de Android que la publicó. */
  packageName: z.string().min(1),
  /** Cuándo la publicó Android (UTC). */
  postedAt: z.iso.datetime(),
  rawText: z.string(),
  card: z
    .object({ last4: z.string().regex(/^\d{4}$/), alias: z.string().min(1).optional() })
    .optional(),
  explanation: z.string().min(1),
});
export type ReviewNotification = z.infer<typeof ReviewNotification>;

/**
 * `GET /api/review`. Grupos de mayor a menor (nº de movimientos). `months` describe siempre toda la
 * cola, con o sin filtro, del mes más reciente al más antiguo, en decisiones: un comercio con
 * movimientos en dos meses sale en los dos, así que su suma puede pasar de `total` (una pareja
 * cuenta en el mes del movimiento del banco; una notificación, en el de su fecha).
 * `matches` y `notifications` llegan en la fase 3 con `default([])`, para que la web de la fase 2
 * siga validando.
 */
/**
 * Aviso del fondo de MyInvestor en la cola (encargo 003). `RECLASSIFY`: una compra del fondo con
 * categoría puesta a mano; `entry` es la compra. `MISSED_BUY` (P3): una aportación prevista que no
 * está en el extracto; `entry` es `null`. Vive aquí y no en `fund.ts` porque usa `EntrySummary`
 * (`api.ts` importa el índice, que exporta `fund.ts`: de otro modo habría un ciclo).
 */
export const ReviewFundKind = z.enum(["RECLASSIFY", "MISSED_BUY"]);
export type ReviewFundKind = z.infer<typeof ReviewFundKind>;

export const ReviewFundItem = z.object({
  id: Id,
  kind: ReviewFundKind,
  entry: EntrySummary.nullable(),
  dueDate: z.iso.date().nullable(),
  amountCents: Cents,
  explanation: z.string().min(1),
});
export type ReviewFundItem = z.infer<typeof ReviewFundItem>;

/**
 * Aviso de un préstamo en la cola (encargo 006, P3). `UNMATCHED`: un cargo del préstamo que no
 * cuadra con ninguna cuota; `MISSED`: una cuota que no ha llegado; `RECLASSIFY`: un cargo con
 * categoría puesta a mano. `entry` es el cargo (`null` en `MISSED`). Vive aquí, como
 * `ReviewFundItem`, porque usa `EntrySummary`.
 */
export const ReviewLoanKind = z.enum(["UNMATCHED", "MISSED", "RECLASSIFY"]);
export type ReviewLoanKind = z.infer<typeof ReviewLoanKind>;

export const ReviewLoanItem = z.object({
  id: Id,
  loanId: Id,
  loanName: z.string(),
  kind: ReviewLoanKind,
  entry: EntrySummary.nullable(),
  dueOn: z.iso.date().nullable(),
  expectedCents: Cents.nullable(),
  explanation: z.string().min(1),
});
export type ReviewLoanItem = z.infer<typeof ReviewLoanItem>;

export const ReviewResponse = z.object({
  uncategorized: z.array(UncategorizedGroup),
  pending: z.array(EntrySummary),
  transfers: z.array(TransferProposal),
  matches: z.array(ReviewMatch).default([]),
  notifications: z.array(ReviewNotification).default([]),
  /** Avisos del fondo (encargo 003); `default([])` para que la app instalada siga validando. */
  fund: z.array(ReviewFundItem).default([]),
  /** Avisos de préstamos (encargo 006); `default([])` para que la app instalada siga validando. */
  loans: z.array(ReviewLoanItem).default([]),
  months: z.array(ReviewMonth),
  /** Se llegó al tope de gasto de la IA este mes (H5): lo nuevo se queda en la cola hasta el siguiente. */
  aiBudgetReached: z.boolean().default(false),
  /** Comercios que esperan a la IA (encargo 014): sin propuesta todavía, por tope o en marcha. */
  aiWaiting: z.int().min(0).default(0),
  /**
   * Cosas que decidir (encargo 014), lo que cuenta la insignia: cada grupo de comercio una vez,
   * cada transferencia una vez, y cada pendiente, pareja, notificación, aviso y propuesta del
   * asistente. Del mes pedido.
   */
  decisions: z.int().min(0).default(0),
  /** Las decisiones de toda la cola, con o sin `month` (023): el número del menú. */
  total: z.int().min(0).optional(),
  /** Propuestas del asistente sin responder (023); el móvil las enseña para resolverlas en el PC. */
  assistant: z.int().min(0).optional(),
});
export type ReviewResponse = z.infer<typeof ReviewResponse>;

/**
 * `POST /api/review/accept-batch` (encargo 014): la pantalla de limpieza acepta un grupo entero.
 * Cada elemento es un comercio (uno de sus movimientos) con la categoría elegida: se corrige como
 * hoy (crea o actualiza su regla y la aplica a los del mismo comercio). Todo o nada.
 */
export const AcceptBatchRequest = z.strictObject({
  items: z
    .array(z.strictObject({ entryId: Id, categoryId: Id }))
    .min(1)
    .max(500),
});
export type AcceptBatchRequest = z.infer<typeof AcceptBatchRequest>;

export const AcceptBatchResponse = z.object({
  /** Comercios aceptados y movimientos que quedaron con categoría. */
  merchants: z.int().min(0),
  entries: z.int().min(0),
  rulesCreated: z.int().min(0),
  rulesUpdated: z.int().min(0),
  /** Con qué se deshace el grupo entero (023). */
  undo: UndoId.optional(),
});
export type AcceptBatchResponse = z.infer<typeof AcceptBatchResponse>;

/** `POST /api/review/transfers/confirm-exact` (encargo 014): los pares que casan exactos. */
export const ConfirmExactTransfersResponse = z.object({ confirmed: z.int().min(0) });
export type ConfirmExactTransfersResponse = z.infer<typeof ConfirmExactTransfersResponse>;

/**
 * `POST /api/review/reclassify` (encargo 014): las propuestas viejas de la IA de lo que sigue sin
 * categoría se dan por caducadas y la IA vuelve a proponer, dentro del tope del mes.
 */
export const ReclassifyResponse = z.object({
  /** Propuestas caducadas y comercios que se mandarán. */
  superseded: z.int().min(0),
  merchants: z.int().min(0),
});
export type ReclassifyResponse = z.infer<typeof ReclassifyResponse>;

/**
 * `POST /api/review/:entryId/confirm` (un asiento con `origin: NOTIFICATION` da 409), y
 * `POST /api/review/matches/:id/confirm` (`entry` = el asiento del banco ya fundido, `RECONCILED`)
 * y `/reject` (`entry` = el borrador, otra vez `DRAFT`).
 */
export const ReviewEntryResponse = z.object({ entry: EntrySummary });
export type ReviewEntryResponse = z.infer<typeof ReviewEntryResponse>;

/** `POST /api/review/:entryId/correct` (responde `CorrectionResponse`). */
export const CorrectRequest = z.strictObject({
  categoryId: Id,
  applyToGroup: z.boolean().default(true),
  /** `false`: sin regla (encargo 014), para un Bizum enviado o «solo este». */
  createRule: z.boolean().default(true),
});
export type CorrectRequest = z.infer<typeof CorrectRequest>;

/**
 * `POST /api/review/:entryId/ignore`. Un pendiente se borra (su evento queda `IGNORED`) y
 * `entry` es `null`; uno sin categoría queda revisado sin categoría.
 */
export const IgnoreResponse = z.object({ entry: EntrySummary.nullable() });
export type IgnoreResponse = z.infer<typeof IgnoreResponse>;

/**
 * `POST /api/review/proposals/:id/accept` (encargo 001, H7): categoriza el grupo con la categoría
 * propuesta, como una corrección (crea o actualiza la regla), y la propuesta pasa a `ACCEPTED`.
 */
export const AcceptProposalResponse = CorrectionResponse;
export type AcceptProposalResponse = z.infer<typeof AcceptProposalResponse>;

/** `GET /api/stats/review-rate?months=6`: cuántos meses, contando el actual (de 1 a 24). */
export const ReviewRateQuery = z.object({
  months: z.coerce.number().pipe(z.int().min(1).max(24)).default(6),
});
export type ReviewRateQuery = z.infer<typeof ReviewRateQuery>;

/**
 * % de movimientos del banco de un mes que necesitaron a una persona (encargo 001, H8). `rateBp`
 * en puntos básicos (1 % = 100), entero; 0 si el mes no tiene movimientos.
 */
export const ReviewRateMonth = z.object({
  month: Month,
  total: Count,
  inReview: Count,
  rateBp: z.int().min(0).max(10000),
});
export type ReviewRateMonth = z.infer<typeof ReviewRateMonth>;

/** Del mes más antiguo al actual, uno por mes aunque esté vacío. */
export const ReviewRateResponse = z.array(ReviewRateMonth);
export type ReviewRateResponse = z.infer<typeof ReviewRateResponse>;

// ---------------------------------------------------------------------------
// Asistente MCP (encargo 001, P3): GET /api/reports/spending y /api/proposals/*
// ---------------------------------------------------------------------------

/**
 * `GET /api/reports/spending?from=YYYY-MM-DD&to=YYYY-MM-DD`: un periodo libre, los dos días
 * incluidos y por fecha efectiva (regla 9). Como mucho 3 años.
 */
export const SpendingQuery = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .refine((q) => q.from <= q.to, { message: "«from» no puede ser posterior a «to»" })
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 3 * 366 * 86_400_000, {
    message: "El periodo no puede pasar de 3 años",
  });
export type SpendingQuery = z.infer<typeof SpendingQuery>;

/**
 * Una categoría en el periodo, con las mismas cuentas que el dashboard: gasto en positivo, una
 * hija suma también en su grupo, `categoryId: null` = «Sin categoría».
 */
export const SpendingCategory = z.object({
  categoryId: Id.nullable(),
  name: z.string().min(1),
  kind: CategoryKind,
  parentId: Id.nullable(),
  totalCents: Cents,
});
export type SpendingCategory = z.infer<typeof SpendingCategory>;

export const SpendingResponse = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  categories: z.array(SpendingCategory),
  totals: z.object({ expenseCents: Cents, incomeCents: Cents }),
});
export type SpendingResponse = z.infer<typeof SpendingResponse>;

/** Por qué lo propone Claude, en lenguaje llano. Se enseña en la cola. */
const ProposalReason = z.string().trim().min(1).max(500);

/** `POST /api/proposals/category`: Claude propone una categoría para un movimiento. */
export const ProposeCategoryRequest = z.strictObject({
  entryId: Id,
  categoryId: Id,
  reason: ProposalReason,
});
export type ProposeCategoryRequest = z.infer<typeof ProposeCategoryRequest>;

/** `POST /api/proposals/flag`: Claude pide que se revise un movimiento. */
export const FlagRequest = z.strictObject({ entryId: Id, reason: ProposalReason });
export type FlagRequest = z.infer<typeof FlagRequest>;

/** `POST /api/proposals/rule`: Claude propone una regla (solo pone categoría). */
export const ProposeRuleRequest = z.strictObject({
  match: Rule.shape.match,
  categoryId: Id,
  reason: ProposalReason,
});
export type ProposeRuleRequest = z.infer<typeof ProposeRuleRequest>;

export const RuleProposalStatus = z.enum(["PENDING", "ACCEPTED", "REJECTED"]);
export type RuleProposalStatus = z.infer<typeof RuleProposalStatus>;

/** Una propuesta de categoría o de revisión hecha por Claude, con su movimiento. */
export const McpEntryProposal = z.object({
  id: Id,
  kind: z.enum(["CATEGORY", "FLAG"]),
  /** `null` en una petición de revisión. */
  categoryId: Id.nullable(),
  reason: z.string(),
  status: z.enum(["PENDING", "ACCEPTED", "REJECTED"]),
  createdAt: z.iso.datetime(),
  entry: EntrySummary,
});
export type McpEntryProposal = z.infer<typeof McpEntryProposal>;

export const RuleProposal = z.object({
  id: Id,
  match: Rule.shape.match,
  categoryId: Id,
  reason: z.string(),
  status: RuleProposalStatus,
  createdAt: z.iso.datetime(),
});
export type RuleProposal = z.infer<typeof RuleProposal>;

/** `GET /api/proposals`: las propuestas de Claude pendientes, las más nuevas primero. */
export const ProposalsResponse = z.object({
  entries: z.array(McpEntryProposal),
  rules: z.array(RuleProposal),
});
export type ProposalsResponse = z.infer<typeof ProposalsResponse>;

export const EntryProposalResponse = z.object({ proposal: McpEntryProposal });
export type EntryProposalResponse = z.infer<typeof EntryProposalResponse>;

export const RuleProposalResponse = z.object({ proposal: RuleProposal });
export type RuleProposalResponse = z.infer<typeof RuleProposalResponse>;

/** `POST /api/proposals/rule/:id/accept`: la regla creada y la propuesta cerrada. */
export const AcceptRuleProposalResponse = z.object({ rule: Rule, proposal: RuleProposal });
export type AcceptRuleProposalResponse = z.infer<typeof AcceptRuleProposalResponse>;

/** `POST /api/review/transfers/:id/confirm` y `/reject`. */
export const TransferResponse = z.object({ transfer: TransferProposal });
export type TransferResponse = z.infer<typeof TransferResponse>;

// ---------------------------------------------------------------------------
// Ingesta del móvil: POST /api/ingest/events, GET /api/ingest/status, POST /api/ingest/reprocess
// ---------------------------------------------------------------------------

/** Una notificación capturada en el móvil, en bruto: la interpreta el servidor. */
export const NotificationIngestEvent = z.object({
  type: z.literal("NOTIFICATION"),
  /** Generado en el móvil; reenviar el mismo evento no duplica nada. */
  localEventId: z.uuid(),
  /** Cuándo la guardó la app (UTC). */
  capturedAt: z.iso.datetime(),
  notification: RecorderNotification,
});
export type NotificationIngestEvent = z.infer<typeof NotificationIngestEvent>;

/** Eventos del móvil, por `type` (hoy solo notificaciones). */
export const IngestEvent = z.discriminatedUnion("type", [NotificationIngestEvent]);
export type IngestEvent = z.infer<typeof IngestEvent>;

/** `POST /api/ingest/events`: un lote se guarda entero o no se guarda nada. */
export const IngestRequest = z.object({
  device: z.string().min(1).max(64),
  events: z.array(IngestEvent).min(1).max(200),
});
export type IngestRequest = z.infer<typeof IngestRequest>;

export const IngestEventStatus = z.enum([
  "CREATED",
  "MERGED",
  "DUPLICATE",
  "IGNORED",
  "PENDING_REVIEW",
]);
export type IngestEventStatus = z.infer<typeof IngestEventStatus>;

/** Motivo de `IGNORED` o `PENDING_REVIEW`. `NO_ACCOUNT`: no se sabe la cuenta. */
export const IngestReason = z.enum([...NotificationRejectReason.options, "NO_ACCOUNT"]);
export type IngestReason = z.infer<typeof IngestReason>;

/**
 * Resultado de un evento. `CREATED` = borrador nuevo; `MERGED` = unido a otro borrador de otra app
 * o fundido con el extracto; `DUPLICATE` = ya recibido (mismo `entryId` que la primera vez).
 */
export const IngestEventResult = z.object({
  localEventId: z.uuid(),
  status: IngestEventStatus,
  reason: IngestReason.optional(),
  entryId: Id.optional(),
});
export type IngestEventResult = z.infer<typeof IngestEventResult>;

/** Uno por evento, en el mismo orden que la petición. */
export const IngestResponse = z.object({ results: z.array(IngestEventResult) });
export type IngestResponse = z.infer<typeof IngestResponse>;

export const IngestDeviceStatus = z.object({
  device: z.string().min(1).max(64),
  /** Cuándo llegó al servidor el último evento de este dispositivo. */
  lastReceivedAt: z.iso.datetime(),
  /** `postedAt` más reciente de sus notificaciones, o `null` si no ha mandado ninguna. */
  lastPostedAt: z.iso.datetime().nullable(),
});
export type IngestDeviceStatus = z.infer<typeof IngestDeviceStatus>;

/** `GET /api/ingest/status`. */
export const IngestStatusResponse = z.object({
  devices: z.array(IngestDeviceStatus),
  /**
   * Notificaciones con el contenido oculto por Android en los últimos 30 días: si hay, la app
   * avisa de cambiar el ajuste de la pantalla de bloqueo.
   */
  hiddenContentLast30Days: Count,
});
export type IngestStatusResponse = z.infer<typeof IngestStatusResponse>;

/** `POST /api/ingest/reprocess` (también se hace solo al arrancar el servidor). */
export const ReprocessResponse = z.object({
  /** Cuántas esperaban (`UNKNOWN_FORMAT` o `NO_ACCOUNT`). */
  processed: Count,
  /** Cuántas han dejado de esperar (ya tienen borrador o se han fundido). */
  resolved: Count,
});
export type ReprocessResponse = z.infer<typeof ReprocessResponse>;

// ---------------------------------------------------------------------------
// Importaciones: POST/GET /api/imports
// ---------------------------------------------------------------------------

/** Campos de texto del `multipart/form-data` de `POST /api/imports` (además de `file`). */
export const ImportFormFields = z.object({ accountId: Id.optional() });
export type ImportFormFields = z.infer<typeof ImportFormFields>;

export const AccountImportReport = z.object({
  accountId: Id,
  /** Desde qué día cuenta la cuenta (encargo 018): lo anterior va en `ignoredCount`. */
  openingDate: z.iso.date().optional(),
  movements: Count,
  newCount: Count,
  duplicateCount: Count,
  ignoredCount: Count,
});
export type AccountImportReport = z.infer<typeof AccountImportReport>;

export const ImportResponse = z.object({
  fileName: z.string().min(1),
  parserId: Id,
  /** `false` si ese mismo fichero ya se había importado en esa cuenta. */
  firstTime: z.boolean(),
  accounts: z.array(AccountImportReport),
  warnings: z.array(z.string()),
  /** Movimientos nuevos que una regla ha categorizado. */
  categorizedCount: Count,
  /** Propuestas de transferencia nuevas. */
  transfersProposed: Count,
});
export type ImportResponse = z.infer<typeof ImportResponse>;

export const ImportsResponse = z.object({ batches: z.array(ImportBatch) });
export type ImportsResponse = z.infer<typeof ImportsResponse>;

// ---------------------------------------------------------------------------
// Dashboard: GET /api/dashboard?month=YYYY-MM
// ---------------------------------------------------------------------------

export const DashboardQuery = z.object({ month: Month });
export type DashboardQuery = z.infer<typeof DashboardQuery>;

/**
 * Una categoría en el mes. `categoryId: null` = "Sin categoría". Una hija suma también en su
 * madre. Para gastos, `totalCents` = −(suma de importes): positivo, y una devolución resta.
 */
export const DashboardCategory = z.object({
  categoryId: Id.nullable(),
  name: z.string().min(1),
  kind: CategoryKind,
  color: HexColor.nullable(),
  parentId: Id.nullable(),
  totalCents: Cents,
  /** Media de los 3 meses anteriores, redondeada al céntimo (mitades hacia arriba). */
  averagePrevious3Cents: Cents,
});
export type DashboardCategory = z.infer<typeof DashboardCategory>;

export const DashboardResponse = z.object({
  month: Month,
  categories: z.array(DashboardCategory),
  totals: z.object({ expenseCents: Cents, incomeCents: Cents }),
});
export type DashboardResponse = z.infer<typeof DashboardResponse>;

// ---------------------------------------------------------------------------
// Panel: GET /api/panel (encargo 002, H1)
// ---------------------------------------------------------------------------
//
// Sin parámetros: el panel es este mes y 12 meses. «Hoy» es la fecha de Madrid. El histórico y los
// saldos solo cuentan `POSTED` y `RECONCILED`, por fecha efectiva (reglas 9 y 10); ingresos, gastos
// y grupos salen de `dashboard` (sin transferencias). Abrir el panel nunca llama a la IA.

/** De dónde sale lo último que se sabe de una cuenta. */
export const PanelAccountSource = z.enum(["BANK", "FILE", "NOTIFICATIONS", "MANUAL"]);
export type PanelAccountSource = z.infer<typeof PanelAccountSource>;

/** Una cuenta propia con su saldo (el de `GET /api/accounts`). */
export const PanelAccount = z.object({
  accountId: Id,
  name: z.string().min(1),
  balanceCents: Cents,
  source: PanelAccountSource,
  /** Cuándo llegó lo último de esa cuenta; `null` si aún no ha llegado nada. */
  updatedAt: z.iso.datetime().nullable(),
  /** El fondo a su último precio (encargo 003, P4); `null` o ausente en las demás cuentas. */
  marketValueCents: Cents.nullable().optional(),
  /** La cuenta con las aportaciones previstas restadas; ausente si no hay ninguna. */
  projection: AccountProjection.nullable().optional(),
  /**
   * Con lo que la cuenta cuenta en `balance.totalCents` (013): la suma de todas es el saldo total.
   * Ausente en un servidor anterior.
   */
  inTotalCents: Cents.optional(),
  /** Espera su primer extracto para saber su saldo (019): sin cifra y fuera del total. */
  pending: z.boolean().optional(),
});
export type PanelAccount = z.infer<typeof PanelAccount>;

/** Saldo total al cierre de un mes (`date` = su último día; en el mes de hoy, hoy). */
export const MonthClose = z.object({
  month: Month,
  date: z.iso.date(),
  closeCents: Cents,
  /**
   * Solo si a esa fecha no había precio del fondo o valor de los PIAS: van por lo aportado, así que
   * ese cierre no se compara con el saldo de hoy (022).
   */
  atCost: z.literal(true).optional(),
  /**
   * Solo si una cuenta de las de hoy se dio de alta después de esa fecha con dinero dentro: a ese
   * cierre le falta, y tampoco se compara (022).
   */
  incomplete: z.literal(true).optional(),
});
export type MonthClose = z.infer<typeof MonthClose>;

const PanelGroupDetail = z.object({
  categoryId: Id.nullable(),
  name: z.string().min(1),
  totalCents: Cents,
  averagePrevious3Cents: Cents.nullable(),
});

/**
 * Un grupo de gasto del mes (categoría de primer nivel, o «Sin categoría» con `categoryId: null`).
 * `averagePrevious3Cents: null` e `isNew` = sin gasto en los 3 meses anteriores. `icon` es un
 * nombre de `ICONS` de `@finanzas/panel` o `null` (los clientes ponen uno genérico).
 */
export const PanelGroup = z.object({
  categoryId: Id.nullable(),
  name: z.string().min(1),
  icon: z.string().min(1).nullable(),
  totalCents: Cents,
  averagePrevious3Cents: Cents.nullable(),
  isNew: z.boolean(),
  details: z.array(PanelGroupDetail),
  /** «Préstamos» (`LOANS`) va aparte de los gastos corrientes (H5); sin él, es corriente. */
  section: z.enum(["CURRENT", "LOANS"]).optional(),
});
export type PanelGroup = z.infer<typeof PanelGroup>;

/** Una categoría de primer nivel en la gráfica del año (`categoryId: null` = «Sin categoría»). */
export const PanelSpendingSeries = z.object({
  categoryId: Id.nullable(),
  name: z.string().min(1),
  color: HexColor.nullable(),
  /** Gasto neto de cada mes de `year.months`, en el mismo orden. */
  cents: z.array(Cents).length(12),
});
export type PanelSpendingSeries = z.infer<typeof PanelSpendingSeries>;

/** Un mes entero de los que entran en «lo normal», con su gasto (022). */
export const NormalMonth = z.object({ month: Month, cents: Cents });
export type NormalMonth = z.infer<typeof NormalMonth>;

/** El gasto de los 12 últimos meses por categoría, para la gráfica anual. */
export const SpendingYear = z.object({
  months: z.array(Month).length(12),
  /** El primer mes con movimientos del libro: los de antes salen vacíos, no a cero. */
  firstMonth: Month.nullable(),
  /**
   * El primer mes con datos de casi todos sus días: desde él cuenta la media (022). Opcional: un
   * servidor de antes no lo manda.
   */
  firstWholeMonth: Month.nullable().optional(),
  series: z.array(PanelSpendingSeries),
});
export type SpendingYear = z.infer<typeof SpendingYear>;

/**
 * El gasto del mes y del año para el panel de escritorio (encargo 014). Todo neto de devoluciones
 * y por periodo (el natural o el de nómina, como `incomeExpense`).
 * - `totalCents` = `incomeExpense.expenseCents`; `normalCents`, la media de los 3 meses anteriores
 *   con datos (al céntimo, mitades hacia arriba), o `null` si no hay ninguno.
 * - `loans`: lo ya cargado en Préstamos este mes (está dentro de `totalCents`) y sus cuotas:
 *   `paidCount` las cargadas en el periodo y `count` esas más las que vencen este mes y faltan.
 *   `null` sin cuotas ni cargos.
 * - `subscriptions`: los recibos en marcha de la categoría Suscripciones, con lo que cuestan al mes
 *   (los no mensuales, prorrateados con `monthlyEquivalent`).
 * - `rest`: el gasto del mes fuera de Préstamos y Suscripciones, con la categoría que más pesa.
 *   Las tres fichas no tienen por qué sumar `totalCents`: las suscripciones son lo que cuestan
 *   al mes, no lo cargado. Préstamos y el resto sí son lo cargado.
 * - `year`: 12 meses de gasto por categoría de primer nivel, el último el de hoy.
 */
export const PanelSpending = z.object({
  month: Month,
  totalCents: Cents,
  normalCents: Cents.nullable(),
  loans: z.object({ cents: Cents, count: Count, paidCount: Count }).nullable(),
  /**
   * `cents`, lo cargado en el periodo (022): con `loans` y `rest` suma `totalCents`. `monthlyCents`
   * es lo que cuestan al mes, con las no mensuales prorrateadas: va de apoyo, no suma. Opcional: un
   * servidor de antes no lo manda.
   */
  subscriptions: z.object({
    cents: Cents.optional(),
    monthlyCents: Cents,
    count: Count,
    proratedCount: Count,
  }),
  rest: z.object({
    cents: Cents,
    top: z.object({ categoryId: Id.nullable(), name: z.string().min(1), cents: Cents }).nullable(),
  }),
  /**
   * De qué está hecha cada ficha (022): sumadas dan su `cents`. Suscripciones va por comercios.
   * Opcional, como `normalMonths`: un servidor de antes no los manda.
   */
  parts: z
    .object({
      loans: z.array(FigurePart),
      subscriptions: z.array(FigurePart),
      rest: z.array(FigurePart),
    })
    .optional(),
  /** Los meses enteros que entran en `normalCents`, con el gasto de cada uno. */
  normalMonths: z.array(NormalMonth).optional(),
  year: SpendingYear,
});
export type PanelSpending = z.infer<typeof PanelSpending>;

// ---------------------------------------------------------------------------
// Detalle del mes: GET /api/reports/month (encargo 014)
// ---------------------------------------------------------------------------

export const MonthQuery = z.object({ month: Month.optional() });
export type MonthQuery = z.infer<typeof MonthQuery>;

/** Un gasto del mes, neto de lo que le devolvieron (`refundedCents`: lo enganchado). */
export const MonthEntry = z.object({
  id: Id,
  date: z.iso.date(),
  description: z.string(),
  /** El comercio legible (`normalizeMerchant`); la descripción si no deja nada. */
  merchant: z.string(),
  accountId: Id,
  /** Lo que cuenta como gasto (positivo; una devolución sin enganchar, negativo). */
  cents: Cents,
  refundedCents: z.int().min(0),
  categoryId: Id.nullable(),
});
export type MonthEntry = z.infer<typeof MonthEntry>;

/** Un movimiento del mes fuera del análisis (encargo 020): no cuenta, pero se ve y se puede volver a contar. */
export const MonthExcludedEntry = z.object({
  id: Id,
  date: z.iso.date(),
  description: z.string(),
  accountId: Id,
  amountCents: Cents,
});
export type MonthExcludedEntry = z.infer<typeof MonthExcludedEntry>;

/** Una categoría de primer nivel del mes con sus detalles, sus comercios y sus gastos. */
export const MonthCategory = z.object({
  categoryId: Id.nullable(),
  name: z.string().min(1),
  color: HexColor.nullable(),
  totalCents: Cents,
  /** Media de los 3 periodos anteriores (como `DashboardCategory.averagePrevious3Cents`). */
  normalCents: Cents,
  details: z.array(z.object({ categoryId: Id, name: z.string().min(1), totalCents: Cents })),
  merchants: z.array(z.object({ name: z.string(), totalCents: Cents, count: Count })),
  /** Del más reciente al más antiguo. */
  entries: z.array(MonthEntry),
});
export type MonthCategory = z.infer<typeof MonthCategory>;

/**
 * El detalle del mes («¿en qué se me ha ido?»). `totalCents` y `normalCents` son las mismas cifras
 * que `PanelSpending` cuando el mes es el de hoy; `months`, los 12 que se pueden elegir (los de la
 * gráfica del panel).
 */
export const MonthDetailResponse = z.object({
  month: Month,
  period: Period,
  months: z.array(Month),
  totalCents: Cents,
  normalCents: Cents.nullable(),
  /** Los meses que entran en `normalCents` (022). Opcional: un servidor de antes no lo manda. */
  normalMonths: z.array(NormalMonth).optional(),
  incomeCents: Cents,
  /** Solo gasto, de mayor a menor; «Sin categoría» al final. */
  categories: z.array(MonthCategory),
  /** Los 12 meses de la gráfica, la misma que `PanelSpending.year` (024). Opcional: un servidor de antes no lo manda. */
  year: SpendingYear.optional(),
  /** Los del periodo fuera del análisis (020), del más reciente al más antiguo. Opcional: un servidor de antes no lo manda. */
  excluded: z.array(MonthExcludedEntry).optional(),
});
export type MonthDetailResponse = z.infer<typeof MonthDetailResponse>;

/** La tarjeta «Inversiones»: la posición del fondo más lo que el panel avisa. */
export const PanelInvestments = FundPosition.extend({
  /** El último extracto de MyInvestor tiene más de 35 días, o no hay ninguno. */
  statementStale: z.boolean(),
  /** Aportaciones previstas (`PLANNED`) que ya tocan. */
  plannedCount: z.int().min(0),
});
export type PanelInvestments = z.infer<typeof PanelInvestments>;

export const PanelResponse = z.object({
  today: z.iso.date(),
  month: Month,
  /** La última sincronización `OK` o la última importación, la más reciente; `null` si ninguna. */
  dataAsOf: z.iso.datetime().nullable(),
  balance: z.object({
    /** = suma de `accounts[].balanceCents` (= la de `GET /api/accounts`). */
    totalCents: Cents,
    /** Cierre del último día del mes anterior; `null` si no hay historia. */
    previousCloseCents: Cents.nullable(),
    previousCloseDate: z.iso.date().nullable(),
    /** `true` = «sin contar inversiones» (no hay cuenta de MyInvestor); `false` = con el fondo. */
    excludesInvestments: z.boolean(),
    /** Fecha del precio con el que se cuenta el fondo; `null` si no se cuenta o aún no hay precio. */
    investmentsPriceDate: z.iso.date().nullable(),
  }),
  accounts: z.array(PanelAccount),
  /** Hasta 12 cierres, del más viejo a hoy. Empieza en el primer mes con datos: nunca rellena con ceros. */
  history: z.array(MonthClose).max(12),
  incomeExpense: z.object({
    incomeCents: Cents,
    expenseCents: Cents,
    previous: z.object({ month: Month, incomeCents: Cents, expenseCents: Cents }).nullable(),
  }),
  /** De mayor a menor gasto este mes. */
  groups: z.array(PanelGroup),
  /** Los 5 últimos por fecha efectiva. */
  recent: z.array(EntrySummary).max(5),
  /** Lo que la cola pide decidir (`ReviewResponse.decisions`: cada comercio una vez, 014). */
  reviewPendingCount: Count,
  /** El fondo (encargo 003, H7); `null` solo si no existe la cuenta de MyInvestor. */
  investments: PanelInvestments.nullable(),
  /** Patrimonio neto (encargo 006, H13); `null` si no hay préstamos ni vivienda que contar. */
  netWorth: PanelNetWorth.nullable().optional(),
  /** Las cuotas de préstamo del mes (encargo 006, H5). */
  loanPayments: z.array(PanelLoanPayment).optional(),
  /** La tarjeta «Recibos de <mes>» (encargo 007, H9); `null` o ausente si aún no hay recibos ni nómina. */
  bills: PanelBills.nullable().optional(),
  /** Avisos y resumen (encargo 008): los 3 primeros y los recuentos; ausente o `null` sin ninguna pasada. */
  alerts: PanelAlerts.nullable().optional(),
  /** El mes de las cifras (encargo 010, P2); ausente en una respuesta de un servidor anterior. */
  period: Period.optional(),
  /** Cuenta común, objetivos y techo (encargo 010, P3); `null` sin nada que enseñar. */
  plan: PlanResponse.nullable().optional(),
  /** El gasto del mes con sus tres fichas y la gráfica del año (encargo 014). */
  spending: PanelSpending.optional(),
});
export type PanelResponse = z.infer<typeof PanelResponse>;

// ---------------------------------------------------------------------------
// Banco (fase 4, Enable Banking): /api/bank/* y GET /enable-banking/callback
// ---------------------------------------------------------------------------
//
// Endpoints:
// - `GET /api/bank/status` → `BankStatusResponse`.
// - `POST /api/bank/:aspsp/authorize` (cuerpo `BankAuthorizeRequest`) → `BankAuthorizeResponse`;
//   409 `ApiError` si ya hay una autorización en marcha de menos de 15 min con ese banco.
// - `POST /api/bank/sync` → `BankSyncResponse`; 429 `ApiError` si la última manual fue hace
//   menos de 10 min.
// - `DELETE /api/bank/:aspsp` → `OkResponse` (borra la sesión en Enable Banking y en la base).
// - 021: `GET /api/bank/aspsps?country=ES` → `BankAspspsResponse`; `POST /api/bank/connect`
//   (`BankConnectRequest`) → `BankAuthorizeResponse`, con una conexión nueva aunque ya haya otra
//   del mismo banco; `POST /api/bank/:aspsp/accounts/:ref/link` (`BankLinkRequest`) → `OkResponse`.
// - Fuera de `/api` y sin token: `GET /enable-banking/callback` con `BankCallbackQuery`. Pinta
//   una página o, si la autorización empezó en el móvil, redirige a `finanzas://banco` con
//   `BankAppReturn` (`ok=1`, o `ok=0&motivo=…`).
//
// El móvil y la web nunca reciben la sesión ni la clave: solo la URL del banco y el estado.

/** Banco en la ruta (`:aspsp`): identificador corto en minúsculas, p. ej. `bbva`. */
export const AspspId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,31}$/, "Banco en minúsculas, p. ej. bbva");
export type AspspId = z.infer<typeof AspspId>;

/**
 * Estado de una conexión con un banco:
 * - `ACTIVE`: sesión válida y lejos de caducar.
 * - `EXPIRING`: faltan 15 días o menos para `validUntil`.
 * - `EXPIRED`: pasó `validUntil`.
 * - `REVOKED`: el banco dice que el permiso ya no vale (retirado desde su app).
 * - `ERROR`: la sesión existe pero la última sincronización falló por otra causa.
 * - `NOT_CONFIGURED`: el servidor no tiene app id o clave de Enable Banking, o nunca se conectó.
 */
export const BankConnectionStatus = z.enum([
  "ACTIVE",
  "EXPIRING",
  "EXPIRED",
  "REVOKED",
  "ERROR",
  "NOT_CONFIGURED",
]);
export type BankConnectionStatus = z.infer<typeof BankConnectionStatus>;

/** Últimos 4 caracteres del IBAN, para reconocer la cuenta sin enseñarlo entero. */
const IbanLast4 = z.string().regex(/^[A-Z0-9]{4}$/, "Últimos 4 caracteres del IBAN");

/** Cuenta del banco asociada (por IBAN o a mano, 021) a una cuenta propia del libro. */
export const BankLinkedAccount = z.object({
  /** Referencia opaca de la cuenta del banco en esta conexión (para desasociarla). */
  ref: z.string().min(1),
  accountId: Id,
  name: z.string().min(1),
  /** `null` si el banco no da IBAN (una tarjeta) y se asoció a mano. */
  ibanLast4: IbanLast4.nullable(),
});
export type BankLinkedAccount = z.infer<typeof BankLinkedAccount>;

/**
 * Cuenta que el banco devuelve sin pareja en el libro (tarjeta, PIAS, la de otra persona…): no se
 * sincroniza hasta que se asocia a una cuenta o se da de alta (021).
 */
export const BankUnlinkedAccount = z.object({
  /** Referencia opaca de la cuenta del banco en esta conexión (para asociarla). */
  ref: z.string().min(1),
  /** Nombre que da el banco, o `null` si no da ninguno. */
  name: z.string().min(1).nullable(),
  ibanLast4: IbanLast4.nullable(),
});
export type BankUnlinkedAccount = z.infer<typeof BankUnlinkedAccount>;

export const BankConnection = z.object({
  /** Identificador de la conexión (021: puede haber dos del mismo banco, `bbva` y `bbva-2`). */
  aspsp: AspspId,
  /** Nombre del banco en Enable Banking, p. ej. "BBVA". */
  name: z.string().min(1),
  /** País del banco en Enable Banking. */
  country: z.string().regex(/^[A-Z]{2}$/),
  /** De quién es, si se dijo al conectar (p. ej. «de mi pareja»), para distinguir dos del mismo banco. */
  label: z.string().min(1).nullable(),
  status: BankConnectionStatus,
  /** Hasta cuándo vale el permiso; `null` si nunca se conectó. */
  validUntil: z.iso.datetime().nullable(),
  /** Días enteros que faltan para `validUntil` (0 el último día, negativo si caducó). */
  daysLeft: z.int().nullable(),
  /** Fin de la última sincronización (buena o mala); `null` si nunca. */
  lastSyncAt: z.iso.datetime().nullable(),
  lastSyncOk: z.boolean().nullable(),
  /** Qué falló, en lenguaje llano (nunca un token, la sesión ni una URL del banco). */
  lastError: z.string().min(1).nullable(),
  /** Desde cuándo hay una autorización en marcha con este banco, si la hay. */
  authorizingSince: z.iso.datetime().nullable(),
  accounts: z.array(BankLinkedAccount),
  unlinkedAccounts: z.array(BankUnlinkedAccount),
});
export type BankConnection = z.infer<typeof BankConnection>;

/** El saldo que da el banco no coincide con el calculado del libro (cuadre tras sincronizar). */
export const BankBalanceMismatch = z.object({
  accountId: Id,
  accountName: z.string().min(1),
  /** Día al que se refiere el saldo del banco. */
  date: z.iso.date(),
  bankBalanceCents: Cents,
  ledgerBalanceCents: Cents,
  checkedAt: z.iso.datetime(),
});
export type BankBalanceMismatch = z.infer<typeof BankBalanceMismatch>;

/** Qué lanzó la sincronización: la diaria de las 07:00, la de al arrancar o «Sincronizar ahora». */
export const BankSyncTrigger = z.enum(["SCHEDULED", "STARTUP", "MANUAL"]);
export type BankSyncTrigger = z.infer<typeof BankSyncTrigger>;

/** `PARTIAL` = alguna cuenta falló y otra fue bien. */
export const BankSyncResult = z.enum(["RUNNING", "OK", "PARTIAL", "ERROR"]);
export type BankSyncResult = z.infer<typeof BankSyncResult>;

/** Contadores de una cuenta en una sincronización. */
export const BankSyncAccountReport = z.object({
  accountId: Id,
  /** Asientos nuevos creados. */
  newCount: Count,
  /** Movimientos que ya estaban (por fichero o por una sincronización anterior). */
  matchedCount: Count,
  /** Pendientes, anteriores a la apertura o de otra divisa. */
  ignoredCount: Count,
  /** Qué falló en esta cuenta, en lenguaje llano; `null` si fue bien. */
  error: z.string().min(1).nullable(),
  /**
   * Cuadre tras sincronizar: saldo del banco frente al calculado del libro ese día. `null` si no
   * se pudo comprobar (el banco no dio saldo o la cuenta falló). Los `mismatches` del estado
   * salen del último cuadre comprobado de cada cuenta, aunque una ejecución posterior falle.
   */
  balanceCheck: z
    .object({ date: z.iso.date(), bankBalanceCents: Cents, ledgerBalanceCents: Cents })
    .nullable(),
});
export type BankSyncAccountReport = z.infer<typeof BankSyncAccountReport>;

/** Una ejecución de la sincronización (fila de `bank_sync_runs`). */
export const BankSyncRun = z.object({
  id: Id,
  trigger: BankSyncTrigger,
  startedAt: z.iso.datetime(),
  /** `null` mientras está en marcha. */
  finishedAt: z.iso.datetime().nullable(),
  result: BankSyncResult,
  accounts: z.array(BankSyncAccountReport),
  /** Error general (p. ej. sesión caducada), en lenguaje llano. */
  error: z.string().min(1).nullable(),
});
export type BankSyncRun = z.infer<typeof BankSyncRun>;

/** `GET /api/bank/status`. */
export const BankStatusResponse = z.object({
  /** `false` sin `ENABLE_BANKING_APP_ID` o sin la clave: la sección dice «sin configurar». */
  configured: z.boolean(),
  /** Solo las conexiones que existen (desde el 021 ya no sale un banco «sin conectar»). */
  connections: z.array(BankConnection),
  /** Autorizaciones en marcha de un banco aún sin conexión (empezadas hace menos de 15 min). */
  authorizing: z.array(
    z.object({ name: z.string().min(1), country: z.string(), since: z.iso.datetime() }),
  ),
  /** Descuadres abiertos de la última sincronización de cada cuenta. */
  mismatches: z.array(BankBalanceMismatch),
  /** Últimas ejecuciones, la más reciente primero (como mucho 14). */
  recentRuns: z.array(BankSyncRun).max(14),
});
export type BankStatusResponse = z.infer<typeof BankStatusResponse>;

/** Desde dónde se autoriza: decide si el callback vuelve a la app o pinta «Listo». */
export const BankAuthClient = z.enum(["MOBILE", "WEB"]);
export type BankAuthClient = z.infer<typeof BankAuthClient>;

/** Cuerpo de `POST /api/bank/:aspsp/authorize`. */
export const BankAuthorizeRequest = z.strictObject({ client: BankAuthClient });
export type BankAuthorizeRequest = z.infer<typeof BankAuthorizeRequest>;

/** Cuerpo de `POST /api/bank/connect` (021): conectar un banco nuevo de la lista. */
export const BankConnectRequest = z.strictObject({
  client: BankAuthClient,
  /** Nombre exacto del banco en la lista de Enable Banking. */
  name: z.string().min(1).max(120),
  country: z.string().regex(/^[A-Z]{2}$/),
  /** De quién es (opcional), p. ej. «de mi pareja». */
  label: z.string().trim().min(1).max(40).optional(),
});
export type BankConnectRequest = z.infer<typeof BankConnectRequest>;

/** Un banco que ofrece Enable Banking en un país (`GET /api/bank/aspsps`). */
export const BankAspsp = z.object({
  name: z.string().min(1),
  country: z.string().regex(/^[A-Z]{2}$/),
  /** Logotipo que da Enable Banking (https), o `null`. */
  logo: z.url({ protocol: /^https$/ }).nullable(),
  /** Duración máxima del permiso, en días; `null` si no la dice. */
  maxConsentDays: z.int().min(1).nullable(),
  /** Enable Banking lo marca como «beta»: puede fallar más. */
  beta: z.boolean(),
});
export type BankAspsp = z.infer<typeof BankAspsp>;

/**
 * Países en los que Enable Banking ofrece bancos, con su nombre en español. La lista de cada país
 * se pide al servidor; España va primero porque es la de por defecto.
 */
export const BANK_COUNTRIES = [
  { code: "ES", name: "España" },
  { code: "PT", name: "Portugal" },
  { code: "FR", name: "Francia" },
  { code: "IT", name: "Italia" },
  { code: "DE", name: "Alemania" },
  { code: "NL", name: "Países Bajos" },
  { code: "BE", name: "Bélgica" },
  { code: "LU", name: "Luxemburgo" },
  { code: "AT", name: "Austria" },
  { code: "IE", name: "Irlanda" },
  { code: "FI", name: "Finlandia" },
  { code: "SE", name: "Suecia" },
  { code: "DK", name: "Dinamarca" },
  { code: "NO", name: "Noruega" },
  { code: "PL", name: "Polonia" },
  { code: "EE", name: "Estonia" },
  { code: "LV", name: "Letonia" },
  { code: "LT", name: "Lituania" },
] as const;
export const BankCountry = z.enum(BANK_COUNTRIES.map((c) => c.code) as [string, ...string[]]);
export type BankCountry = z.infer<typeof BankCountry>;

/** `GET /api/bank/aspsps?country=ES`: la lista de bancos, guardada un día en el servidor. */
export const BankAspspsResponse = z.object({
  country: z.string().regex(/^[A-Z]{2}$/),
  aspsps: z.array(BankAspsp),
  /** Cuándo se pidió a Enable Banking. */
  fetchedAt: z.iso.datetime(),
  /**
   * `true` si Enable Banking no contestó y es la lista guardada de antes (de más de un día). Sin
   * ninguna guardada, la ruta da error.
   */
  stale: z.boolean(),
});
export type BankAspspsResponse = z.infer<typeof BankAspspsResponse>;

/**
 * Cuerpo de `POST /api/bank/:aspsp/accounts/:ref/link` (021): asociar una cuenta del banco sin
 * pareja a una del libro, o `null` para desasociarla.
 */
export const BankLinkRequest = z.strictObject({ accountId: Id.nullable() });
export type BankLinkRequest = z.infer<typeof BankLinkRequest>;

/** `POST /api/bank/:aspsp/authorize`: la URL del banco que hay que abrir (Custom Tabs o pestaña). */
export const BankAuthorizeResponse = z.object({ url: z.url({ protocol: /^https$/ }) });
export type BankAuthorizeResponse = z.infer<typeof BankAuthorizeResponse>;

/** `POST /api/bank/sync`: la ejecución ya terminada. */
export const BankSyncResponse = z.object({ run: BankSyncRun });
export type BankSyncResponse = z.infer<typeof BankSyncResponse>;

/**
 * Consulta de `GET /enable-banking/callback`: `state` siempre (de un solo uso, 15 min de vida) y
 * `code` si el usuario autorizó o `error` si no, uno de los dos.
 */
export const BankCallbackQuery = z
  .object({
    state: z.string().min(16).max(128),
    code: z.string().min(1).optional(),
    error: z.string().min(1).optional(),
    error_description: z.string().optional(),
  })
  .refine((q) => (q.code === undefined) !== (q.error === undefined), {
    message: "El callback trae code o error, uno de los dos",
  });
export type BankCallbackQuery = z.infer<typeof BankCallbackQuery>;

/** Por qué no se pudo conectar, en la vuelta a la app (`finanzas://banco?ok=0&motivo=…`). */
export const BankAuthFailure = z.enum([
  "CANCELLED",
  "STATE_INVALID",
  "STATE_EXPIRED",
  "BANK_ERROR",
  "NOT_CONFIGURED",
]);
export type BankAuthFailure = z.infer<typeof BankAuthFailure>;

/** Consulta de `finanzas://banco` al volver a la app. */
export const BankAppReturn = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal("1") }),
  z.object({ ok: z.literal("0"), motivo: BankAuthFailure }),
]);
export type BankAppReturn = z.infer<typeof BankAppReturn>;

// ---------------------------------------------------------------------------
// Recibos (encargo 007): los tipos del mes, las propuestas y las peticiones están en `bill.ts`
// ---------------------------------------------------------------------------

/** Un origen de ingresos que puede ser la nómina («Elegir mi nómina», solo web). */
export const PaydayCandidate = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  lastOn: z.iso.date(),
  lastCents: Cents,
  count: z.int().min(1),
  /** Está en la categoría «Nómina»: la nómina automática solo mira estos. */
  payroll: z.boolean(),
});
export type PaydayCandidate = z.infer<typeof PaydayCandidate>;

export const PaydayCandidatesResponse = z.object({ candidates: z.array(PaydayCandidate) });
export type PaydayCandidatesResponse = z.infer<typeof PaydayCandidatesResponse>;

/** `GET /api/bills?month=YYYY-MM` (por defecto, el mes de hoy). */
/** `GET /api/alerts/dry-run?months=1..12` (encargo 008). */
export const DryRunQuery = z.object({
  months: z.coerce.number().int().min(1).max(12).default(12),
  /** `suggested`: con el techo apagado, el ensayo usa el sugerido (encargo 010, P3). */
  cap: z.enum(["suggested"]).optional(),
});
export type DryRunQuery = z.infer<typeof DryRunQuery>;

export const BillsQuery = z.object({ month: Month.optional() });
export type BillsQuery = z.infer<typeof BillsQuery>;

// ---------------------------------------------------------------------------
// Resultados de un periodo con su comparación (encargo 009, P1): GET /api/reports/results
// ---------------------------------------------------------------------------

/** Con qué se compara: los meses de antes, los mismos de hace un año o la media de 3 bloques anteriores. */
export const ResultsCompare = z.enum(["previous", "last_year", "avg3"]);
export type ResultsCompare = z.infer<typeof ResultsCompare>;

const monthIndexOf = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));

/** Periodo de uno a 24 meses (`to` = `from` si no se da). */
export const ResultsQuery = z
  .strictObject({
    from: Month,
    to: Month.optional(),
    compare: ResultsCompare.default("previous"),
  })
  .superRefine((q, ctx) => {
    if (q.to === undefined) return;
    if (q.to < q.from) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "«to» no puede ser anterior a «from».",
      });
    } else if (monthIndexOf(q.to) - monthIndexOf(q.from) + 1 > 24) {
      ctx.addIssue({
        code: "custom",
        path: ["to"],
        message: "El periodo no puede pasar de 24 meses.",
      });
    }
  });
export type ResultsQuery = z.infer<typeof ResultsQuery>;

export const ResultsTotals = z.object({
  incomeCents: Cents,
  expenseCents: Cents,
  savingsCents: z.int(),
  savingsRatePct: z.int().nullable(),
});
export type ResultsTotals = z.infer<typeof ResultsTotals>;

export const ResultsGroup = z.object({
  categoryId: z.string().nullable(),
  name: z.string(),
  kind: CategoryKind,
  totalCents: Cents,
  compareCents: Cents.nullable(),
  diffCents: z.int().nullable(),
  /** `null` si la base de comparación es 0. */
  diffPct: z.int().nullable(),
});
export type ResultsGroup = z.infer<typeof ResultsGroup>;

export const ResultsResponse = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  partial: z.boolean(),
  totals: ResultsTotals,
  /** Gasto primero, de mayor a menor; luego ingreso. */
  groups: z.array(ResultsGroup),
  compare: z
    .object({
      mode: ResultsCompare,
      periods: z.array(z.object({ from: z.iso.date(), to: z.iso.date() })).min(1),
      totals: ResultsTotals,
      diff: z.object({
        incomeCents: z.int(),
        expenseCents: z.int(),
        savingsCents: z.int(),
        incomePct: z.int().nullable(),
        expensePct: z.int().nullable(),
        savingsRatePoints: z.int().nullable(),
      }),
    })
    .nullable(),
  note: z.string().nullable(),
  dataFrom: z.iso.date().nullable(),
});
export type ResultsResponse = z.infer<typeof ResultsResponse>;

// ---------------------------------------------------------------------------
// «Adónde fue el dinero»: GET /api/reports/flow (encargo 010, P4; H17-H18)
// ---------------------------------------------------------------------------

/** Un bloque del diagrama: lo que entra (`sources`) o a dónde fue (`uses`). */
export const FlowNode = z.object({
  id: Id,
  label: z.string(),
  cents: Cents,
  /** Entero, redondeado, del total de su lado. */
  pct: z.int(),
  kind: z.enum(["PAYROLL", "INCOME", "SAVINGS_DRAW", "GROUP", "OTHER", "LOANS", "OWN", "LEFT"]),
});
export type FlowNode = z.infer<typeof FlowNode>;

/** La suma de `sources` es igual a la de `uses`, al céntimo. */
export const FlowResponse = z.object({
  period: Period,
  sources: z.array(FlowNode),
  uses: z.array(FlowNode),
  /** Lo que entró de verdad (sin «De tus ahorros»). */
  incomeCents: Cents,
  /** El periodo no tiene movimientos. */
  empty: z.boolean(),
});
export type FlowResponse = z.infer<typeof FlowResponse>;
