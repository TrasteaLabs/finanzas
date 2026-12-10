/**
 * Avisos y resumen (encargo 008): matemáticas puras. Recibe cifras ya leídas (gasto por día,
 * cierres de mes, saldos, filas de Recibos, instantáneas de patrimonio) y decide qué avisos tocan,
 * con qué clave, cuáles se resuelven y cuándo notificar. Sin E/S ni "ahora" (`today` y la hora
 * local entran como parámetro), céntimos enteros, sin IA.
 *
 * Reglas escritas (los umbrales fijos son constantes; los editables vienen de `AlertSettings`):
 * - **Ritmo** (H3): gasto corriente del mes hasta hoy frente a la media de los 3 meses anteriores
 *   hasta el mismo día; aviso con ≥ 25 % y ≥ 100 € por encima, desde el día 8; ≥ 50 % es otro escalón.
 * - **Tasa de ahorro** (H7): 3 meses cerrados frente a los 3 anteriores.
 * - **Dinero parado** (H8): saldo ≥ umbral todos los días de la ventana; uno por cuenta cada 90 días.
 * - **Hitos** (H9): se avisa al *cruzar* (instantánea anterior contra la de hoy), no por estar por encima.
 * - **Claves** (H2): una clave que ya existe, esté en el estado que esté, no se vuelve a crear.
 */
import type {
  AlertFacts,
  AlertSettings,
  AlertState,
  AlertType,
  Period,
  PriceChange,
  WeekFacts,
} from "@finanzas/schema";
import { addDays, daysBetween } from "./dates";
import { capState } from "./goals";
import { calendarPeriod, daysInto } from "./period";

/** El gasto va fuera de ritmo desde este porcentaje por encima de la media… */
export const PACE_MIN_PCT = 25;
/** …y desde estos céntimos por encima. */
export const PACE_MIN_CENTS = 10_000;
/** Segundo escalón. */
export const PACE_STEP2_PCT = 50;
/** No se avisa de ritmo antes de este día del mes. */
export const PACE_FROM_DAY = 8;
/** La tasa de ahorro avisa si cambia al menos estos puntos. */
export const SAVINGS_CHANGE_POINTS = 10;
/** Un aviso de dinero parado por cuenta cada tantos días como mucho. */
export const IDLE_REPEAT_DAYS = 90;
/** Los informativos sin condición (tasa, hito) se cierran solos a los 30 días. */
export const INFO_EXPIRES_DAYS = 30;
/** Avisos a la vista en la tarjeta. */
export const TOP_ALERTS = 3;

/** Los que se resuelven solos cuando el hecho deja de cumplirse. */
const CONDITION_TYPES: ReadonlySet<AlertType> = new Set([
  "PACE",
  "BILL_LATE",
  "BILL_UP",
  "PAYDAY_SHORT",
  "IDLE_MONEY",
  "SPEND_CAP",
  "GOALS_OVERUSED",
]);
/** Los que se cierran por antigüedad. */
const EXPIRING_TYPES: ReadonlySet<AlertType> = new Set(["SAVINGS_RATE", "MILESTONE"]);

/** Un aviso que el motor propone crear. */
export interface Candidate {
  key: string;
  type: AlertType;
  facts: AlertFacts;
}

/** Lo que dice una comprobación: lo que crearía y las claves que mantiene vivas sin crearlas. */
export interface CheckResult {
  create: Candidate[];
  alive: string[];
}

const NOTHING: CheckResult = { create: [], alive: [] };

function shiftMonth(month: string, delta: number): string {
  const total = Number(month.slice(0, 4)) * 12 + (Number(month.slice(5, 7)) - 1) + delta;
  const y = Math.floor(total / 12);
  return `${y}-${String((total % 12) + 1).padStart(2, "0")}`;
}

/** Media de tres sumas, a la mitad hacia arriba (enteros). */
function avg3(sum: number): number {
  return Math.floor((2 * sum + 3) / 6);
}

// ---------------------------------------------------------------------------------------------
// Ritmo (H3)

/** Gasto de un día en una categoría (positivo). */
export interface DaySpend {
  on: string;
  categoryId: string;
  categoryName: string;
  cents: number;
}

/**
 * `rows`: el gasto corriente de los 3 meses anteriores y del actual, hasta `today`. `bookStart` es
 * el primer día del libro: si empieza después del primer día del mes más antiguo, la media saldría
 * baja y no se avisa. `known` son las claves de ritmo que ya existen (en cualquier estado): si el
 * escalón 150 ya se dio este mes, no se crea el 125 (nada más ese mes).
 *
 * `periods` (encargo 010): con el mes de nómina, el periodo actual y los 3 anteriores (del más viejo
 * al más reciente). El «día» es el del periodo (1 = su primer día) y la base son los 3 periodos
 * anteriores hasta ese mismo día. La clave usa el nombre del periodo. Sin `periods`, el mes natural.
 */
export function paceCheck(
  rows: readonly DaySpend[],
  today: string,
  bookStart: string | null,
  known: readonly string[] = [],
  periods?: { current: Period; previous: Period[] },
): CheckResult {
  const month = periods?.current.month ?? today.slice(0, 7);
  const current_ = periods?.current ?? calendarPeriod(month);
  // Los 3 periodos anteriores, del más viejo al más reciente.
  const previous = periods?.previous ?? [3, 2, 1].map((k) => calendarPeriod(shiftMonth(month, -k)));
  const day = daysInto(current_, today);
  if (day < PACE_FROM_DAY) return NOTHING;

  const within = (r: DaySpend, p: Period) => r.on >= p.from && r.on <= p.to;
  const hasHistory =
    bookStart !== null &&
    previous.length === 3 &&
    bookStart <= (previous[0] as Period).from &&
    previous.every((p) => rows.some((r) => within(r, p)));
  if (!hasHistory) return NOTHING;

  let current = 0;
  let baselineSum = 0;
  const currentByCat = new Map<string, { name: string; cents: number }>();
  const baselineByCat = new Map<string, number>();
  for (const r of rows) {
    if (within(r, current_)) {
      if (r.on > today) continue;
      current += r.cents;
      const c = currentByCat.get(r.categoryId) ?? { name: r.categoryName, cents: 0 };
      c.cents += r.cents;
      currentByCat.set(r.categoryId, c);
    } else if (previous.some((p) => within(r, p) && r.on <= addDays(p.from, day - 1))) {
      baselineSum += r.cents;
      baselineByCat.set(r.categoryId, (baselineByCat.get(r.categoryId) ?? 0) + r.cents);
    }
  }
  const baseline = avg3(baselineSum);
  const diff = current - baseline;
  if (baseline <= 0 || diff < PACE_MIN_CENTS || diff * 100 < PACE_MIN_PCT * baseline) {
    return NOTHING;
  }
  const step = diff * 100 >= PACE_STEP2_PCT * baseline ? 150 : 125;

  let top: { id: string; name: string; diffCents: number } | null = null;
  for (const [id, c] of currentByCat) {
    const d = c.cents - avg3(baselineByCat.get(id) ?? 0);
    if (d > 0 && (top === null || d > top.diffCents)) top = { id, name: c.name, diffCents: d };
  }
  const key = `ritmo:${month}:${step}`;
  const high = `ritmo:${month}:150`;
  if (step === 125 && known.includes(high)) return { create: [], alive: [high] };
  return {
    create: [
      {
        key,
        type: "PACE",
        facts: {
          type: "PACE",
          month,
          day,
          currentCents: current,
          baselineCents: baseline,
          pct: Math.floor((diff * 100) / baseline),
          step,
          topCategory: top,
          ...(periods ? { from: current_.from, to: current_.to } : {}),
        },
      },
    ],
    // Con el escalón alto, el bajo (si ya existe) sigue vivo.
    alive: step === 150 ? [`ritmo:${month}:125`] : [high],
  };
}

// ---------------------------------------------------------------------------------------------
// Tasa de ahorro (H7)

export interface MonthClose {
  month: string;
  incomeCents: number;
  spendingCents: number;
}

/**
 * Tasa de ahorro en porcentaje entero: (ingreso − gasto) × 100 / ingreso, redondeada con
 * `Math.round` (las mitades suben hacia +∞). Sin ingreso (≤ 0) no hay tasa: `null`. Puede ser
 * negativa si se gasta más de lo que se ingresa.
 */
export function savingsRatePct(incomeCents: number, spendingCents: number): number | null {
  if (incomeCents <= 0) return null;
  return Math.round(((incomeCents - spendingCents) * 100) / incomeCents);
}

function rateOf(closes: readonly MonthClose[], months: string[]): number | null {
  const found = closes.filter((c) => months.includes(c.month));
  if (found.length !== months.length) return null;
  const income = found.reduce((n, c) => n + c.incomeCents, 0);
  const spending = found.reduce((n, c) => n + c.spendingCents, 0);
  return savingsRatePct(income, spending);
}

/** Los 3 últimos meses cerrados frente a los 3 anteriores; uno al mes como mucho (clave `tasa:<mes>`). */
export function savingsCheck(closes: readonly MonthClose[], today: string): CheckResult {
  const month = today.slice(0, 7);
  const last = [3, 2, 1].map((k) => shiftMonth(month, -k));
  const before = [6, 5, 4].map((k) => shiftMonth(month, -k));
  const rate = rateOf(closes, last);
  if (rate === null) return NOTHING;
  const previous = rateOf(closes, before);
  const negative = rate < 0;
  const changed = previous !== null && Math.abs(rate - previous) >= SAVINGS_CHANGE_POINTS;
  if (!negative && !changed) return NOTHING;
  return {
    create: [
      {
        key: `tasa:${month}`,
        type: "SAVINGS_RATE",
        facts: {
          type: "SAVINGS_RATE",
          from: last[0] as string,
          to: last[2] as string,
          ratePct: rate,
          previousPct: previous,
          reason: negative ? "NEGATIVE" : "CHANGE",
        },
      },
    ],
    alive: [],
  };
}

// ---------------------------------------------------------------------------------------------
// Dinero parado (H8)

export interface BalanceSeries {
  accountId: string;
  accountName: string;
  /** Saldo de cierre de cada día, con el día. */
  closes: { on: string; cents: number }[];
}

/** Un aviso de dinero parado ya guardado (en cualquier estado). */
export interface IdleHistory {
  accountId: string;
  key: string;
  createdOn: string;
  open: boolean;
}

/**
 * Dinero parado (H8): una cuenta con saldo ≥ umbral todos los días de la ventana. Uno por cuenta cada
 * 90 días como mucho; si ya hay uno abierto, solo se mantiene vivo.
 */
export function idleCheck(
  series: readonly BalanceSeries[],
  idle: AlertSettings["idle"],
  history: readonly IdleHistory[],
  today: string,
): CheckResult {
  const from = addDays(today, -(idle.days - 1));
  const out: CheckResult = { create: [], alive: [] };
  for (const s of series) {
    const window = s.closes.filter((c) => c.on >= from && c.on <= today);
    // Hace falta el saldo de todos los días de la ventana.
    if (window.length !== idle.days || window.some((c) => c.cents < idle.minCents)) continue;
    const mine = history.filter((h) => h.accountId === s.accountId);
    const open = mine.find((h) => h.open);
    if (open) {
      out.alive.push(open.key);
      continue;
    }
    if (mine.some((h) => daysBetween(h.createdOn, today) < IDLE_REPEAT_DAYS)) continue;
    out.create.push({
      key: `parado:${s.accountId}:${today}`,
      type: "IDLE_MONEY",
      facts: {
        type: "IDLE_MONEY",
        accountId: s.accountId,
        accountName: s.accountName,
        days: idle.days,
        thresholdCents: idle.minCents,
        minCents: Math.min(...window.map((c) => c.cents)),
      },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Hitos (H9)

/** El patrimonio neto y lo pagado de cada préstamo en una pasada. */
export interface Snapshot {
  netCents: number;
  loans: Record<string, number>;
}

/** Hay hito si el nivel cumple `anterior < nivel ≤ hoy`. Con varios cruces, solo el más alto. */
export function milestoneCheck(
  prev: Snapshot | null,
  now: Snapshot,
  loanNames: Readonly<Record<string, string>>,
  ms: AlertSettings["milestones"],
): CheckResult {
  if (prev === null) return NOTHING;
  const create: Candidate[] = [];
  const step = ms.netStepCents;
  const level = Math.floor(now.netCents / step);
  if (level >= 1 && level > Math.floor(prev.netCents / step)) {
    const levelCents = level * step;
    create.push({
      key: `hito:neto:${levelCents}`,
      type: "MILESTONE",
      facts: { type: "MILESTONE", kind: "NET", levelCents },
    });
  }
  for (const [loanId, pct] of Object.entries(now.loans)) {
    const before = prev.loans[loanId];
    if (before === undefined) continue;
    const crossed = ms.loanPcts.filter((p) => before < p && p <= pct);
    if (crossed.length === 0) continue;
    const reached = Math.max(...crossed);
    create.push({
      key: `hito:prestamo:${loanId}:${reached}`,
      type: "MILESTONE",
      facts: {
        type: "MILESTONE",
        kind: "LOAN",
        loanId,
        loanName: loanNames[loanId] ?? loanId,
        pct: reached,
      },
    });
  }
  return { create, alive: [] };
}

// ---------------------------------------------------------------------------------------------
// Recibos y nómina (H4-H6), a partir de lo que ya calcula el 007

/** Lo justo de una fila de Recibos. */
export interface BillRowLite {
  id: string;
  name: string;
  status: "PAID" | "PENDING" | "LATE" | "STOPPED" | "NOT_THIS_MONTH";
  variable: boolean;
  /** La fecha esperada de este mes. */
  dueOn: string;
  expectedCents: number;
  change: PriceChange | null;
}

/** Lo justo de «libre hasta la nómina». */
export interface FreeLite {
  accountId: string;
  paydayOn: string;
  balanceCents: number;
  pendingCents: number;
  freeCents: number;
}

/**
 * Avisos que salen de lo que ya calcula Recibos (007): retrasado (H4), sube un recibo fijo (H5) y
 * «libre hasta la nómina» negativo (H6). No vuelve a calcular ningún estado.
 */
export function billCandidates(rows: readonly BillRowLite[], free: FreeLite | null): CheckResult {
  const create: Candidate[] = [];
  for (const r of rows) {
    if (r.status === "LATE") {
      create.push({
        key: `retraso:${r.id}:${r.dueOn}`,
        type: "BILL_LATE",
        facts: {
          type: "BILL_LATE",
          billId: r.id,
          billName: r.name,
          dueOn: r.dueOn,
          expectedCents: r.expectedCents,
        },
      });
    }
    if (r.change?.direction === "UP" && !r.variable) {
      create.push({
        key: `sube:${r.id}:${r.change.on}`,
        type: "BILL_UP",
        facts: {
          type: "BILL_UP",
          billId: r.id,
          billName: r.name,
          fromCents: r.change.fromCents,
          toCents: r.change.toCents,
          pct: Math.round(((r.change.toCents - r.change.fromCents) * 100) / r.change.fromCents),
          chargeOn: r.change.on,
        },
      });
    }
  }
  if (free !== null && free.freeCents < 0) {
    create.push({
      key: `nomina:${free.paydayOn}`,
      type: "PAYDAY_SHORT",
      facts: {
        type: "PAYDAY_SHORT",
        accountId: free.accountId,
        paydayOn: free.paydayOn,
        balanceCents: free.balanceCents,
        pendingCents: free.pendingCents,
        shortCents: -free.freeCents,
      },
    });
  }
  return { create, alive: [] };
}

// ---------------------------------------------------------------------------------------------
// Crear y resolver (H2)

// ---------------------------------------------------------------------------------------------
// Techo de gasto y cuenta común (encargo 010, P3)

/** Desde este porcentaje del techo se avisa… */
export const CAP_WARN_PCT = 90;
/** …salvo en los últimos días del periodo (el aviso llegaría tarde). */
export const CAP_QUIET_DAYS = 5;

/**
 * Aviso del techo: `techo:<mes>:90` al llegar al 90 % (salvo en los últimos 5 días del periodo) y
 * `techo:<mes>:100` al pasar el techo. Una clave por escalón y periodo. Es de condición: si el gasto
 * baja (una devolución) se resuelve. `cap` apagado o sin importe: nada.
 */
export function capCheck(
  spentCents: number,
  cap: { on: boolean; cents: number | null },
  period: Period,
  today: string,
): CheckResult {
  if (!cap.on || cap.cents === null || cap.cents <= 0) return NOTHING;
  const { pct, state } = capState(spentCents, cap.cents);
  if (state === "OK") return NOTHING;
  const k90 = `techo:${period.month}:90`;
  const k100 = `techo:${period.month}:100`;
  const facts = (step: 90 | 100): AlertFacts => ({
    type: "SPEND_CAP",
    month: period.month,
    from: period.from,
    to: period.to,
    step,
    spentCents,
    capCents: cap.cents as number,
    pct,
  });
  if (state === "OVER") {
    return {
      create: [{ key: k100, type: "SPEND_CAP", facts: facts(100) }],
      alive: [k90, k100],
    };
  }
  const quiet = daysBetween(today, period.to) < CAP_QUIET_DAYS;
  return {
    create: quiet ? [] : [{ key: k90, type: "SPEND_CAP", facts: facts(90) }],
    alive: [k90],
  };
}

/** Lo que `goalsCheck` necesita de la cuenta común. */
export interface SharedLite {
  accountId: string;
  accountName: string;
  balanceCents: number;
  savedCents: number;
  usedCents: number;
}

/**
 * Aviso informativo mientras se haya usado dinero de lo apartado (libre < 0): una clave por cuenta y
 * mes (`comun:<cuenta>:<YYYY-MM>`). Se resuelve cuando deja de serlo. Sin cuenta común, nada.
 */
export function goalsCheck(shared: SharedLite | null, today: string): CheckResult {
  if (shared === null || shared.usedCents <= 0) return NOTHING;
  const key = `comun:${shared.accountId}:${today.slice(0, 7)}`;
  return {
    create: [
      {
        key,
        type: "GOALS_OVERUSED",
        facts: {
          type: "GOALS_OVERUSED",
          accountId: shared.accountId,
          accountName: shared.accountName,
          balanceCents: shared.balanceCents,
          savedCents: shared.savedCents,
          usedCents: shared.usedCents,
        },
      },
    ],
    alive: [key],
  };
}

export interface ExistingAlert {
  key: string;
  type: AlertType;
  state: AlertState;
  createdOn: string;
}

export interface RunPlan {
  /** Avisos nuevos. */
  create: Candidate[];
  /** Claves abiertas que pasan a resueltas (por condición o por antigüedad). */
  resolve: string[];
}

/**
 * Qué crear y qué resolver. Un tipo apagado ni crea ni cierra (lo abierto se queda hasta
 * «Entendido»). Nada se borra: una clave descartada o resuelta nunca vuelve a crearse.
 */
export function planRun(input: {
  checks: readonly CheckResult[];
  existing: readonly ExistingAlert[];
  enabled: AlertSettings["enabled"];
  today: string;
  /**
   * «Si en esta pasada se crea `when`, no se crea `drop`» (el techo gana al ritmo). Lo que ya estaba
   * abierto no se toca: la clave sigue viva.
   */
  suppress?: readonly { when: AlertType; drop: AlertType }[];
}): RunPlan {
  const known = new Set(input.existing.map((e) => e.key));
  const alive = new Set<string>();
  const create: Candidate[] = [];
  for (const check of input.checks) {
    for (const k of check.alive) alive.add(k);
    for (const c of check.create) {
      alive.add(c.key);
      if (!input.enabled[c.type] || known.has(c.key)) continue;
      known.add(c.key);
      create.push(c);
    }
  }
  const made = new Set(create.map((c) => c.type));
  const suppress = input.suppress ?? [];
  const kept = create.filter((c) => !suppress.some((r) => made.has(r.when) && r.drop === c.type));
  const resolve: string[] = [];
  for (const e of input.existing) {
    if (e.state !== "OPEN" || !input.enabled[e.type]) continue;
    const gone = CONDITION_TYPES.has(e.type) && !alive.has(e.key);
    const old =
      EXPIRING_TYPES.has(e.type) && daysBetween(e.createdOn, input.today) >= INFO_EXPIRES_DAYS;
    if (gone || old) resolve.push(e.key);
  }
  return { create: kept, resolve };
}

/** Importantes primero; dentro de cada nivel, los más nuevos. */
export function sortAlerts(
  a: { level: string; createdOn: string; id: number },
  b: { level: string; createdOn: string; id: number },
): number {
  const rank = (l: string) => (l === "IMPORTANT" ? 0 : 1);
  return (
    rank(a.level) - rank(b.level) ||
    (a.createdOn < b.createdOn ? 1 : a.createdOn > b.createdOn ? -1 : 0) ||
    b.id - a.id
  );
}

// ---------------------------------------------------------------------------------------------
// Resumen de la semana (H13)

export interface WeekInput {
  weekStart: string;
  /** Días de libro antes de `weekStart`. Con menos de 7 no hay resumen. */
  bookDays: number;
  spentCents: number;
  /** El gasto de las semanas anteriores (las 4 anteriores, la más reciente primero). */
  previousWeeks: readonly number[];
  billsPaid: { count: number; cents: number };
  billsComing: { count: number; cents: number };
  alertsCreated: number;
  alertsOpen: number;
  netChangeCents: number | null;
  /** Cuánto por debajo del ritmo va el mes (en %), si va por debajo. */
  belowPacePct: number | null;
  billDowns: readonly { billName: string; fromCents: number; toCents: number }[];
}

/**
 * Los hechos del resumen de la semana (H13). La media es la de las 4 semanas anteriores, a la mitad
 * hacia arriba; sin las 4, no hay media. Con menos de 7 días de libro no hay resumen.
 */
export function weekFacts(input: WeekInput): WeekFacts | null {
  if (input.bookDays < 7) return null;
  const four = input.previousWeeks.length === 4;
  const good: WeekFacts["good"] = [];
  if (input.belowPacePct !== null) good.push({ kind: "BELOW_PACE", pct: input.belowPacePct });
  for (const d of input.billDowns) good.push({ kind: "BILL_DOWN", ...d });
  return {
    weekStart: input.weekStart,
    weekEnd: addDays(input.weekStart, 6),
    spentCents: input.spentCents,
    avg4Cents: four
      ? Math.floor((input.previousWeeks.reduce((a, b) => a + b, 0) * 2 + 4) / 8)
      : null,
    billsPaid: input.billsPaid,
    billsComing: input.billsComing,
    alertsCreated: input.alertsCreated,
    alertsOpen: input.alertsOpen,
    netChangeCents: input.netChangeCents,
    good,
  };
}

// ---------------------------------------------------------------------------------------------
// Notificar (H11)

export interface NotificationInput {
  /** La hora de Madrid: fecha, `HH:MM` y día de la semana (1 = lunes). */
  local: { date: string; time: string; weekday: number };
  settings: AlertSettings;
  /** Los importantes abiertos y sin notificar. */
  pending: readonly { id: number; createdOn: string }[];
  /** Notificaciones de avisos ya dadas hoy. */
  sentToday: number;
  /** El resumen más reciente, si hay. */
  week: { weekStart: string; notified: boolean } | null;
}

/**
 * Qué notificar ahora. Los avisos, solo dentro de la ventana, con hueco en el máximo al día y
 * todos juntos en una sola. El resumen, desde el día y la hora elegidos hasta el domingo (si ese día no se vio), sin salirse de la ventana.
 */
export function notificationPlan(input: NotificationInput): {
  alerts: number[] | null;
  week: string | null;
} {
  const { settings: s, local } = input;
  const inWindow = local.time >= s.window.from && local.time < s.window.to;
  const alerts =
    inWindow && input.sentToday < s.maxPerDay && input.pending.length > 0
      ? input.pending.map((p) => p.id)
      : null;
  const week =
    s.enabled.WEEKLY &&
    input.week !== null &&
    !input.week.notified &&
    // Desde el día elegido (y la hora) hasta el domingo: si el lunes no se vio, sale al volver.
    (local.weekday > s.weekly.weekday ||
      (local.weekday === s.weekly.weekday && local.time >= s.weekly.from)) &&
    inWindow
      ? input.week.weekStart
      : null;
  return { alerts, week };
}
