/**
 * Tipos de Avisos y resumen (encargo 008). Una capa que lee el libro, Recibos (007) y Patrimonio
 * (006) y guarda solo sus hechos. Importes en céntimos enteros (regla 8); fechas `YYYY-MM-DD`.
 */
import { z } from "zod";

// `Cents` vive en index.ts, que reexporta este fichero: se repite aquí para no crear un ciclo.
const Cents = z.int();
const Id = z.string().min(1);
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const Clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const AlertType = z.enum([
  "PACE",
  "BILL_LATE",
  "BILL_UP",
  "PAYDAY_SHORT",
  "SAVINGS_RATE",
  "IDLE_MONEY",
  "MILESTONE",
  "SPEND_CAP",
  "GOALS_OVERUSED",
]);
export type AlertType = z.infer<typeof AlertType>;

export const AlertLevel = z.enum(["IMPORTANT", "INFO"]);
export type AlertLevel = z.infer<typeof AlertLevel>;

export const AlertState = z.enum(["OPEN", "RESOLVED", "DISMISSED"]);
export type AlertState = z.infer<typeof AlertState>;

/** Los cuatro primeros llevan notificación en el móvil; el resto, solo panel y resumen. */
export const ALERT_LEVEL: Record<AlertType, AlertLevel> = {
  PACE: "IMPORTANT",
  BILL_LATE: "IMPORTANT",
  BILL_UP: "IMPORTANT",
  PAYDAY_SHORT: "IMPORTANT",
  SAVINGS_RATE: "INFO",
  IDLE_MONEY: "INFO",
  MILESTONE: "INFO",
  SPEND_CAP: "IMPORTANT",
  GOALS_OVERUSED: "INFO",
};

const CategoryDiff = z.object({ id: Id, name: z.string(), diffCents: Cents });

/** Lo que se sabe de un aviso al crearlo. Los textos se escriben a partir de esto (`@finanzas/panel`). */
export const AlertFacts = z.union([
  z.object({
    type: z.literal("PACE"),
    month: Month,
    day: z.int().min(1).max(31),
    currentCents: Cents,
    baselineCents: Cents,
    pct: z.int(),
    step: z.union([z.literal(125), z.literal(150)]),
    topCategory: CategoryDiff.nullable(),
    /** El periodo del ritmo (encargo 010, P2); los avisos antiguos no lo traen: mes natural. */
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  }),
  z.object({
    type: z.literal("BILL_LATE"),
    billId: Id,
    billName: z.string(),
    dueOn: z.iso.date(),
    expectedCents: Cents,
  }),
  z.object({
    type: z.literal("BILL_UP"),
    billId: Id,
    billName: z.string(),
    fromCents: Cents,
    toCents: Cents,
    pct: z.int(),
    chargeOn: z.iso.date(),
  }),
  z.object({
    type: z.literal("PAYDAY_SHORT"),
    accountId: Id,
    paydayOn: z.iso.date(),
    balanceCents: Cents,
    pendingCents: Cents,
    shortCents: Cents,
  }),
  z.object({
    type: z.literal("SAVINGS_RATE"),
    from: Month,
    to: Month,
    ratePct: z.int(),
    previousPct: z.int().nullable(),
    reason: z.enum(["NEGATIVE", "CHANGE"]),
  }),
  z.object({
    type: z.literal("IDLE_MONEY"),
    accountId: Id,
    accountName: z.string(),
    days: z.int(),
    thresholdCents: Cents,
    minCents: Cents,
  }),
  z.object({
    type: z.literal("MILESTONE"),
    kind: z.literal("NET"),
    levelCents: Cents,
  }),
  z.object({
    type: z.literal("MILESTONE"),
    kind: z.literal("LOAN"),
    loanId: Id,
    loanName: z.string(),
    pct: z.int(),
  }),
  // Encargo 010, P3: el techo de gasto y lo apartado de la cuenta común.
  z.object({
    type: z.literal("SPEND_CAP"),
    month: Month,
    from: z.iso.date(),
    to: z.iso.date(),
    step: z.union([z.literal(90), z.literal(100)]),
    spentCents: Cents,
    capCents: Cents,
    pct: z.int(),
  }),
  z.object({
    type: z.literal("GOALS_OVERUSED"),
    accountId: Id,
    accountName: z.string(),
    balanceCents: Cents,
    savedCents: Cents,
    usedCents: Cents,
  }),
]);
export type AlertFacts = z.infer<typeof AlertFacts>;

export const AlertView = z.object({
  id: z.int(),
  key: z.string().min(1),
  type: AlertType,
  level: AlertLevel,
  state: AlertState,
  createdOn: z.iso.date(),
  facts: AlertFacts,
});
export type AlertView = z.infer<typeof AlertView>;

export const AlertsResponse = z.object({
  open: z.array(AlertView),
  /** Resueltos y descartados en los últimos 7 días. */
  recent: z.array(AlertView),
  importantCount: z.int().min(0),
  lastRunAt: z.iso.datetime().nullable(),
  /** Todos los tipos están apagados. */
  allOff: z.boolean(),
});
export type AlertsResponse = z.infer<typeof AlertsResponse>;

/** Una hora `HH:MM` de Madrid. */
export const ClockTime = Clock;

const Enabled = z.object({
  PACE: z.boolean(),
  BILL_LATE: z.boolean(),
  BILL_UP: z.boolean(),
  PAYDAY_SHORT: z.boolean(),
  SAVINGS_RATE: z.boolean(),
  IDLE_MONEY: z.boolean(),
  MILESTONE: z.boolean(),
  // Los ajustes guardados por el 008 no traen estas dos: quedan encendidas.
  SPEND_CAP: z.boolean().default(true),
  GOALS_OVERUSED: z.boolean().default(true),
  WEEKLY: z.boolean(),
});

/**
 * Ajustes de avisos (H14). Las cifras que fijó la coordinadora son los valores por defecto y se
 * cambian en la web. La validación rechaza lo que no tiene sentido, con el campo en el error.
 */
export const AlertSettings = z
  .object({
    enabled: Enabled,
    window: z.object({ from: Clock, to: Clock }),
    maxPerDay: z.int().min(1).max(5),
    idle: z.object({ minCents: z.int().positive(), days: z.int().min(7).max(365) }),
    milestones: z.object({
      netStepCents: z.int().positive(),
      loanPcts: z.array(z.int().min(1).max(100)).min(1).max(4),
    }),
    /** `weekday`: 1 = lunes … 7 = domingo. */
    weekly: z.object({ weekday: z.int().min(1).max(7), from: Clock }),
  })
  .superRefine((s, ctx) => {
    if (s.window.from >= s.window.to) {
      ctx.addIssue({
        code: "custom",
        path: ["window", "to"],
        message: "La ventana está vacía: «Hasta» tiene que ser después de «Desde».",
      });
    }
    if (new Set(s.milestones.loanPcts).size !== s.milestones.loanPcts.length) {
      ctx.addIssue({
        code: "custom",
        path: ["milestones", "loanPcts"],
        message: "Los porcentajes de préstamo no pueden repetirse.",
      });
    }
    if (s.weekly.from < s.window.from || s.weekly.from >= s.window.to) {
      ctx.addIssue({
        code: "custom",
        path: ["weekly", "from"],
        message: "La hora del resumen tiene que caer dentro de la ventana de notificaciones.",
      });
    }
  });
export type AlertSettings = z.infer<typeof AlertSettings>;

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  enabled: {
    PACE: true,
    BILL_LATE: true,
    BILL_UP: true,
    PAYDAY_SHORT: true,
    SAVINGS_RATE: true,
    IDLE_MONEY: true,
    MILESTONE: true,
    SPEND_CAP: true,
    GOALS_OVERUSED: true,
    WEEKLY: true,
  },
  window: { from: "09:00", to: "21:00" },
  maxPerDay: 1,
  idle: { minCents: 500_000, days: 60 },
  milestones: { netStepCents: 1_000_000, loanPcts: [25, 50, 75, 100] },
  weekly: { weekday: 1, from: "09:00" },
};

/** Los hechos del resumen de la semana (H13). */
export const WeekFacts = z.object({
  weekStart: z.iso.date(),
  weekEnd: z.iso.date(),
  spentCents: Cents,
  avg4Cents: Cents.nullable(),
  billsPaid: z.object({ count: z.int().min(0), cents: Cents }),
  billsComing: z.object({ count: z.int().min(0), cents: Cents }),
  alertsCreated: z.int().min(0),
  alertsOpen: z.int().min(0),
  netChangeCents: Cents.nullable(),
  good: z.array(
    z.union([
      z.object({ kind: z.literal("BELOW_PACE"), pct: z.int() }),
      z.object({
        kind: z.literal("BILL_DOWN"),
        billName: z.string(),
        fromCents: Cents,
        toCents: Cents,
      }),
    ]),
  ),
});
export type WeekFacts = z.infer<typeof WeekFacts>;

export const WeekSummary = z.object({
  weekStart: z.iso.date(),
  facts: WeekFacts,
  notified: z.boolean(),
});
export type WeekSummary = z.infer<typeof WeekSummary>;

/** Qué notificar ahora: lo decide el servidor (ventana, máximo al día, agrupado). */
export const NotificationResponse = z.object({
  alerts: z.array(AlertView).nullable(),
  week: WeekSummary.nullable(),
});
export type NotificationResponse = z.infer<typeof NotificationResponse>;

export const NotifiedBody = z.object({
  alertIds: z.array(z.int()),
  weekStart: z.iso.date().optional(),
});
export type NotifiedBody = z.infer<typeof NotifiedBody>;

export const RecomputeResult = z.object({
  day: z.iso.date(),
  created: z.int().min(0),
  resolved: z.int().min(0),
});
export type RecomputeResult = z.infer<typeof RecomputeResult>;

const ByType = z.record(AlertType, z.int().min(0));

/** El ensayo de H15: solo recuentos, nunca importes ni nombres. */
export const DryRunResult = z.object({
  months: z.array(z.object({ month: Month, notifications: z.int().min(0), byType: ByType })),
  /** Notificaciones al mes de media, sin contar el resumen. No es dinero. */
  avgNotifications: z.number().min(0),
  byType: ByType,
  /** Tipos que el ensayo no recorre (los hitos: el neto pasado no es fiable). */
  skipped: z.array(AlertType),
});
export type DryRunResult = z.infer<typeof DryRunResult>;

/** Lo que trae el panel (`PanelResponse.alerts`): los 3 primeros y los recuentos. */
export const PanelAlerts = z.object({
  top: z.array(AlertView).max(3),
  openCount: z.int().min(0),
  importantCount: z.int().min(0),
  lastRunAt: z.iso.datetime().nullable(),
  allOff: z.boolean(),
  week: WeekSummary.nullable(),
});
export type PanelAlerts = z.infer<typeof PanelAlerts>;
