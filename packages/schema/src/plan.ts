/**
 * Tipos del periodo y de los ajustes de la app (encargo 010, P2). El periodo es el «mes» que usa el
 * panel: natural (del 1 al último día) o de nómina (de un cobro al día antes del siguiente).
 * Fechas `YYYY-MM-DD`; importes en céntimos enteros.
 */
import { z } from "zod";
import { StartSettings } from "./setup";

// `Cents` e `Id` viven en index.ts, que reexporta este fichero: se repiten para no crear un ciclo.
const Cents = z.int();
const Id = z.string().min(1);
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mes en formato YYYY-MM");

/** El mes de las cifras: del día 1, o de cobro a cobro. */
export const MonthStart = z.enum(["DAY_1", "PAYDAY"], {
  error: "El mes empieza el día 1 o el día que cobras",
});
export type MonthStart = z.infer<typeof MonthStart>;

export const Period = z.object({
  /** Mes con el que se nombra (el de su día central). */
  month: Month,
  from: z.iso.date(),
  to: z.iso.date(),
  kind: z.enum(["CALENDAR", "PAYDAY"]),
  /** La nómina esperada no ha llegado y el periodo sigue abierto hasta hoy. */
  late: z.boolean(),
  /** El día que se esperaba la nómina (solo con `late`). */
  expectedOn: z.iso.date().nullable(),
  /** `NO_PAYDAY`: se pidió el mes de nómina pero no hay nómina conocida; se usa el natural. */
  note: z.enum(["NO_PAYDAY"]).nullable(),
});
export type Period = z.infer<typeof Period>;

const SharePct = z
  .int("La parte es un número entero, de 1 a 100")
  .min(1, "La parte va de 1 a 100")
  .max(100, "La parte va de 1 a 100");

export const AppSettings = z.object({
  monthStart: MonthStart,
  sharedAccountId: Id.nullable(),
  spendCap: z.object({ on: z.boolean(), cents: Cents.nullable() }),
  /**
   * Cómo se empezó (encargo 018). `null`: nunca se pasó por el asistente (una instalación de antes,
   * o una nueva sin empezar). Con `default`, una fila guardada antes de este campo sigue validando.
   */
  start: StartSettings.nullable().default(null),
  /**
   * Mi parte de la vivienda en % (encargo 022). `null`: no se ha dicho, y vale la del préstamo al que
   * va unida (o 100 si no hay ninguno).
   */
  homeSharePct: SharePct.nullable().default(null),
});
export type AppSettings = z.infer<typeof AppSettings>;

export const DEFAULT_APP_SETTINGS: AppSettings = {
  monthStart: "DAY_1",
  sharedAccountId: null,
  spendCap: { on: false, cents: null },
  start: null,
  homeSharePct: null,
};

/** `PUT /api/settings/app`: parcial, y no vacío. La forma de empezar va por `PUT /api/setup`. */
export const AppSettingsPut = AppSettings.omit({ start: true, homeSharePct: true })
  // Sin el `default`: al guardar otra cosa, la parte de la vivienda se queda como estaba.
  .extend({ homeSharePct: SharePct.nullable() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: "No hay nada que guardar",
  });
export type AppSettingsPut = z.infer<typeof AppSettingsPut>;

/** `GET /api/period?month=YYYY-MM`: sin `month`, el periodo de hoy. */
export const PeriodQuery = z.object({ month: Month.optional() });
export type PeriodQuery = z.infer<typeof PeriodQuery>;

// --- Objetivos, cuenta común y techo (encargo 010, P3) ----------------------------------------

/** Crear o editar un objetivo. Las frases salen tal cual en la pantalla. */
export const GoalInput = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Ponle un nombre al objetivo")
    .max(60, "El nombre puede tener hasta 60 caracteres"),
  targetCents: Cents.positive("La meta tiene que ser mayor que 0"),
  dueOn: z.iso.date("La fecha no es válida").nullable(),
});
export type GoalInput = z.infer<typeof GoalInput>;

/** `PATCH /api/goals/:id`: parcial, y no vacío. */
export const GoalPatch = GoalInput.partial().refine((v) => Object.keys(v).length > 0, {
  message: "No hay nada que guardar",
});
export type GoalPatch = z.infer<typeof GoalPatch>;

/** Apartar o quitar: siempre un importe positivo. */
export const GoalMove = z.object({ cents: Cents.positive("El importe tiene que ser mayor que 0") });
export type GoalMove = z.infer<typeof GoalMove>;

export const GoalView = z.object({
  id: Id,
  name: z.string(),
  targetCents: Cents,
  savedCents: Cents,
  dueOn: z.iso.date().nullable(),
  /** Entero, a la baja, con tope 99 mientras falte algo. */
  pct: z.int(),
  done: z.boolean(),
  /** Hay fecha, ya pasó y falta dinero. */
  overdue: z.boolean(),
  /** Lo que falta entre los meses que quedan (el de la fecha incluido), hacia arriba; sin fecha, `null`. */
  perMonthCents: Cents.nullable(),
  leftCents: Cents,
});
export type GoalView = z.infer<typeof GoalView>;

export const SharedAccount = z.object({
  accountId: Id,
  name: z.string(),
  balanceCents: Cents,
  savedCents: Cents,
  /** Saldo − apartado; negativo si se ha gastado de lo apartado. */
  freeCents: Cents,
  /** Lo usado de lo apartado (> 0 solo con libre negativo). */
  usedCents: Cents,
});
export type SharedAccount = z.infer<typeof SharedAccount>;

export const SpendCapState = z.enum(["OK", "NEAR", "OVER"]);
export type SpendCapState = z.infer<typeof SpendCapState>;

/**
 * Una parte de una cifra (022): lo que se enseña en «de dónde sale». Una categoría, o un comercio
 * (con la categoría en la que está).
 */
export const FigurePart = z.object({
  categoryId: Id.nullable(),
  name: z.string().min(1),
  cents: Cents,
});
export type FigurePart = z.infer<typeof FigurePart>;

export const SpendCapView = z.object({
  on: z.boolean(),
  cents: Cents.nullable(),
  /** La media de los 3 periodos anteriores a 50 €; `null` con menos de 3. */
  suggestedCents: Cents.nullable(),
  spentCents: Cents,
  leftCents: Cents,
  pct: z.int(),
  state: SpendCapState,
  daysLeft: z.int(),
  perDayCents: Cents.nullable(),
  period: Period,
  /** `spentCents` por categorías (022). Opcional: un servidor de antes no lo manda. */
  parts: z.array(FigurePart).optional(),
});
export type SpendCapView = z.infer<typeof SpendCapView>;

export const PlanResponse = z.object({
  shared: SharedAccount.nullable(),
  /** Las cuentas propias entre las que elegir la común (solo con `shared: null`). */
  candidates: z.array(z.object({ accountId: Id, name: z.string() })),
  goals: z.array(GoalView),
  cap: SpendCapView,
});
export type PlanResponse = z.infer<typeof PlanResponse>;
