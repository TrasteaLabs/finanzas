/**
 * @finanzas/schema — fuente única de verdad de los tipos del dominio.
 * Reglas: cero dependencias de red o base de datos. Solo Zod y tipos.
 * Los importes son SIEMPRE céntimos enteros (ver CLAUDE.md, «No se toca»).
 */
import { z } from "zod";

export * from "./alert";
export * from "./assistant";
export * from "./bill";
export * from "./fund";
export * from "./import-config";
export * from "./loan";
export * from "./money";
export * from "./notifications";
export * from "./plan";
export * from "./setup";

/** Importe en céntimos enteros. Positivo = entra en la cuenta, negativo = sale. */
export const Cents = z.int();
export type Cents = z.infer<typeof Cents>;

/**
 * Un movimiento leído de un extracto (CSV, xlsx o Norma 43), ya validado. Lo producen los
 * parsers y lo consume la importación, que lo convierte en `StagingEvent`.
 */
export const ParsedMovement = z.object({
  /** Fecha de operación (YYYY-MM-DD). */
  date: z.iso.date(),
  /** Fecha valor / liquidación, si el formato la distingue. */
  valueDate: z.iso.date().optional(),
  amountCents: Cents,
  description: z.string(),
  /** Saldo tras el movimiento, si el extracto lo trae (sirve para cuadrar). */
  balanceAfterCents: Cents.optional(),
  /** Identificador del banco, si existe (Norma 43 no lo trae; CSV a veces). */
  externalId: z.string().optional(),
  /**
   * Cuenta del extracto a la que pertenece el movimiento, cuando un fichero trae varias
   * (Norma 43: `banco-oficina-cuenta`). Los extractos de una sola cuenta lo dejan vacío.
   */
  accountRef: z.string().optional(),
});
export type ParsedMovement = z.infer<typeof ParsedMovement>;

/** Código ISO 4217. El libro va en EUR (regla 12). */
export const Currency = z.string().length(3).default("EUR");

const Id = z.string().min(1);

// ---------------------------------------------------------------------------
// Cuentas
// ---------------------------------------------------------------------------

/**
 * ASSET y LIABILITY son cuentas propias (bancos, tarjetas, préstamos);
 * EXPENSE y REVENUE son contrapartidas (gastos e ingresos).
 */
export const AccountType = z.enum(["ASSET", "LIABILITY", "EXPENSE", "REVENUE"]);
export type AccountType = z.infer<typeof AccountType>;

/** Tipos de cuenta que son "mías": entre ellas hay transferencias, no gasto ni ingreso. */
export const OWN_ACCOUNT_TYPES: readonly AccountType[] = ["ASSET", "LIABILITY"];

/**
 * Cuenta puente de las transferencias entre cuentas propias (tipo ASSET, oculta en los
 * listados). Cada pata de una transferencia confirmada tiene su contrapartida aquí; con el par
 * completo suma cero.
 */
export const TRANSFER_BRIDGE_ACCOUNT_ID = "transferencias-internas";

export const Account = z.object({
  id: Id,
  name: z.string().min(1),
  type: AccountType,
  currency: Currency,
  /**
   * Saldo de la cuenta al empezar el día `openingDate`, en céntimos.
   * El saldo calculado = este saldo + apuntes asentados desde `openingDate`.
   */
  openingBalanceCents: Cents.default(0),
  /** Fecha del saldo de apertura (YYYY-MM-DD). Los movimientos anteriores se ignoran con aviso. */
  openingDate: z.iso.date(),
  /** IBAN sin espacios, en mayúsculas. */
  iban: z
    .string()
    .regex(/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/)
    .optional(),
  /** Entidad (texto libre, p. ej. "BBVA"). */
  institution: z.string().min(1).optional(),
  /** Configuración de importación por defecto (`CsvImportConfig.id`, "n43"…). */
  importConfigId: Id.optional(),
  archived: z.boolean().default(false),
});
export type Account = z.infer<typeof Account>;

// ---------------------------------------------------------------------------
// Libro: asientos y apuntes
// ---------------------------------------------------------------------------

export const EntryType = z.enum(["WITHDRAWAL", "DEPOSIT", "TRANSFER"]);
export type EntryType = z.infer<typeof EntryType>;

/** De dónde sale la categoría de un asiento: una regla, una persona o la IA (encargo 001, H1). */
export const CategorySource = z.enum(["RULE", "MANUAL", "AI"]);
export type CategorySource = z.infer<typeof CategorySource>;

/** Solo POSTED y RECONCILED afectan al saldo (regla 10). */
export const EntryStatus = z.enum(["DRAFT", "PENDING_REVIEW", "POSTED", "RECONCILED"]);
export type EntryStatus = z.infer<typeof EntryStatus>;

/**
 * Importe en otra divisa, solo informativo (regla 12): no se consolida.
 * `amountMinor` en la unidad mínima de esa divisa (céntimos para USD, yenes para JPY).
 */
export const ForeignAmount = z.object({
  amountMinor: z.int(),
  currency: z.string().length(3),
});
export type ForeignAmount = z.infer<typeof ForeignAmount>;

/** Apunte de partida doble. Los apuntes de un asiento suman cero. */
export const Split = z.object({
  accountId: Id,
  amountCents: Cents,
  memo: z.string().optional(),
  foreign: ForeignAmount.optional(),
});
export type Split = z.infer<typeof Split>;

/**
 * Asiento. Convención: el primer apunte es el de la cuenta donde ocurrió el
 * movimiento (el banco); el resto, las contrapartidas.
 */
export const JournalEntry = z.object({
  id: Id,
  type: EntryType,
  status: EntryStatus,
  /** Instante real del pago (p. ej. la notificación del móvil). */
  occurredAt: z.iso.datetime(),
  /** Fecha de liquidación en el extracto del banco, si se conoce. */
  settledDate: z.iso.date().optional(),
  description: z.string(),
  payeeId: Id.optional(),
  categoryId: Id.optional(),
  /** Quién puso la categoría. Una regla nunca pisa una `MANUAL`. */
  categorySource: CategorySource.optional(),
  /** Regla que puso la categoría, si fue una regla. */
  ruleId: Id.optional(),
  /** Cuándo lo revisó una persona en la cola (aunque lo dejara sin categoría). */
  reviewedAt: z.iso.datetime().optional(),
  /** Explicación en lenguaje llano de por qué se categorizó así (regla o IA). */
  explanation: z.string().optional(),
  /** Eventos de la bandeja de entrada de los que sale este asiento. */
  stagingEventIds: z.array(Id).default([]),
  splits: z.array(Split).min(2),
});
export type JournalEntry = z.infer<typeof JournalEntry>;

// ---------------------------------------------------------------------------
// Bandeja de entrada
// ---------------------------------------------------------------------------

export const StagingSource = z.enum(["FILE", "ANDROID", "PSD2"]);
export type StagingSource = z.infer<typeof StagingSource>;

/**
 * NEW: sin procesar. POSTED: ya generó un asiento propio. MATCHED: se fusionó con
 * un asiento existente (conciliación). PENDING_REVIEW: espera a una persona.
 * IGNORED: descartado (importe 0, anterior a la apertura, duplicado…).
 */
export const StagingStatus = z.enum(["NEW", "POSTED", "MATCHED", "PENDING_REVIEW", "IGNORED"]);
export type StagingStatus = z.infer<typeof StagingStatus>;

/** Bandeja de entrada: todo lo capturado antes de tocar el libro. */
export const StagingEvent = z.object({
  id: Id,
  source: StagingSource,
  accountId: Id.optional(),
  externalId: z.string().optional(),
  /** Hash de (cuenta, fecha, importe, texto normalizado) para deduplicar. */
  fingerprint: z.string().min(1),
  /** Texto exacto tal como llegó (línea del extracto, notificación…). */
  rawText: z.string(),
  /** Cuándo lo capturó el sistema. */
  capturedAt: z.iso.datetime(),
  /** Instante real del pago, si la fuente lo da (notificaciones). */
  occurredAt: z.iso.datetime().optional(),
  /** Fecha de operación en el extracto (YYYY-MM-DD). */
  bookingDate: z.iso.date().optional(),
  /** Fecha valor, si el extracto la distingue. */
  valueDate: z.iso.date().optional(),
  /** Concepto ya limpio; si falta se usa `rawText`. */
  description: z.string().optional(),
  amountCents: Cents.optional(),
  /** Saldo tras el movimiento, si el extracto lo trae. */
  balanceAfterCents: Cents.optional(),
  importBatchId: Id.optional(),
  confidence: z.number().min(0).max(1).optional(),
  status: StagingStatus.default("NEW"),
  matchedEntryId: Id.optional(),
});
export type StagingEvent = z.infer<typeof StagingEvent>;

/** Umbral por debajo del cual nada se asienta sin confirmación humana. */
export const AUTO_POST_CONFIDENCE = 0.9;

// ---------------------------------------------------------------------------
// Categorías y reglas
// ---------------------------------------------------------------------------

export const CategoryKind = z.enum(["EXPENSE", "INCOME"]);
export type CategoryKind = z.infer<typeof CategoryKind>;

/**
 * Qué categorías admite un movimiento (encargo 020), igual en la API y en las pantallas: un gasto,
 * solo de gasto; un ingreso, cualquiera. Un ingreso con categoría de gasto es la devolución de un
 * gasto: resta del gasto en esa categoría en vez de sumar como ingreso.
 */
export const categoryFits = (amountCents: number, kind: CategoryKind): boolean =>
  amountCents >= 0 || kind === "EXPENSE";

/** Color `#rrggbb` (minúsculas o mayúsculas). */
export const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color en formato #rrggbb");

export const Category = z.object({
  id: Id,
  name: z.string().min(1),
  kind: CategoryKind,
  /** Categoría padre (p. ej. "Supermercado" dentro de "Comida"). */
  parentId: Id.optional(),
  /** Color para la web, `#rrggbb`. */
  color: HexColor,
  archived: z.boolean().default(false),
});
export type Category = z.infer<typeof Category>;

export const RuleField = z.enum(["description", "rawText"]);
export const RuleOperator = z.enum(["CONTAINS", "EQUALS", "STARTS_WITH", "REGEX"]);

/** Rango de importe con signo, ambos extremos incluidos. */
export const AmountRange = z
  .object({ minCents: Cents.optional(), maxCents: Cents.optional() })
  .refine((r) => r.minCents === undefined || r.maxCents === undefined || r.minCents <= r.maxCents, {
    message: "minCents no puede ser mayor que maxCents",
  });

function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

/**
 * Regla determinista (regla 4): si un movimiento cumple `match`, se le aplica
 * `action`. Se comparan textos normalizados (mayúsculas, sin acentos).
 */
export const Rule = z.object({
  id: Id,
  /** Mayor prioridad gana cuando varias reglas casan. */
  priority: z.int().min(0).default(0),
  match: z
    .object({
      field: RuleField,
      operator: RuleOperator,
      value: z.string().min(1),
      /** Limita la regla a una cuenta. */
      accountId: Id.optional(),
      amountCents: AmountRange.optional(),
    })
    .refine((m) => m.operator !== "REGEX" || compiles(m.value), {
      message: "La expresión regular no compila",
      path: ["value"],
    }),
  action: z
    .object({
      categoryId: Id.optional(),
      payeeId: Id.optional(),
      counterpartAccountId: Id.optional(),
    })
    .refine((a) => Object.values(a).some((v) => v !== undefined), {
      message: "La regla tiene que hacer algo",
    }),
  /** MANUAL: creada a mano. CORRECTION: nació de corregir un asiento. */
  origin: z.enum(["MANUAL", "CORRECTION"]),
  createdAt: z.iso.datetime(),
  enabled: z.boolean().default(true),
});
export type Rule = z.infer<typeof Rule>;

// ---------------------------------------------------------------------------
// Importaciones
// ---------------------------------------------------------------------------

const Count = z.int().min(0);

/** Una ejecución de importación de un fichero. */
export const ImportBatch = z
  .object({
    id: Id,
    accountId: Id,
    fileName: z.string().min(1),
    /** SHA-256 del fichero, en hexadecimal minúscula. */
    fileSha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** Parser usado ("n43", "csv-myinvestor"…). */
    parserId: Id,
    importedAt: z.iso.datetime(),
    /** Movimientos leídos del fichero = nuevos + duplicados + ignorados. */
    movementCount: Count,
    newCount: Count,
    duplicateCount: Count,
    ignoredCount: Count,
    firstDate: z.iso.date().optional(),
    lastDate: z.iso.date().optional(),
    /** Avisos en lenguaje llano (importe 0, anterior a la apertura…). */
    warnings: z.array(z.string()).default([]),
  })
  .refine((b) => b.movementCount === b.newCount + b.duplicateCount + b.ignoredCount, {
    message: "movementCount tiene que ser nuevos + duplicados + ignorados",
  });
export type ImportBatch = z.infer<typeof ImportBatch>;

// ---------------------------------------------------------------------------
// Salidas del motor contable
// ---------------------------------------------------------------------------

/** Par de asientos que parecen una transferencia entre dos cuentas propias. */
export const TransferPair = z.object({
  outgoingEntryId: Id,
  incomingEntryId: Id,
  fromAccountId: Id,
  toAccountId: Id,
  /** Importe transferido, positivo. */
  amountCents: Cents.positive(),
  businessDaysApart: z.int().min(0),
});
export type TransferPair = z.infer<typeof TransferPair>;

/** MERGE: es el mismo pago. REVIEW: lo decide una persona. NONE: no tienen que ver. */
export const ReconcileDecision = z.enum(["MERGE", "REVIEW", "NONE"]);
export type ReconcileDecision = z.infer<typeof ReconcileDecision>;
