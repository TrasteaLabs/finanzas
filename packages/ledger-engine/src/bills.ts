/**
 * Recibos y recurrentes (encargo 007): matemáticas puras. Un recibo no es un asiento: esto solo
 * lee cargos del libro y los clasifica. Sin E/S ni "ahora" (`today` entra como parámetro), céntimos
 * enteros, sin `float` para dinero.
 *
 * Reglas escritas:
 * - **Clave de origen** (`billKey`): palabras significativas del concepto (`merchantTokens`) sin
 *   palabras del banco (`BANK_WORDS`), formas jurídicas (`LEGAL_FORMS`) ni números largos; sin
 *   repetir, ordenadas y unidas por espacio. Sin IA ni distancias difusas.
 * - **Detección** (H1): ≥ 3 cargos en meses distintos, mediana de los saltos mensual (25-35 días),
 *   bimestral (55-70) o trimestral (85-100), y (importe estable ±5 % o domiciliación); y el último
 *   cargo no puede tener más de dos periodos. Varias suscripciones de un comercio se separan por
 *   importe (bandas de hasta un 10 % entre el menor y el mayor).
 * - **Enlazar** (H4): misma clave, fecha dentro de la ventana de una fecha esperada (± 7 días; la
 *   mitad del periodo si es más largo que mensual) e importe en ±25 % del esperado si es fijo
 *   (así una subida sigue enlazando); un recibo variable acepta cualquier importe.
 * - **Subida** (H6): +2 % y +0,50 € como mínimo (los dos); igual para las bajadas.
 * - **Redondeo**: las medias de importes se redondean a la mitad hacia arriba, con enteros.
 */
import type {
  BillCharge,
  BillPeriod,
  BillProposal,
  BillRow,
  FreeUntilPayday,
  Payday,
  PaydayRule,
  PriceChange,
} from "@finanzas/schema";
import { addDays, daysBetween, previousBusinessDay } from "./dates";
import { regularCobros } from "./period";
import { merchantTokens } from "./similarity";

/** Pasados estos días de la fecha esperada sin cargo, el recibo está Retrasado. */
export const LATE_AFTER_DAYS = 5;
/** Ventana de enlace de un recibo mensual: ± días de su fecha esperada. */
export const LINK_WINDOW_DAYS = 7;
/** Una subida o bajada necesita al menos este porcentaje… */
export const RISE_MIN_PCT = 2;
/** …y al menos estos céntimos. */
export const RISE_MIN_CENTS = 50;

/** Palabras del banco que cambian entre el extracto y Enable Banking y no identifican al acreedor. */
export const BANK_WORDS: ReadonlySet<string> = new Set([
  "ADEUDO",
  "ADEUDOS",
  "RECIBO",
  "RECIBOS",
  "OTROS",
  "TRANSFERENCIA",
  "TRANSFERENCIAS",
  "REALIZADA",
  "COMPRAS",
  "DOMICILIACION",
  "NO",
  "4B",
  "REF",
  "SEPA",
  "CORE",
]);

/** Formas jurídicas: un acreedor que cambia de SA a SLU sigue siendo el mismo. */
export const LEGAL_FORMS: ReadonlySet<string> = new Set([
  "SA",
  "SL",
  "SLU",
  "SAU",
  "SLL",
  "SC",
  "CB",
]);

/**
 * La clave de origen de un concepto: palabras significativas sin las del banco, sin formas
 * jurídicas y sin números largos, sin repetir y ordenadas. Dos formatos del banco del mismo
 * acreedor dan la misma clave.
 */
export function billKey(description: string): string {
  const words = merchantTokens(description).filter(
    (t) => !BANK_WORDS.has(t) && !LEGAL_FORMS.has(t) && !/\d{3,}/.test(t),
  );
  return [...new Set(words)].sort().join(" ");
}

/** ¿El concepto dice que es un adeudo, un recibo o una domiciliación? */
export function isDirectDebit(description: string): boolean {
  const upper = description.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  return /ADEUDO|RECIBO|DOMICILI/.test(upper);
}

/** Un cargo del libro tal como lo lee el motor (`amountCents` siempre positivo). */
export type Charge = {
  entryId: string;
  date: string;
  amountCents: number;
  key: string;
  accountId: string;
  kind: "BILL" | "OWN_TRANSFER";
  directDebit: boolean;
  name: string;
};

/** La plantilla guardada de un recibo. */
export type BillDef = {
  id: string;
  keys: { key: string; bandCents: number }[];
  period: BillPeriod;
  anchorOn: string;
  amountCents: number;
  variable: boolean;
  pausedOn: string | null;
  createdAt: string;
};

const PERIOD_MONTHS: Record<BillPeriod, number> = {
  MONTHLY: 1,
  BIMONTHLY: 2,
  QUARTERLY: 3,
  SEMIANNUAL: 6,
  ANNUAL: 12,
};

/** Días de un periodo: para saber cuánto hace que no se paga y para la ventana de enlace. */
const PERIOD_DAYS: Record<BillPeriod, number> = {
  MONTHLY: 30,
  BIMONTHLY: 61,
  QUARTERLY: 91,
  SEMIANNUAL: 182,
  ANNUAL: 365,
};

/** Posición de un mes en el calendario: año × 12 + mes (0-11). */
function monthIndex(isoDate: string): number {
  return Number(isoDate.slice(0, 4)) * 12 + Number(isoDate.slice(5, 7)) - 1;
}

/** La fecha del día `day` del mes `index`, recortada a fin de mes (31 → 30, febrero). */
function dateOf(index: number, day: number): string {
  const year = Math.floor(index / 12);
  const month = index % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const mm = String(month + 1).padStart(2, "0");
  return `${year}-${mm}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
}

/** División entera redondeando la mitad hacia arriba (importes positivos). */
function roundDiv(sum: number, n: number): number {
  return Math.floor((2 * sum + n) / (2 * n));
}

function average(values: number[]): number {
  return roundDiv(
    values.reduce((a, b) => a + b, 0),
    values.length,
  );
}

function lastOf<T>(items: T[]): T {
  return items[items.length - 1] as T;
}

function byDate(a: { date: string }, b: { date: string }): number {
  return a.date.localeCompare(b.date);
}

/** Cuántos días antes o después de su fecha se reconoce un cargo como el de ese periodo. */
export function windowDays(period: BillPeriod): number {
  return period === "MONTHLY" ? LINK_WINDOW_DAYS : Math.floor(PERIOD_DAYS[period] / 2);
}

/** `value` está a menos de `pct` % de `base` (aritmética entera). */
function within(value: number, base: number, pct: number): boolean {
  return Math.abs(value - base) * 100 <= base * pct;
}

/** Dos bandas son la misma si alguna es «cualquiera» (0) o están a menos de un 10 %. */
function bandMatches(a: number, b: number): boolean {
  return a === 0 || b === 0 || Math.abs(a - b) * 100 <= Math.max(a, b) * 10;
}

/**
 * Fechas esperadas de un recibo entre `from` y `to` (incluidas), en orden: el día del ancla en
 * cada mes del periodo, recortado a fin de mes. No hay calendario de festivos.
 */
export function expectedDates(
  def: Pick<BillDef, "period" | "anchorOn">,
  from: string,
  to: string,
): string[] {
  const step = PERIOD_MONTHS[def.period];
  const anchor = monthIndex(def.anchorOn);
  const day = Number(def.anchorOn.slice(8, 10));
  const lo = Math.ceil((monthIndex(from) - anchor) / step) - 1;
  const hi = Math.floor((monthIndex(to) - anchor) / step) + 1;
  const out: string[] = [];
  for (let k = lo; k <= hi; k++) {
    const date = dateOf(anchor + k * step, day);
    if (date >= from && date <= to) out.push(date);
  }
  return out;
}

/** Saltos en días que identifican cada periodo detectable. */
const PERIOD_RANGES: [BillPeriod, number, number][] = [
  ["MONTHLY", 25, 35],
  ["BIMONTHLY", 55, 70],
  ["QUARTERLY", 85, 100],
];

/** Periodo por la mediana de los saltos entre meses distintos; `null` si no es regular. */
function periodOf(charges: Charge[]): BillPeriod | null {
  const firstOfMonth = new Map<string, string>();
  for (const c of [...charges].sort(byDate)) {
    const month = c.date.slice(0, 7);
    if (!firstOfMonth.has(month)) firstOfMonth.set(month, c.date);
  }
  const dates = [...firstOfMonth.values()];
  if (dates.length < 3) return null;
  const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i] as string, d));
  const m = median(gaps);
  const found = PERIOD_RANGES.find(([, lo, hi]) => m >= lo && m <= hi);
  if (!found) return null;
  // La mediana sola no basta: una banda con huecos (una luz que varía) no es un recibo fijo.
  const regular = gaps.filter((g) => g >= found[1] && g <= found[2]).length;
  return regular * 4 >= gaps.length * 3 ? found[0] : null;
}

/** Agrupa por importe: cada banda llega hasta un 10 % por encima de su cargo menor (±5 % en torno al centro). */
function bands(charges: Charge[]): Charge[][] {
  const sorted = [...charges].sort(
    (a, b) => a.amountCents - b.amountCents || a.date.localeCompare(b.date),
  );
  const out: Charge[][] = [];
  for (const c of sorted) {
    const current = out[out.length - 1];
    if (current && c.amountCents * 10 <= (current[0] as Charge).amountCents * 11) current.push(c);
    else out.push([c]);
  }
  return out;
}

function toProposal(
  set: Charge[],
  period: BillPeriod,
  variable: boolean,
  bandCents: number,
): BillProposal {
  const sorted = [...set].sort(byDate);
  const last = lastOf(sorted);
  const amounts = sorted.map((c) => c.amountCents);
  return {
    key: last.key,
    bandCents,
    name: last.name,
    accountId: last.accountId,
    kind: last.kind,
    period,
    amountCents: variable ? average(amounts.slice(-3)) : last.amountCents,
    variable,
    minCents: Math.min(...amounts),
    maxCents: Math.max(...amounts),
    anchorOn: last.date,
    charges: sorted
      .slice(-12)
      .map((c): BillCharge => ({ entryId: c.entryId, date: c.date, amountCents: c.amountCents })),
  };
}

/** ¿Hace más de dos periodos del último cargo? Entonces ya no es un recibo vivo. */
function stale(set: Charge[], period: BillPeriod, today: string): boolean {
  const last = lastOf([...set].sort(byDate)).date;
  return daysBetween(last, today) > 2 * PERIOD_DAYS[period];
}

/**
 * Los «posibles recibos» que propone el libro (H1). `known` son los recibos ya añadidos y
 * `dismissed` los que el usuario dijo que no lo son: ninguno vuelve a salir. Se agrupa por clave,
 * cuenta y tipo; si casi todos los cargos caben en bandas periódicas, una propuesta fija por
 * banda; si no, y es domiciliación, una variable de cualquier importe.
 */
export function detectRecurring(
  charges: Charge[],
  o: {
    today: string;
    known: { key: string; bandCents: number }[];
    dismissed: { key: string; bandCents: number }[];
  },
): BillProposal[] {
  const groups = new Map<string, Charge[]>();
  for (const c of charges) {
    if (c.key === "" || c.date > o.today) continue;
    const id = `${c.key}|${c.accountId}|${c.kind}`;
    groups.set(id, [...(groups.get(id) ?? []), c]);
  }
  const skip = [...o.known, ...o.dismissed];
  const out: BillProposal[] = [];
  for (const group of groups.values()) {
    const key = (group[0] as Charge).key;
    const alive: { set: Charge[]; period: BillPeriod }[] = [];
    let covered = 0;
    for (const set of bands(group)) {
      const period = periodOf(set);
      if (period) {
        covered += set.length;
        if (!stale(set, period, o.today)) alive.push({ set, period });
      }
    }
    const proposals: BillProposal[] = [];
    if (covered * 5 >= group.length * 4) {
      for (const { set, period } of alive) {
        proposals.push(toProposal(set, period, false, median(set.map((c) => c.amountCents))));
      }
    } else {
      const period = periodOf(group);
      const debits = group.filter((c) => c.directDebit).length;
      if (period && debits * 2 >= group.length && !stale(group, period, o.today)) {
        proposals.push(toProposal(group, period, true, 0));
      }
    }
    for (const p of proposals) {
      if (!skip.some((s) => s.key === key && bandMatches(s.bandCents, p.bandCents))) out.push(p);
    }
  }
  return out.sort((a, b) => a.key.localeCompare(b.key) || a.bandCents - b.bandCents);
}

/**
 * Qué cargo es de qué recibo (`entryId` → `billId`). Un cargo enlaza si su clave está en el
 * recibo, cae en la ventana de una fecha esperada y su importe encaja; con varios candidatos gana
 * el de importe más cercano (el fijo antes que el variable) y, a igualdad, el de fecha más cercana.
 */
export function linkCharges(defs: BillDef[], charges: Charge[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of charges) {
    let best: { id: string; amountGap: number; dateGap: number } | undefined;
    for (const d of defs) {
      const keyed = d.keys.some(
        (k) => k.key === c.key && (k.bandCents === 0 || within(c.amountCents, k.bandCents, 25)),
      );
      if (!keyed || !(d.variable || within(c.amountCents, d.amountCents, 25))) continue;
      const w = windowDays(d.period);
      const near = expectedDates(d, addDays(c.date, -w), addDays(c.date, w));
      if (near.length === 0) continue;
      const amountGap = d.variable
        ? Number.MAX_SAFE_INTEGER
        : Math.abs(c.amountCents - d.amountCents);
      const dateGap = Math.min(...near.map((e) => Math.abs(daysBetween(e, c.date))));
      if (
        !best ||
        amountGap < best.amountGap ||
        (amountGap === best.amountGap && dateGap < best.dateGap)
      ) {
        best = { id: d.id, amountGap, dateGap };
      }
    }
    if (best) out.set(c.entryId, best.id);
  }
  return out;
}

/**
 * Los cambios de importe entre cargos seguidos de un recibo fijo: sube o baja al menos
 * `RISE_MIN_PCT` % y `RISE_MIN_CENTS` céntimos. Los variables (luz, agua) no marcan cambios.
 */
export function priceChanges(linked: Charge[], variable: boolean): PriceChange[] {
  if (variable) return [];
  const sorted = [...linked].sort(byDate);
  const out: PriceChange[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const from = (sorted[i - 1] as Charge).amountCents;
    const to = (sorted[i] as Charge).amountCents;
    const diff = Math.abs(to - from);
    if (diff * 100 >= from * RISE_MIN_PCT && diff >= RISE_MIN_CENTS) {
      out.push({
        on: (sorted[i] as Charge).date,
        fromCents: from,
        toCents: to,
        direction: to > from ? "UP" : "DOWN",
      });
    }
  }
  return out;
}

/** Un cobro de nómina: su fecha y su importe. */
export type Cobro = { date: string; amountCents: number };

type MonthRow = Omit<
  BillRow,
  | "name"
  | "accountId"
  | "kind"
  | "sharePct"
  | "loanId"
  | "categoryId"
  | "categoryManual"
  | "subscription"
>;

/**
 * El recibo en un mes (`YYYY-MM`): su fecha esperada, su estado y el cargo que lo paga.
 * - `refunds`: entradas con la misma clave; una con el mismo importe a ±10 días anula un cargo.
 * - Pagado: hay cargo en la ventana de su fecha. Si no: Retrasado a los 5 días de la fecha; Parado
 *   si además faltó el periodo anterior (o, sin haber vencido, faltaron los dos anteriores), o si
 *   se paró a mano; No toca este mes si el periodo no cae en él.
 * - Importe esperado: el del último cargo (fijo) o la media de los 3 últimos (variable).
 */
export function billMonth(
  def: BillDef,
  linked: Charge[],
  refunds: Charge[],
  month: string,
  today: string,
): MonthRow {
  const spare = [...refunds];
  const effective = [...linked].sort(byDate).filter((c) => {
    const i = spare.findIndex(
      (r) => r.amountCents === c.amountCents && Math.abs(daysBetween(r.date, c.date)) <= 10,
    );
    if (i < 0) return true;
    spare.splice(i, 1);
    return false;
  });
  const recent = effective.filter((c) => c.date <= today).slice(-3);
  const amounts = effective.map((c) => c.amountCents);
  let expectedCents = def.amountCents;
  if (recent.length > 0) {
    expectedCents = def.variable
      ? average(recent.map((c) => c.amountCents))
      : lastOf(recent).amountCents;
  }
  const lastChange = lastOf([null, ...priceChanges(effective, def.variable)]);
  const prevMonth = dateOf(monthIndex(`${month}-01`) - 1, 1).slice(0, 7);
  const changeMonth = lastChange?.on.slice(0, 7);
  const base = {
    id: def.id,
    period: def.period,
    expectedCents,
    variable: def.variable,
    minCents: def.variable && amounts.length > 0 ? Math.min(...amounts) : null,
    maxCents: def.variable && amounts.length > 0 ? Math.max(...amounts) : null,
    change: changeMonth === month || changeMonth === prevMonth ? lastChange : null,
  };
  const row = (
    status: BillRow["status"],
    dueOn: string | null,
    paid: Charge[],
    daysLate = 0,
  ): MonthRow => ({
    ...base,
    status,
    dueOn,
    paidOn: paid[0]?.date ?? null,
    paidCents: paid[0]?.amountCents ?? null,
    entryIds: paid.map((c) => c.entryId),
    doubleCharged: paid.length > 1,
    daysLate,
  });

  const step = PERIOD_MONTHS[def.period];
  const day = Number(def.anchorOn.slice(8, 10));
  const w = windowDays(def.period);
  const paidAround = (date: string) =>
    effective.filter((c) => Math.abs(daysBetween(date, c.date)) <= w);
  const due = expectedDates(def, `${month}-01`, dateOf(monthIndex(`${month}-01`), 31))[0];
  if (def.pausedOn !== null) return row("STOPPED", due ?? null, due ? paidAround(due) : []);
  if (due === undefined) return row("NOT_THIS_MONTH", null, []);
  const paid = paidAround(due);
  if (paid.length > 0) return row("PAID", due, paid);
  const prev = dateOf(monthIndex(due) - step, day);
  // Un periodo solo «faltó» si su fecha ya venció; los futuros no cuentan.
  const missed = (date: string) =>
    daysBetween(date, today) >= LATE_AFTER_DAYS && paidAround(date).length === 0;
  const prevMissed = missed(prev);
  if (daysBetween(due, today) >= LATE_AFTER_DAYS) {
    return prevMissed ? row("STOPPED", due, []) : row("LATE", due, [], daysBetween(due, today));
  }
  const prev2Missed = missed(dateOf(monthIndex(due) - 2 * step, day));
  return prevMissed && prev2Missed ? row("STOPPED", due, []) : row("PENDING", due, []);
}

/**
 * La próxima nómina a partir de los cobros de la nómina elegida (`date` ≤ `today`; los futuros se
 * ignoran). Una paga extra (segundo cobro del mes) no cuenta: de dos cobros en un mes se toma el
 * que está más cerca del día habitual (el del último mes con un solo cobro; sin ninguno, el mayor).
 * Si los dos últimos cobros fueron el último día hábil de su mes, la regla es `LAST_BUSINESS_DAY`;
 * si no, `DAY` con el día del último. La fecha es la del mes siguiente al último cobro, llevada
 * al día hábil anterior si cae en fin de semana. Siempre estimada; `late` si ya pasó sin cobro.
 */
export function nextPayday(
  cobros: Cobro[],
  today: string,
): Omit<Payday, "key" | "name" | "chosen"> | null {
  const regular = regularCobros(cobros, today);
  if (regular.length === 0) return null;
  const last = lastOf(regular);
  const lastBusinessDayOf = (date: string) =>
    previousBusinessDay(dateOf(monthIndex(date), 31)) === date;
  const rule: PaydayRule =
    regular.length >= 2 && regular.slice(-2).every(lastBusinessDayOf) ? "LAST_BUSINESS_DAY" : "DAY";
  const nextMonth = monthIndex(last) + 1;
  const wanted = dateOf(nextMonth, rule === "DAY" ? Number(last.slice(8, 10)) : 31);
  const on = previousBusinessDay(wanted);
  return { on, rule, estimated: true, late: on < today };
}

/**
 * «Libre hasta la nómina»: saldo de hoy menos lo pendiente y retrasado de la cuenta de la nómina
 * que vence hasta el día de cobro (incluido), repartido en recibos, cuotas y «a tus cuentas». Lo
 * que vence después de la nómina no cuenta. Con la nómina retrasada el límite es hoy: lo que vence
 * entre el cobro esperado y hoy también sale de ahí. Puede ser negativo (entonces «te faltan X»).
 */
export function freeUntilPayday(
  balanceCents: number,
  items: { dueOn: string; cents: number; kind: "BILL" | "OWN_TRANSFER" | "LOAN" }[],
  payday: string,
  today: string,
): Omit<FreeUntilPayday, "accountId" | "accountName"> {
  const limit = payday < today ? today : payday;
  const counted = items.filter((i) => i.dueOn <= limit);
  const of = (kind: string) => counted.filter((i) => i.kind === kind);
  const sum = (kind: string) => of(kind).reduce((a, i) => a + i.cents, 0);
  const billsCents = sum("BILL");
  const loansCents = sum("LOAN");
  const ownCents = sum("OWN_TRANSFER");
  return {
    balanceCents,
    billsCents,
    loansCents,
    ownCents,
    freeCents: balanceCents - billsCents - loansCents - ownCents,
    count: counted.length,
    counts: { bills: of("BILL").length, loans: of("LOAN").length, own: of("OWN_TRANSFER").length },
    until: payday,
  };
}

/**
 * Lo que un recibo cuesta al mes (encargo 014, la ficha de Suscripciones): el importe repartido
 * entre los meses de su periodo. Redondeo: al céntimo más cercano, las mitades hacia arriba
 * (12,00 € al año → 1,00 € al mes; 10,00 € al trimestre → 3,33 €; 0,05 € al bimestre → 0,03 €).
 */
export function monthlyEquivalent(amountCents: number, period: BillPeriod): number {
  return Math.floor((amountCents * 2 + PERIOD_MONTHS[period]) / (2 * PERIOD_MONTHS[period]));
}
