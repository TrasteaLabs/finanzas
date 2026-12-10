/**
 * Matemáticas puras de los préstamos (encargo 006): cuadro de amortización francés, cambios de
 * tipo, amortizaciones anticipadas, comisión por tramos, simulador y emparejado de cuotas.
 * Céntimos enteros y tipos en millonésimas (`RateE6`), nada de `float` (regla 8). Los productos
 * pasan de 2⁵³, así que todo se calcula con `bigint` y se redondea en un solo sitio
 * (`roundHalfUp`: mitad hacia arriba, simétrico en negativo).
 *
 * Reglas de redondeo escritas:
 * - La cuota francesa es el valor exacto `P · r · (1 + r)ⁿ / ((1 + r)ⁿ − 1)` (r = tipo/12)
 *   redondeado **una sola vez** a la mitad. Con tipo 0 es `⌈P / n⌉` y la última cuota se ajusta.
 * - Los intereses de cada cuota se redondean al céntimo, uno a uno: base 30/360 →
 *   `pendiente · tipo · 30 / 360`; base natural/365 → `pendiente · tipo · días / 365`.
 * - La última cuota es `pendiente + sus intereses`: el cuadro cierra a 0 exacto.
 */
import type {
  FeeTier,
  LoanEvent,
  LoanTerms,
  ScheduleRow,
  SimulateRequest,
  SimulateResult,
} from "@finanzas/schema";
import { daysBetween } from "./dates";
import { roundHalfUp } from "./fund";

/** Un pago de préstamo entra sin cola si el banco difiere del cuadro en 10 céntimos o menos. */
export const LOAN_PAYMENT_TOLERANCE_CENTS = 10;

/** Un cargo casa con su cuota si cae de 5 días antes a 10 días después de su vencimiento. */
const MATCH_DAYS_BEFORE = 5;
const MATCH_DAYS_AFTER = 10;

const E6 = 1_000_000n;
const MONTHS_PER_YEAR = 12n;
const MS_PER_DAY = 86_400_000;

function toSafeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError("loan: el resultado no cabe en un entero seguro");
  }
  return Number(value);
}

/** Posición de un mes en el calendario: año × 12 + mes (0-11). */
function monthIndex(isoDate: string): number {
  return Number(isoDate.slice(0, 4)) * 12 + Number(isoDate.slice(5, 7)) - 1;
}

/** Fecha de cobro del mes `index` según la regla del préstamo (fin de mes o día fijo, y fin de semana). */
function dueDate(terms: LoanTerms, index: number): string {
  const year = Math.floor(index / 12);
  const month = index % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  let day = lastDay;
  if (terms.dueRule === "DAY") {
    if (terms.dueDay === null) throw new RangeError("loan: cobro en un día fijo sin día");
    day = Math.min(terms.dueDay, lastDay);
  }
  let ms = Date.UTC(year, month, day);
  if (terms.businessDay === "PREVIOUS") {
    for (
      let dow = new Date(ms).getUTCDay();
      dow === 0 || dow === 6;
      dow = new Date(ms).getUTCDay()
    ) {
      ms -= MS_PER_DAY;
    }
  }
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Las fechas de cobro de todas las cuotas: una por mes desde el mes de `firstDueOn`, a fin de mes o
 * en el día fijo; si cae en sábado o domingo y la regla es `PREVIOUS`, el viernes anterior (los
 * festivos no se tienen en cuenta).
 */
export function installmentDates(terms: LoanTerms): string[] {
  const first = monthIndex(terms.firstDueOn);
  return Array.from({ length: terms.termMonths }, (_, i) => dueDate(terms, first + i));
}

/**
 * La cuota mensual del sistema francés, redondeada una sola vez a la mitad (ver el encabezado).
 * Con tipo 0, `⌈capital / n⌉`. Lanza `RangeError` si algún dato no es entero o `n < 1`.
 */
export function frenchPayment(principalCents: number, rateE6: number, n: number): number {
  if (!Number.isInteger(principalCents) || principalCents < 0) {
    throw new RangeError("frenchPayment: el capital tiene que ser un entero no negativo");
  }
  if (!Number.isInteger(rateE6) || rateE6 < 0) {
    throw new RangeError("frenchPayment: el tipo tiene que ser un entero no negativo");
  }
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError("frenchPayment: el plazo tiene que ser un entero de 1 o más");
  }
  const principal = BigInt(principalCents);
  if (rateE6 === 0) return toSafeNumber((principal + BigInt(n) - 1n) / BigInt(n));
  const base = MONTHS_PER_YEAR * E6;
  const growth = base + BigInt(rateE6);
  const growthN = growth ** BigInt(n);
  const baseN = base ** BigInt(n);
  return toSafeNumber(roundHalfUp(principal * BigInt(rateE6) * growthN, base * (growthN - baseN)));
}

function interestOf(
  pendingCents: number,
  rateE6: number,
  dayCount: LoanTerms["dayCount"],
  days: number,
): number {
  const amount = BigInt(pendingCents) * BigInt(rateE6);
  return dayCount === "30_360"
    ? toSafeNumber(roundHalfUp(amount * 30n, 360n * E6))
    : toSafeNumber(roundHalfUp(amount * BigInt(days), 365n * E6));
}

/**
 * Intereses del periodo de ajuste (de la firma a la primera cuota, por días naturales sobre 365)
 * cuando el contrato los cobra **aparte** (`SEPARATE`); con cualquier otro ajuste, 0 (o ya van
 * dentro de la primera cuota). Quien apunte los pagos los registra como un gasto de intereses.
 */
export function initialInterestCents(terms: LoanTerms): number {
  if (terms.adjustment !== "SEPARATE") return 0;
  const firstDue = dueDate(terms, monthIndex(terms.firstDueOn));
  return interestOf(
    terms.principalCents,
    terms.rateE6,
    "ACT_365",
    daysBetween(terms.signedOn, firstDue),
  );
}

type DatedEvent = Exclude<LoanEvent, { kind: "RATE_CHANGE" }>;

/**
 * El cuadro de amortización completo, con sus eventos aplicados.
 *
 * - Cada cuota: intereses sobre lo pendiente, capital = cuota − intereses; la última cuota cierra
 *   a 0. Si la cuota no cubre ni los intereses (periodo de ajuste enorme), paga los intereses y no
 *   amortiza capital.
 * - Periodo de ajuste (`WITH_FIRST`): los intereses de la primera cuota son los de la firma a su
 *   fecha, por días naturales/365, y la cuota no cambia (el capital de esa cuota es lo que sobra).
 *   Con `SEPARATE` (se cobran aparte, ver `initialInterestCents`) y `NONE`, la primera cuota lleva
 *   un periodo normal.
 * - `RATE_CHANGE`: desde esa cuota, tipo nuevo y cuota nueva para el mismo final.
 * - `PREPAYMENT` y `BALANCE_SET` con fecha `on`: se aplican **después** de las cuotas con
 *   vencimiento igual o anterior a `on`, antes del periodo siguiente. Amortizar con `REDUCE_PAYMENT`
 *   recalcula la cuota para el mismo final; con `REDUCE_TERM` mantiene la cuota y el cuadro acaba
 *   antes. `BALANCE_SET` pone el pendiente a mano y recalcula la cuota para el mismo final. Un
 *   pendiente a 0 da el préstamo por pagado: no hay más filas.
 * - Límites conocidos: un evento con fecha posterior a la última cuota no se aplica (el cuadro no
 *   se alarga más allá del plazo del contrato); dos `RATE_CHANGE` en la misma cuota: gana el
 *   último; y al acortar el plazo se proyecta el final con el tipo vigente, sin mirar cambios de
 *   tipo posteriores (el cuadro sigue cerrando a 0).
 * - Lanza `RangeError` si la firma es posterior a la primera cuota.
 */
export function buildSchedule(terms: LoanTerms, events: readonly LoanEvent[] = []): ScheduleRow[] {
  const dates = installmentDates(terms);
  const firstDue = dates[0] as string;
  if (terms.signedOn > firstDue) {
    throw new RangeError("buildSchedule: la firma es posterior a la primera cuota");
  }
  const before = dueDate(terms, monthIndex(terms.firstDueOn) - 1);
  const term = terms.termMonths;

  const rateChanges = new Map<number, number>();
  const queue: DatedEvent[] = [];
  for (const event of events) {
    if (event.kind === "RATE_CHANGE") rateChanges.set(event.fromInstallment, event.rateE6);
    else queue.push(event);
  }
  // Fechas ISO: el orden alfabético es el cronológico; `sort` es estable (mismo día = orden de llegada).
  queue.sort((a, b) => a.on.localeCompare(b.on, "en"));

  const step = (k: number, pending: number, rate: number, payment: number, end: number) => {
    const withFirst = k === 1 && terms.adjustment === "WITH_FIRST";
    const interest = withFirst
      ? interestOf(pending, rate, "ACT_365", daysBetween(terms.signedOn, firstDue))
      : interestOf(
          pending,
          rate,
          terms.dayCount,
          daysBetween(k === 1 ? before : (dates[k - 2] as string), dates[k - 1] as string),
        );
    const cuota = k >= end ? pending + interest : Math.min(payment, pending + interest);
    const paid = Math.max(cuota, interest);
    return { paid, interest, principal: paid - interest };
  };

  /** Última cuota de un cuadro que sigue sin más eventos (para acortar el plazo). */
  const projectEnd = (k0: number, pending0: number, rate: number, payment: number, end: number) => {
    let pending = pending0;
    for (let k = k0; ; k++) {
      pending -= step(k, pending, rate, payment, end).principal;
      if (pending <= 0) return k;
    }
  };

  let pending = terms.principalCents;
  let rate = terms.rateE6;
  let end = term;
  let payment = frenchPayment(pending, rate, end);
  const rows: ScheduleRow[] = [];

  for (let k = 1; k <= term; k++) {
    for (;;) {
      const event = queue[0];
      if (event === undefined || event.on >= (dates[k - 1] as string)) break;
      queue.shift();
      if (event.kind === "PREPAYMENT") {
        pending -= Math.min(event.amountCents, pending);
        if (pending > 0) {
          if (event.mode === "REDUCE_PAYMENT") payment = frenchPayment(pending, rate, end - k + 1);
          else end = projectEnd(k, pending, rate, payment, end);
        }
      } else {
        pending = event.pendingCents;
        if (pending > 0) {
          // Si el cuadro ya había acabado (amortizaciones que acortaron el plazo) y el saldo puesto
          // vuelve a ser positivo, el cuadro se reabre hasta el final del contrato.
          if (end < k) end = term;
          payment = frenchPayment(pending, rate, end - k + 1);
        }
      }
    }
    if (pending <= 0) break;
    const newRate = rateChanges.get(k);
    if (newRate !== undefined) {
      rate = newRate;
      payment = frenchPayment(pending, rate, end - k + 1);
    }
    const { paid, interest, principal } = step(k, pending, rate, payment, end);
    pending -= principal;
    rows.push({
      n: k,
      dueOn: dates[k - 1] as string,
      paymentCents: paid,
      principalCents: principal,
      interestCents: interest,
      pendingCents: pending,
    });
  }
  return rows;
}

/**
 * Lo que se debe en una fecha: el pendiente con el que empieza el primer periodo cuya cuota vence
 * **después** de `date` (incluye lo que cambien los eventos aplicados antes de él). 0 si ya no
 * queda ninguna cuota.
 */
export function pendingOn(rows: readonly ScheduleRow[], date: string): number {
  const next = rows.find((r) => r.dueOn > date);
  return next ? next.pendingCents + next.principalCents : 0;
}

/** Meses completos de `from` a `to` (0 si `to` no es posterior). */
function wholeMonths(from: string, to: string): number {
  if (to <= from) return 0;
  return (
    monthIndex(to) -
    monthIndex(from) -
    (Number(to.slice(8, 10)) < Number(from.slice(8, 10)) ? 1 : 0)
  );
}

/**
 * Comisión por amortizar antes: el primer tramo que casa, `amount · porcentaje` redondeado a la
 * mitad hacia arriba. Un tramo `YEARS_SINCE_SIGNING` mira los meses completos de la firma al día de
 * la amortización; uno `TIME_REMAINING`, los que quedan de ese día al final del préstamo; casa con
 * `fromMonths ≤ meses < toMonths` (`toMonths: null` = sin tope). Sin tramo que case, 0 €.
 */
export function prepaymentFee(
  tiers: readonly FeeTier[],
  amountCents: number,
  ctx: { signedOn: string; on: string; endsOn: string },
): { feeCents: number; isMax: boolean } {
  const elapsed = wholeMonths(ctx.signedOn, ctx.on);
  const remaining = wholeMonths(ctx.on, ctx.endsOn);
  const tier = tiers.find((t) => {
    const months = t.basis === "YEARS_SINCE_SIGNING" ? elapsed : remaining;
    return months >= t.fromMonths && (t.toMonths === null || months < t.toMonths);
  });
  if (!tier) return { feeCents: 0, isMax: false };
  const feeCents = toSafeNumber(roundHalfUp(BigInt(amountCents) * BigInt(tier.pctE6), E6));
  return { feeCents, isMax: tier.isMax };
}

/**
 * «¿Y si amortizo X?»: compara el cuadro tal como está con el que saldría amortizando `amountCents`
 * en `on`, mirando solo las cuotas que vencen después. Importe 0: sin resultado. Importe igual o
 * mayor que lo pendiente: el préstamo queda pagado (`paysOff`, `after: null`). La comisión sale de
 * los tramos guardados con la fecha de fin del cuadro actual. Solo calcula: no apunta nada.
 */
export function simulatePrepayment(
  terms: LoanTerms,
  events: readonly LoanEvent[],
  req: SimulateRequest,
  tiers: readonly FeeTier[],
): SimulateResult {
  const rowsBefore = buildSchedule(terms, events);
  const side = (rows: readonly ScheduleRow[]) => {
    const left = rows.filter((r) => r.dueOn > req.on);
    return {
      paymentCents: left[0]?.paymentCents ?? 0,
      endsOn: rows.at(-1)?.dueOn ?? req.on,
      interestLeftCents: left.reduce((a, r) => a + r.interestCents, 0),
      count: left.length,
    };
  };
  const { count: countBefore, ...before } = side(rowsBefore);
  if (req.amountCents <= 0) {
    return {
      before,
      after: null,
      savedInterestCents: 0,
      installmentsSaved: 0,
      feeCents: 0,
      feeIsMax: false,
      paysOff: false,
    };
  }
  const pending = pendingOn(rowsBefore, req.on);
  const paid = Math.min(req.amountCents, pending);
  const fee = prepaymentFee(tiers, paid, {
    signedOn: terms.signedOn,
    on: req.on,
    endsOn: before.endsOn,
  });
  if (req.amountCents >= pending) {
    return {
      before,
      after: null,
      savedInterestCents: before.interestLeftCents,
      installmentsSaved: countBefore,
      feeCents: fee.feeCents,
      feeIsMax: fee.isMax,
      paysOff: true,
    };
  }
  const { count: countAfter, ...after } = side(
    buildSchedule(terms, [
      ...events,
      { kind: "PREPAYMENT", on: req.on, amountCents: req.amountCents, mode: req.mode },
    ]),
  );
  return {
    before,
    after,
    savedInterestCents: before.interestLeftCents - after.interestLeftCents,
    installmentsSaved: countBefore - countAfter,
    feeCents: fee.feeCents,
    feeIsMax: fee.isMax,
    paysOff: false,
  };
}

export type InstallmentMatch =
  | { n: number; diffCents: number }
  | { n: null; reason: "AMOUNT" | "DATE" | "ALL_PAID" };

/**
 * Empareja un cargo del banco con su cuota: la primera cuota **sin pagar** cuyo vencimiento esté
 * entre 5 días antes y 10 después de la fecha del cargo, y cuyo importe difiera del cuadro como
 * mucho `toleranceCents` (por defecto `LOAN_PAYMENT_TOLERANCE_CENTS`). `amountCents` es lo pagado,
 * en positivo. Si no casa, dice por qué: `ALL_PAID` (no queda ninguna sin pagar), `DATE` (ninguna
 * sin pagar cerca de esa fecha: un segundo cargo, o fuera de plazo) o `AMOUNT`.
 */
export function matchInstallment(
  rows: readonly ScheduleRow[],
  paidNs: ReadonlySet<number>,
  mov: { date: string; amountCents: number },
  toleranceCents: number = LOAN_PAYMENT_TOLERANCE_CENTS,
): InstallmentMatch {
  const unpaid = rows.filter((r) => !paidNs.has(r.n));
  if (unpaid.length === 0) return { n: null, reason: "ALL_PAID" };
  const near = unpaid.find((r) => {
    const days = daysBetween(r.dueOn, mov.date);
    return days >= -MATCH_DAYS_BEFORE && days <= MATCH_DAYS_AFTER;
  });
  if (!near) return { n: null, reason: "DATE" };
  const diffCents = mov.amountCents - near.paymentCents;
  return Math.abs(diffCents) <= toleranceCents
    ? { n: near.n, diffCents }
    : { n: null, reason: "AMOUNT" };
}

/**
 * Reparte un pago real: los intereses salen del cuadro y el capital es lo pagado menos esos
 * intereses (mandan los pagos reales). Si el pago no cubre los intereses, el capital sale
 * negativo: quien llama decide qué hacer (en la práctica, va a la cola).
 */
export function splitPayment(
  row: ScheduleRow,
  paidCents: number,
): { principalCents: number; interestCents: number } {
  return { principalCents: paidCents - row.interestCents, interestCents: row.interestCents };
}
